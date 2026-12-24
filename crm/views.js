/* ==========================================================================
   views.js — Выделенные рабочие кабинеты (Этапы 010–011):
   1. Упрощённый мобильный склад (прямо из GET /api/warehouse-jobs + /{id},
      поддержка instructions и assignee_id этапа 009)
   2. Кабинет курьера (прямо из GET /api/shipments + /{id}, delivery_window + comment)
   3. Рабочее пространство координатора (10 очередей, создание/редактирование
      отгрузок PATCH /api/shipments/{id}, складские задания с ответственным)
   ========================================================================== */
(function () {
  const Api = window.AlmalyApi;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const fmtMoney = v => window.AlmalyCashbook ? window.AlmalyCashbook.fmtMoney(v) : (Number(v || 0).toLocaleString("ru-RU") + " ₽");

  const WH_STATES = {
    new:      { label: "Новое",     tone: "blue",  group: "new" },
    accepted: { label: "Принято",   tone: "blue",  group: "work" },
    picking:  { label: "В сборке",  tone: "amber", group: "work" },
    packed:   { label: "Собрано",   tone: "green", group: "packed" },
    issue:    { label: "Проблема",  tone: "red",   group: "issue" },
    shipped:  { label: "Отгружено", tone: "green", group: "shipped" },
  };

  const SHIP_STATES = {
    planned:    { label: "Запланирован",   tone: "blue" },
    assigned:   { label: "Назначен",       tone: "blue" },
    ready:      { label: "Готов к выезду", tone: "amber" },
    in_transit: { label: "В пути",         tone: "amber" },
    delivered:  { label: "Вручён",         tone: "green" },
    partial:    { label: "Частично",       tone: "amber" },
    failed:     { label: "Отказ",          tone: "red" },
    cancelled:  { label: "Отменён",        tone: "" },
  };

  const METHOD_LABELS = {
    courier: "Курьер",
    pickup: "Самовывоз",
    carrier: "Транспортная компания",
  };

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function tomorrowIso() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  const Views = {
    hooks: null,
    whTab: "all",
    whWarehouseFilter: "all",
    whQuery: "",
    selectedJobId: null,
    jobDetailCache: {},
    jobDetailLoading: new Set(),

    courTab: "all",
    courQuery: "",
    selectedShipId: null,
    shipDetailCache: {},
    shipDetailLoading: new Set(),

    coordQueue: "handoffs_new",
    _coordTouched: false,
    _busy: new Set(),

    init(hooks) { this.hooks = hooks; },

    resetEmpty() {
      this.whTab = "all";
      this.whWarehouseFilter = "all";
      this.whQuery = "";
      this.selectedJobId = null;
      this.jobDetailCache = {};
      this.jobDetailLoading = new Set();
      this.courTab = "all";
      this.courQuery = "";
      this.selectedShipId = null;
      this.shipDetailCache = {};
      this.shipDetailLoading = new Set();
      this.coordQueue = "handoffs_new";
      this._coordTouched = false;
      this._busy = new Set();
    },

    staffName(id) {
      if (!id) return null;
      const me = this.hooks?.getMe?.();
      if (me && me.id === id) return me.display_name || "Вы";
      const list = this.hooks?.getStaff?.() || [];
      return list.find(x => x.id === id)?.display_name || null;
    },

    /* ======================================================================
       1. УПРОЩЁННЫЙ МОБИЛЬНЫЙ СКЛАД (прямо из /api/warehouse-jobs + 009 поля)
       ====================================================================== */
    async loadJobDetail(jobId) {
      if (!this.hooks?.isLive() || !jobId || this.jobDetailLoading.has(jobId)) return;
      const epoch = Api.getSessionEpoch();
      this.jobDetailLoading.add(jobId);
      try {
        const [job, history, files] = await Promise.all([
          Api.getWarehouseJob(jobId),
          Api.listHistory("warehouse-jobs", jobId).catch(() => []),
          Api.listFiles("warehouse-jobs", jobId).catch(() => []),
        ]);
        let docFiles = [];
        if (job?.document_version_id) {
          docFiles = await Api.listFiles("documents", job.document_version_id).catch(() => []);
        }
        if (epoch !== Api.getSessionEpoch()) return;
        this.jobDetailCache[jobId] = {
          job,
          history: Array.isArray(history) ? history : [],
          files: Array.isArray(files) ? files : [],
          docFiles: Array.isArray(docFiles) ? docFiles : [],
        };
        this.renderWarehouse();
      } catch (e) {
        if (e.name !== "AbortError") {
          this.jobDetailCache[jobId] = { error: Api.friendlyError(e), history: [], files: [], docFiles: [] };
          this.renderWarehouse();
        }
      } finally {
        this.jobDetailLoading.delete(jobId);
      }
    },

    selectJob(jobId) {
      this.selectedJobId = jobId;
      this.renderWarehouse();
      if (this.hooks?.isLive()) this.loadJobDetail(jobId);
    },

    async transitionJob(jobId, nextState) {
      const key = `wh-${jobId}-${nextState}`;
      if (this._busy.has(key)) return;
      let comment;
      if (nextState === "issue") {
        comment = prompt("Опишите проблему (бой, недостача, несоответствие):");
        if (!comment || !comment.trim()) return;
        comment = comment.trim();
      }
      this._busy.add(key);
      try {
        if (this.hooks?.isLive()) {
          await Api.patchWarehouseJob(jobId, nextState, comment);
          delete this.jobDetailCache[jobId];
          await this.hooks?.syncLive?.({ silent: true });
          await this.loadJobDetail(jobId);
          this.hooks?.toast?.(`Статус задания: ${(WH_STATES[nextState] || {}).label || nextState}`);
        } else {
          const jobs = this.hooks?.getRawJobs?.() || [];
          const j = jobs.find(x => x.id === jobId);
          if (j) { j.state = nextState; if (comment) j.issue_comment = comment; }
          this.renderWarehouse();
          this.hooks?.toast?.(`Статус задания: ${(WH_STATES[nextState] || {}).label || nextState}`);
        }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete(key);
      }
    },

    renderWarehouse() {
      const pane = document.getElementById("pane-warehouse");
      if (!pane) return;
      const isLive = Boolean(this.hooks?.isLive());
      const me = this.hooks?.getMe?.();
      const warehouses = this.hooks?.getWarehouses?.() || [];
      const docs = this.hooks?.getRawDocs?.() || [];
      const orders = this.hooks?.getRawOrders?.() || [];
      const jobs = this.hooks?.getRawJobs?.() || [];
      const whById = Object.fromEntries(warehouses.map(w => [w.id, w]));
      const docById = Object.fromEntries(docs.map(d => [d.id, d]));
      const ordById = Object.fromEntries(orders.map(o => [o.id, o]));

      const myWhIds = isLive ? (me?.warehouses || []) : warehouses.map(w => w.id);
      const myWarehouses = warehouses.filter(w => !myWhIds.length || myWhIds.includes(w.id));

      let base = jobs.slice();
      if (this.whWarehouseFilter !== "all") {
        base = base.filter(j => j.warehouse_id === this.whWarehouseFilter);
      }

      const cnt = {
        all: base.length,
        new: base.filter(j => j.state === "new").length,
        work: base.filter(j => j.state === "accepted" || j.state === "picking").length,
        packed: base.filter(j => j.state === "packed").length,
        issue: base.filter(j => j.state === "issue").length,
        shipped: base.filter(j => j.state === "shipped").length,
      };

      let list = base.filter(j => {
        if (this.whTab === "all") return true;
        return (WH_STATES[j.state]?.group || "new") === this.whTab;
      });

      if (this.whQuery.trim()) {
        const q = this.whQuery.toLowerCase();
        list = list.filter(j => {
          const doc = docById[j.document_version_id];
          const ord = ordById[j.order_id];
          const wh = whById[j.warehouse_id];
          const det = this.jobDetailCache[j.id]?.job;
          const itemsStr = (det?.items || j.items || []).map(i => `${i.sku} ${i.name}`).join(" ");
          return (`${doc?.number_1c || ""} ${ord?.number || ""} ${j.ship_on || ""} ${wh?.name || ""} ${j.instructions || ""} ${itemsStr}`).toLowerCase().includes(q);
        });
      }

      const sel = list.find(j => j.id === this.selectedJobId) || list[0] || null;
      if (sel && sel.id !== this.selectedJobId) this.selectedJobId = sel.id;
      if (sel && isLive && !this.jobDetailCache[sel.id] && !this.jobDetailLoading.has(sel.id)) {
        this.loadJobDetail(sel.id);
      }

      const detWrap = sel ? (this.jobDetailCache[sel.id] || null) : null;
      const selFull = detWrap?.job || sel;
      const selDoc = selFull ? docById[selFull.document_version_id] : null;
      const selOrd = selFull ? ordById[selFull.order_id] : null;
      const selWh = selFull ? whById[selFull.warehouse_id] : null;
      const selItems = selFull?.items || [];
      const selTotalPacks = selItems.reduce((s, i) => s + Number(i.planned || 0), 0);
      const selSt = selFull ? (WH_STATES[selFull.state] || WH_STATES.new) : null;
      const selAssignee = selFull?.assignee_id ? (this.staffName(selFull.assignee_id) || "Назначен сотрудник") : "Любой сотрудник склада";

      const renderWhActions = j => {
        if (!j) return "";
        const s = j.state;
        const primary =
          s === "new"      ? `<button class="btn pri wide wh-big-btn" data-wh-act="accepted" onclick="AlmalyViews.transitionJob('${esc(j.id)}','accepted')">Принять в работу</button>` :
          s === "accepted" ? `<button class="btn pri wide wh-big-btn" data-wh-act="picking" onclick="AlmalyViews.transitionJob('${esc(j.id)}','picking')">Начать сборку</button>` :
          s === "picking"  ? `<button class="btn ok wide wh-big-btn" data-wh-act="packed" onclick="AlmalyViews.transitionJob('${esc(j.id)}','packed')">Собрано</button>` :
          s === "packed"   ? `<button class="btn ok wide wh-big-btn" data-wh-act="shipped" onclick="AlmalyViews.transitionJob('${esc(j.id)}','shipped')">Отгружено</button>` :
          s === "issue"    ? `<div class="wh-sub-acts">
                                <button class="btn pri wh-big-btn" data-wh-act="accepted" onclick="AlmalyViews.transitionJob('${esc(j.id)}','accepted')">Вернуть в работу</button>
                                <button class="btn ok wh-big-btn" data-wh-act="picking" onclick="AlmalyViews.transitionJob('${esc(j.id)}','picking')">Продолжить сборку</button>
                              </div>` : "";
        const issueBtn = ["new", "accepted", "picking", "packed"].includes(s)
          ? `<button class="btn danger wide" data-wh-act="issue" onclick="AlmalyViews.transitionJob('${esc(j.id)}','issue')">Сообщить о проблеме</button>`
          : "";
        return `<div class="wh-act-grid">${primary}${issueBtn}</div>`;
      };

      const stepOrder = ["new", "accepted", "picking", "packed", "shipped"];
      const curIdx = selFull ? Math.max(0, stepOrder.indexOf(selFull.state === "issue" ? "picking" : selFull.state)) : 0;

      pane.innerHTML = `
        <div class="opstats">
          <button class="opstat click" onclick="AlmalyViews.whTab='new';AlmalyViews.renderWarehouse()">
            <span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>
            <div><small>Новые</small><b>${cnt.new}</b></div>
          </button>
          <button class="opstat click" onclick="AlmalyViews.whTab='work';AlmalyViews.renderWarehouse()">
            <span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg></span>
            <div><small>В работе</small><b>${cnt.work}</b></div>
          </button>
          <button class="opstat click" onclick="AlmalyViews.whTab='packed';AlmalyViews.renderWarehouse()">
            <span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg></span>
            <div><small>Собрано</small><b>${cnt.packed}</b><em>Отгружено: ${cnt.shipped}</em></div>
          </button>
          <button class="opstat click" onclick="AlmalyViews.whTab='issue';AlmalyViews.renderWarehouse()">
            <span class="opicon red"><svg class="ic" viewBox="0 0 24 24"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>
            <div><small>Проблемы</small><b>${cnt.issue}</b></div>
          </button>
        </div>

        <div class="bar">
          <div class="search">
            <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input id="whSearch" type="search" placeholder="Накладная, артикул, инструкция или дата" value="${esc(this.whQuery)}">
          </div>
          <div class="chips">
            ${[
              ["all", `Все (${cnt.all})`],
              ["new", `Новые (${cnt.new})`],
              ["work", `В работе (${cnt.work})`],
              ["packed", `Собрано (${cnt.packed})`],
              ["issue", `Проблемы (${cnt.issue})`],
              ["shipped", `Отгружено (${cnt.shipped})`],
            ].map(([id, lbl]) => `<button class="chip" aria-pressed="${this.whTab === id}" onclick="AlmalyViews.whTab='${id}';AlmalyViews.renderWarehouse()">${lbl}</button>`).join("")}
          </div>
          ${myWarehouses.length > 1 ? `
          <div class="chips">
            <button class="chip" aria-pressed="${this.whWarehouseFilter === 'all'}" onclick="AlmalyViews.whWarehouseFilter='all';AlmalyViews.renderWarehouse()">Все склады</button>
            ${myWarehouses.map(w => `<button class="chip" aria-pressed="${this.whWarehouseFilter === w.id}" onclick="AlmalyViews.whWarehouseFilter='${esc(w.id)}';AlmalyViews.renderWarehouse()">${esc(w.name || w.code)}</button>`).join("")}
          </div>` : ""}
        </div>

        <div class="crm-split">
          <div class="crm-left">
            ${list.map(j => {
              const st = WH_STATES[j.state] || WH_STATES.new;
              const wh = whById[j.warehouse_id];
              const doc = docById[j.document_version_id];
              const ord = ordById[j.order_id];
              const isSel = sel && sel.id === j.id;
              return `
              <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(j.id)}" onclick="AlmalyViews.selectJob('${esc(j.id)}')">
                <div class="ocard-top">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span class="pill cb">${esc(doc?.number_1c || (ord ? `Заказ #${ord.number}` : `Задание ${String(j.id).slice(0, 6)}`))}</span>
                    <span class="pill ${st.tone}">${st.label}</span>
                  </div>
                  <span class="mono" style="font-size:12.5px;color:var(--mut)">${esc(j.ship_on || "Без даты")}</span>
                </div>
                <div class="ocard-main">
                  <b>${esc(wh?.name || "Склад")}</b>
                  <span>${j.instructions ? esc(j.instructions) : `Отгрузка: ${esc(j.ship_on || "—")}${doc?.packs_text ? ` · ${esc(doc.packs_text)}` : ""}`}</span>
                </div>
                <div class="ocard-foot">
                  <span>${j.assignee_id ? `Отв.: ${esc(this.staffName(j.assignee_id) || "назначен")}` : "Нажмите для состава сборки"}</span>
                  <span class="st ${st.tone}">${st.label}</span>
                </div>
              </article>`;
            }).join("") || `<div class="empty-state"><b>Заданий на сборку нет</b><p>В этом разделе сейчас пусто. Проверьте вкладку «Все» или «Перемещения».</p></div>`}
          </div>

          <div class="crm-right always">
            ${selFull ? `
            <div class="detail-card">
              <div class="detail-head">
                <span class="opicon ${selSt.tone === 'green' ? 'teal' : selSt.tone}">
                  <svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg>
                </span>
                <div class="grow">
                  <h2>${esc(selDoc?.number_1c || (selOrd ? `Заказ #${selOrd.number}` : `Сборка ${String(selFull.id).slice(0, 8)}`))}</h2>
                  <small>${esc(selWh?.name || "Склад")} · Дата отгрузки: ${esc(selFull.ship_on || "—")}</small>
                </div>
                <span class="pill ${selSt.tone}">${selSt.label}</span>
              </div>

              <div class="optrack">
                ${["Новое", "Принято", "Сборка", "Собрано", "Отгружено"].map((lbl, idx) =>
                  `<span class="${idx <= curIdx ? 'passed' : ''}">${lbl}</span>`
                ).join("")}
              </div>

              ${renderWhActions(selFull)}

              ${selFull.instructions ? `<div class="opnote ok"><b>Инструкция координатора:</b>&nbsp;${esc(selFull.instructions)}</div>` : ""}
              ${selFull.state === "issue" && selFull.issue_comment ? `<div class="opnote warn"><b>Проблема:</b>&nbsp;${esc(selFull.issue_comment)}</div>` : ""}

              <div class="facts">
                <div><span>Упаковок</span><b>${selTotalPacks || (selDoc?.packs_text || "—")}</b></div>
                <div><span>Вес</span><b>${selDoc?.weight_kg ? `${selDoc.weight_kg} кг` : "—"}</b></div>
                <div><span>Ответственный</span><b>${esc(selAssignee)}</b></div>
              </div>

              <div class="detail-box">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Позиции к сборке</span>
                ${this.jobDetailLoading.has(selFull.id) ? `<div class="skel"></div><div class="skel"></div>` :
                  detWrap?.error ? `<div class="err-box">${esc(detWrap.error)}</div>` :
                  selItems.length ? selItems.map(i => `
                    <div class="detail-kv" style="padding:6px 0">
                      <span><b>${esc(i.name || i.sku)}</b><br><small class="mono" style="color:var(--mut)">${esc(i.sku)}</small></span>
                      <b>${Number(i.planned)} ${esc(i.unit || "уп.")}</b>
                    </div>
                  `).join("") : `<div style="font-size:13px;color:var(--mut)">Позиции не указаны</div>`}
              </div>

              <div style="display:grid;gap:6px">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Накладная 1С (PDF)</span>
                ${detWrap?.docFiles?.length ? detWrap.docFiles.map(f => `
                  <div class="line-box" style="margin:0">
                    <span class="trunc">PDF · ${esc(selDoc?.number_1c || "Упаковочный лист")}</span>
                    <div style="display:flex;gap:6px">
                      <button class="btn pri xs" onclick="AlmalyOps.openFile('${esc(f.id)}', true)">Открыть PDF</button>
                      <button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(f.id)}', false)">Скачать</button>
                    </div>
                  </div>
                `).join("") : `<div class="opnote">PDF-файл накладной не прикреплён</div>`}
              </div>

              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn ghost sm" onclick="AlmalyOps.promptComment('warehouse-jobs','${esc(selFull.id)}', ()=>{delete AlmalyViews.jobDetailCache['${esc(selFull.id)}'];AlmalyViews.loadJobDetail('${esc(selFull.id)}');})">+ Комментарий</button>
                <button class="btn ghost sm" onclick="AlmalyOps.pickAndUploadFile('warehouse-jobs','${esc(selFull.id)}', {onDone:()=>{delete AlmalyViews.jobDetailCache['${esc(selFull.id)}'];AlmalyViews.loadJobDetail('${esc(selFull.id)}');}})">+ Фото сборки</button>
              </div>

              ${detWrap?.files?.length ? `
              <div style="display:grid;gap:6px">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Фото и вложения (${detWrap.files.length})</span>
                ${detWrap.files.map(f => `
                  <div class="line-box" style="margin:0">
                    <span class="trunc">${esc(f.mime || "Файл")} · ${String(f.created_at || "").slice(0, 16).replace("T", " ")}</span>
                    <button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(f.id)}', true)">Открыть</button>
                  </div>
                `).join("")}
              </div>` : ""}

              ${detWrap?.history?.length ? `
              <div style="display:grid;gap:6px">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">История статусов</span>
                ${detWrap.history.map(h => `
                  <div class="opnote" style="flex-direction:column;gap:2px;padding:8px 10px">
                    <div style="display:flex;justify-content:space-between;width:100%;font-size:12px">
                      <b>${esc(WH_STATES[h.action]?.label || h.action)}</b>
                      <span style="color:var(--mut)">${String(h.created_at || "").slice(0, 16).replace("T", " ")}</span>
                    </div>
                    ${h.comment ? `<span>${esc(h.comment)}</span>` : ""}
                  </div>
                `).join("")}
              </div>` : ""}
            </div>` : ""}
          </div>
        </div>
      `;
      const wi = document.getElementById("whSearch");
      if (wi) wi.oninput = e => {
        this.whQuery = e.target.value;
        this.renderWarehouse();
        const el = document.getElementById("whSearch");
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      };
    },

    /* ======================================================================
       2. КАБИНЕТ КУРЬЕРА (прямо из /api/shipments + 009 поля)
       ====================================================================== */
    async loadShipmentDetail(shipId) {
      if (!this.hooks?.isLive() || !shipId || this.shipDetailLoading.has(shipId)) return;
      const epoch = Api.getSessionEpoch();
      this.shipDetailLoading.add(shipId);
      try {
        const sh = await Api.getShipment(shipId);
        if (epoch !== Api.getSessionEpoch()) return;
        this.shipDetailCache[shipId] = { shipment: sh };
        this.renderCourier();
      } catch (e) {
        if (e.name !== "AbortError") {
          this.shipDetailCache[shipId] = { error: Api.friendlyError(e) };
          this.renderCourier();
        }
      } finally {
        this.shipDetailLoading.delete(shipId);
      }
    },

    selectShipment(shipId) {
      this.selectedShipId = shipId;
      this.renderCourier();
      if (this.hooks?.isLive()) this.loadShipmentDetail(shipId);
    },

    async departShipment(shipId) {
      const key = "dep-" + shipId;
      if (this._busy.has(key)) return;
      this._busy.add(key);
      try {
        if (this.hooks?.isLive()) {
          await Api.departShipment(shipId);
          delete this.shipDetailCache[shipId];
          await this.hooks?.syncLive?.({ silent: true });
          await this.loadShipmentDetail(shipId);
          this.hooks?.toast?.("Выезд зафиксирован — рейс в пути");
        } else {
          const sh = (this.hooks?.getRawShipments?.() || []).find(x => x.id === shipId);
          if (sh) sh.state = "in_transit";
          this.renderCourier();
        }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete(key);
      }
    },

    async submitReceiptFull(shipId, refused = false) {
      const key = "rcpt-" + shipId;
      if (this._busy.has(key)) return;
      this._busy.add(key);
      try {
        if (this.hooks?.isLive()) {
          const sh = this.shipDetailCache[shipId]?.shipment || await Api.getShipment(shipId);
          const items = sh?.items || [];
          if (!items.length) { this.hooks?.toast?.("В рейсе нет товарных позиций для вручения"); return; }
          const delivered = {};
          items.forEach(it => {
            delivered[it.item_id] = refused ? "0.000" : Number(it.planned).toFixed(3);
          });
          await Api.receiptShipment(shipId, delivered);
          delete this.shipDetailCache[shipId];
          await this.hooks?.syncLive?.({ silent: true });
          await this.loadShipmentDetail(shipId);
          this.hooks?.toast?.(refused ? "Зафиксирован отказ от получения" : "Вручение подтверждено");
        } else {
          const sh = (this.hooks?.getRawShipments?.() || []).find(x => x.id === shipId);
          if (sh) sh.state = refused ? "failed" : "delivered";
          this.renderCourier();
        }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete(key);
      }
    },

    async openPartialReceiptModal(shipId) {
      let sh = this.shipDetailCache[shipId]?.shipment || (this.hooks?.getRawShipments?.() || []).find(x => x.id === shipId);
      if (this.hooks?.isLive() && (!sh || !Array.isArray(sh.items))) {
        try { sh = await Api.getShipment(shipId); this.shipDetailCache[shipId] = { shipment: sh }; }
        catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      const items = sh?.items || [];
      if (!items.length) { this.hooks?.toast?.("Нет позиций для частичного вручения"); return; }

      const card = document.getElementById("modalBody");
      card.classList.remove("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Частичное вручение</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <div class="opnote">Укажите фактически вручённое количество по каждой позиции (от 0 до планового).</div>
        <div style="display:grid;gap:8px" id="partRcptRows">
          ${items.map(it => `
            <label class="field">
              <span>${esc(it.name || it.sku)} <small class="mono">(план: ${Number(it.planned)} ${esc(it.unit || 'уп.')})</small></span>
              <input type="number" step="any" min="0" max="${Number(it.planned)}" data-item-id="${esc(it.item_id)}" value="${Number(it.planned)}">
            </label>
          `).join("")}
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" class="btn pri" onclick="AlmalyViews.savePartialReceipt('${esc(shipId)}')">Подтвердить</button>
        </div>
      `;
      document.getElementById("modal").classList.add("show");
    },

    async savePartialReceipt(shipId) {
      const inputs = [...document.querySelectorAll("#partRcptRows input[data-item-id]")];
      const delivered = {};
      for (const inp of inputs) {
        const val = Math.max(0, Number(inp.value || 0));
        const max = Number(inp.max || val);
        if (val > max) { this.hooks?.toast?.("Количество не может превышать плановое"); return; }
        delivered[inp.dataset.itemId] = val.toFixed(3);
      }
      try {
        if (this.hooks?.isLive()) {
          await Api.receiptShipment(shipId, delivered);
          delete this.shipDetailCache[shipId];
          await this.hooks?.syncLive?.({ silent: true });
          await this.loadShipmentDetail(shipId);
        }
        window.closeModal?.();
        this.hooks?.toast?.("Вручение по позициям сохранено");
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      }
    },

    async openTransferRequestModal(shipId) {
      const me = this.hooks?.getMe?.();
      let couriers = [];
      if (this.hooks?.isLive()) {
        try { couriers = await Api.staff("courier"); } catch {}
      } else {
        couriers = (this.hooks?.getStaff?.() || []).filter(s => (s.roles || []).includes("courier"));
      }
      const targets = couriers.filter(c => !me || c.id !== me.id);
      if (!targets.length) {
        this.hooks?.toast?.("Нет другого активного курьера для передачи"); return;
      }
      const card = document.getElementById("modalBody");
      card.classList.remove("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Передать заказ другому курьеру</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <label class="field">Кому передать
          <select id="trTarget">${targets.map(c => `<option value="${esc(c.id)}">${esc(c.display_name)}</option>`).join("")}</select>
        </label>
        <label class="field">Причина передачи
          <input id="trReason" placeholder="Например: по пути другому курьеру / не успеваю в окно">
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" class="btn pri" onclick="AlmalyViews.submitTransferRequest('${esc(shipId)}')">Отправить запрос</button>
        </div>
      `;
      document.getElementById("modal").classList.add("show");
    },

    async submitTransferRequest(shipId) {
      const targetId = document.getElementById("trTarget")?.value;
      const reason = document.getElementById("trReason")?.value.trim();
      if (!targetId) { this.hooks?.toast?.("Выберите курьера"); return; }
      if (!reason) { this.hooks?.toast?.("Укажите причину передачи"); return; }
      try {
        if (this.hooks?.isLive()) {
          await Api.requestTransfer(shipId, targetId, reason);
          await this.hooks?.syncLive?.({ silent: true });
        }
        window.closeModal?.();
        this.renderCourier();
        this.hooks?.toast?.("Запрос передачи отправлен координатору");
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      }
    },

    renderCourier() {
      const pane = document.getElementById("pane-courier");
      if (!pane) return;
      const isLive = Boolean(this.hooks?.isLive());
      const me = this.hooks?.getMe?.();
      const rawShips = this.hooks?.getRawShipments?.() || [];
      const transfers = this.hooks?.getRawTransfers?.() || [];
      const today = todayIso();
      const tomorrow = tomorrowIso();

      const myShips = isLive && me && (me.roles || []).includes("courier") && !(me.roles || []).some(r => ["director","operations","coordinator"].includes(r))
        ? rawShips.filter(s => !s.courier_id || s.courier_id === me.id)
        : rawShips.slice();

      const isDone = s => ["delivered", "partial", "failed", "cancelled"].includes(s.state);
      const cnt = {
        all: myShips.length,
        today: myShips.filter(s => s.scheduled_on === today && !isDone(s)).length,
        tomorrow: myShips.filter(s => s.scheduled_on === tomorrow && !isDone(s)).length,
        nodate: myShips.filter(s => !s.scheduled_on && !isDone(s)).length,
        transit: myShips.filter(s => s.state === "in_transit").length,
        done: myShips.filter(isDone).length,
      };

      const earnedTotal = myShips
        .filter(s => s.state === "delivered" || s.state === "partial")
        .reduce((acc, s) => acc + Number(s.payout_rub || 0), 0);
      const activePayout = myShips
        .filter(s => !isDone(s))
        .reduce((acc, s) => acc + Number(s.payout_rub || 0), 0);

      let list = myShips.filter(s => {
        if (this.courTab === "today") return s.scheduled_on === today && !isDone(s);
        if (this.courTab === "tomorrow") return s.scheduled_on === tomorrow && !isDone(s);
        if (this.courTab === "nodate") return !s.scheduled_on && !isDone(s);
        if (this.courTab === "transit") return s.state === "in_transit";
        if (this.courTab === "done") return isDone(s);
        return true;
      });
      if (this.courQuery.trim()) {
        const q = this.courQuery.toLowerCase();
        list = list.filter(s => (`${s.number_1c || ""} ${s.recipient || ""} ${s.address || ""} ${s.phone || ""} ${s.comment || ""}`).toLowerCase().includes(q));
      }

      const sel = list.find(s => s.id === this.selectedShipId) || list[0] || null;
      if (sel && sel.id !== this.selectedShipId) this.selectedShipId = sel.id;
      if (sel && isLive && !this.shipDetailCache[sel.id] && !this.shipDetailLoading.has(sel.id)) {
        this.loadShipmentDetail(sel.id);
      }

      const detWrap = sel ? this.shipDetailCache[sel.id] : null;
      const selFull = detWrap?.shipment || sel;
      const selSt = selFull ? (SHIP_STATES[selFull.state] || SHIP_STATES.planned) : null;
      const selItems = selFull?.items || [];
      const selPacks = selItems.reduce((s, i) => s + Number(i.planned || 0), 0);
      const selPendingTr = selFull ? transfers.find(t => t.shipment_id === selFull.id && t.state === "pending") : null;
      const navUrl = selFull?.address
        ? (selFull.lat != null && selFull.lng != null
            ? `https://yandex.ru/maps/?rtext=~${selFull.lat},${selFull.lng}&rtt=auto`
            : `https://yandex.ru/maps/?text=${encodeURIComponent(selFull.address)}`)
        : null;

      pane.innerHTML = `
        <div class="opstats">
          <button class="opstat click" onclick="AlmalyViews.courTab='today';AlmalyViews.renderCourier()">
            <span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg></span>
            <div><small>Сегодня</small><b>${cnt.today}</b><em>Завтра: ${cnt.tomorrow}</em></div>
          </button>
          <button class="opstat click" onclick="AlmalyViews.courTab='transit';AlmalyViews.renderCourier()">
            <span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg></span>
            <div><small>В пути</small><b>${cnt.transit}</b><em>Активных: ${myShips.length - cnt.done}</em></div>
          </button>
          <button class="opstat click" onclick="AlmalyViews.courTab='done';AlmalyViews.renderCourier()">
            <span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg></span>
            <div><small>Мой заработок</small><b>${fmtMoney(earnedTotal)}</b><em>В работе: ${fmtMoney(activePayout)}</em></div>
          </button>
          <button class="opstat click" onclick="window.switchTab('map')">
            <span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/></svg></span>
            <div><small>Карта маршрута</small><b>${myShips.filter(s => s.lat != null && s.lng != null).length}</b><em>точек с GPS</em></div>
          </button>
        </div>

        <div class="bar">
          <div class="search">
            <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input id="courSearch" type="search" placeholder="Накладная, адрес, получатель, комментарий" value="${esc(this.courQuery)}">
          </div>
          <div class="chips">
            ${[
              ["all", `Все (${cnt.all})`],
              ["today", `Сегодня (${cnt.today})`],
              ["tomorrow", `Завтра (${cnt.tomorrow})`],
              ["nodate", `Без даты (${cnt.nodate})`],
              ["transit", `В пути (${cnt.transit})`],
              ["done", `Завершённые (${cnt.done})`],
            ].map(([id, lbl]) => `<button class="chip" aria-pressed="${this.courTab === id}" onclick="AlmalyViews.courTab='${id}';AlmalyViews.renderCourier()">${lbl}</button>`).join("")}
          </div>
        </div>

        <div class="crm-split">
          <div class="crm-left">
            ${list.map(s => {
              const st = SHIP_STATES[s.state] || SHIP_STATES.planned;
              const isSel = sel && sel.id === s.id;
              const hasPend = transfers.some(t => t.shipment_id === s.id && t.state === "pending");
              return `
              <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(s.id)}" onclick="AlmalyViews.selectShipment('${esc(s.id)}')">
                <div class="ocard-top">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <span class="pill cb">${esc(s.number_1c || `Рейс ${String(s.id).slice(0, 6)}`)}</span>
                    <span class="pill ${hasPend ? 'amber' : st.tone}">${hasPend ? 'Запрос передачи' : st.label}</span>
                  </div>
                  <b class="num">${s.payout_rub != null ? fmtMoney(s.payout_rub) : "—"}</b>
                </div>
                <div class="ocard-main">
                  <b>${esc(s.address || "Адрес не указан")}</b>
                  <span>${esc(s.recipient || "Получатель не указан")}${s.phone ? ` · ${esc(s.phone)}` : ""}</span>
                </div>
                ${s.comment ? `<div style="font-size:12px;color:var(--mut)" class="trunc">Комментарий: ${esc(s.comment)}</div>` : ""}
                <div class="ocard-foot">
                  <span>${esc([s.scheduled_on || "Без даты", s.delivery_window].filter(Boolean).join(" · "))}</span>
                  <span>${s.weight_kg ? `${s.weight_kg} кг` : ""}${s.m2 ? ` · ${s.m2} м²` : ""}</span>
                </div>
              </article>`;
            }).join("") || `<div class="empty-state"><b>Доставок пока нет</b><p>Назначенные вам рейсы появятся здесь автоматически.</p></div>`}
          </div>

          <div class="crm-right always">
            ${selFull ? `
            <div class="detail-card">
              <div class="detail-head">
                <span class="opicon ${selSt.tone === 'green' ? 'teal' : selSt.tone}">
                  <svg class="ic" viewBox="0 0 24 24"><path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>
                </span>
                <div class="grow">
                  <h2>${esc(selFull.number_1c || `Рейс ${String(selFull.id).slice(0, 8)}`)}</h2>
                  <small>${esc([selFull.scheduled_on || "Без даты", selFull.delivery_window].filter(Boolean).join(" · "))}</small>
                </div>
                <span class="pill ${selSt.tone}">${selSt.label}</span>
              </div>

              ${selPendingTr ? `<div class="opnote warn">Отправлен запрос на передачу: ${esc(selPendingTr.reason)}</div>` : ""}
              ${selFull.comment ? `<div class="opnote ok"><b>Комментарий:</b>&nbsp;${esc(selFull.comment)}</div>` : ""}

              ${!isDone(selFull) ? `
              <div class="wh-act-grid">
                ${selFull.state !== "in_transit"
                  ? `<button class="btn pri wide wh-big-btn" data-cour-act="depart" onclick="AlmalyViews.departShipment('${esc(selFull.id)}')">Выехал на доставку</button>`
                  : `<button class="btn ok wide wh-big-btn" data-cour-act="delivered" onclick="AlmalyViews.submitReceiptFull('${esc(selFull.id)}', false)">Подтвердить вручение</button>
                     <div class="cour-act-row">
                       <button class="btn ghost" data-cour-act="partial" onclick="AlmalyViews.openPartialReceiptModal('${esc(selFull.id)}')">Частично</button>
                       <button class="btn danger" data-cour-act="failed" onclick="AlmalyViews.submitReceiptFull('${esc(selFull.id)}', true)">Отказ</button>
                     </div>`}
                ${!selPendingTr && selFull.state !== "in_transit"
                  ? `<button class="btn ghost wide" data-cour-act="transfer" onclick="AlmalyViews.openTransferRequestModal('${esc(selFull.id)}')">Передать другому курьеру</button>` : ""}
              </div>` : ""}

              <div class="cour-link-row">
                ${selFull.phone ? `<a class="btn ghost sm" href="tel:${esc(selFull.phone.replace(/[^\d+]/g, ''))}">Позвонить</a>` : ""}
                ${navUrl ? `<a class="btn ghost sm" href="${navUrl}" target="_blank" rel="noopener">Навигатор</a>` : ""}
              </div>

              <div class="facts">
                <div><span>Упаковки</span><b>${selPacks || "—"}</b></div>
                <div><span>Вес</span><b>${selFull.weight_kg != null ? `${selFull.weight_kg} кг` : "—"}</b></div>
                <div><span>Выплата</span><b>${selFull.payout_rub != null ? fmtMoney(selFull.payout_rub) : "—"}</b></div>
              </div>

              <div class="detail-box">
                <div class="detail-kv" style="padding:4px 0"><span>Получатель</span><b>${esc(selFull.recipient || "—")}</b></div>
                <div class="detail-kv" style="padding:4px 0"><span>Телефон</span><b class="mono">${esc(selFull.phone || "—")}</b></div>
                <div class="detail-kv" style="padding:4px 0"><span>Адрес</span><b>${esc(selFull.address || "—")}</b></div>
                <div class="detail-kv" style="padding:4px 0"><span>Интервал</span><b>${esc(selFull.delivery_window || "—")}</b></div>
                ${selFull.m2 != null ? `<div class="detail-kv" style="padding:4px 0"><span>Площадь</span><b>${selFull.m2} м²</b></div>` : ""}
                ${selFull.distance_km != null ? `<div class="detail-kv" style="padding:4px 0"><span>Дистанция</span><b>${selFull.distance_km} км</b></div>` : ""}
              </div>

              <div class="detail-box">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Состав рейса</span>
                ${this.shipDetailLoading.has(selFull.id) ? `<div class="skel"></div>` :
                  detWrap?.error ? `<div class="err-box">${esc(detWrap.error)}</div>` :
                  selItems.length ? selItems.map(i => `
                    <div class="detail-kv" style="padding:5px 0">
                      <span><b>${esc(i.name || i.sku)}</b> <small class="mono" style="color:var(--mut)">${esc(i.sku)}</small></span>
                      <b>${i.delivered != null ? `${Number(i.delivered)}/` : ""}${Number(i.planned)} ${esc(i.unit || "уп.")}</b>
                    </div>
                  `).join("") : `<div style="font-size:13px;color:var(--mut)">Позиции не указаны</div>`}
              </div>
            </div>` : ""}
          </div>
        </div>
      `;
      const ci = document.getElementById("courSearch");
      if (ci) ci.oninput = e => {
        this.courQuery = e.target.value;
        this.renderCourier();
        const el = document.getElementById("courSearch");
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      };
    },

    /* ======================================================================
       3. РАБОЧЕЕ ПРОСТРАНСТВО КООРДИНАТОРА + МОДАЛКИ 009
       ====================================================================== */
    buildCoordinatorQueuesHtml(ctx) {
      const { handoffs, orders, rawTransfers } = ctx;
      const orderByDeal = new Set(orders.map(o => o.dealId).filter(Boolean));
      const newHandoffs = handoffs.filter(h => !h.accepted);
      const acceptedHandoffs = handoffs.filter(h => h.accepted && !orderByDeal.has(h.dealId));

      const waitingDocs = orders.filter(o => !o.docs.some(d => d.kind === "packing" || d.ver));
      const readyForWh = orders.filter(o => o.docs.length > 0 && (!o.picks.length || o.picks.every(p => p.state === "new")) && o.state !== "closed");
      const picking = orders.filter(o => o.picks.some(p => ["new", "accepted", "picking"].includes(p.state)));
      const issues = orders.filter(o =>
        o.picks.some(p => p.state === "issue") ||
        (o.transferReq && o.transferReq.status === "pending") ||
        rawTransfers.some(t => t.state === "pending" && o.shipments?.some(s => s.id === t.shipment_id))
      );
      const readyToShip = orders.filter(o =>
        o.picks.length > 0 &&
        o.picks.every(p => ["packed", "shipped"].includes(p.state)) &&
        !o.shipments?.some(s => ["in_transit", "delivered"].includes(s.state))
      );
      const inDelivery = orders.filter(o => o.shipments?.some(s => s.state === "in_transit"));
      const pickupCarrier = orders.filter(o => o.shipments?.some(s => s.method === "pickup" || s.method === "carrier"));
      const completed = orders.filter(o =>
        o.state === "closed" || (o.shipments?.length > 0 && o.shipments.every(s => s.state === "delivered"))
      );

      const queues = [
        { id: "handoffs_new",  label: "Новые передачи",      items: newHandoffs,      type: "handoff" },
        { id: "handoffs_work", label: "Принятые в работу",   items: acceptedHandoffs, type: "accepted_handoff" },
        { id: "wait_docs",     label: "Ожидают документы",   items: waitingDocs,      type: "order" },
        { id: "ready_wh",      label: "Готовы на склад",     items: readyForWh,       type: "order" },
        { id: "picking",       label: "На сборке",           items: picking,          type: "order" },
        { id: "issues",        label: "Проблемы",            items: issues,           type: "order" },
        { id: "ready_ship",    label: "Готовы к отгрузке",   items: readyToShip,      type: "order" },
        { id: "in_delivery",   label: "В доставке",          items: inDelivery,       type: "order" },
        { id: "pickup",        label: "Самовывоз / ТК",      items: pickupCarrier,    type: "order" },
        { id: "completed",     label: "Завершённые",         items: completed,        type: "order" },
      ];

      if (!this._coordTouched) {
        const firstNonEmpty = queues.find(q => q.items.length > 0);
        if (firstNonEmpty) this.coordQueue = firstNonEmpty.id;
      }
      const cur = queues.find(q => q.id === this.coordQueue) || queues[0];

      let cardsHtml = "";
      if (cur.type === "handoff") {
        cardsHtml = cur.items.map(ho => `
          <article class="ocard" data-entity-id="${esc(ho.dealId)}">
            <div class="ocard-top">
              <span class="pill blue">Новая передача сделки</span>
              <b class="num">${fmtMoney(ho.amount)}</b>
            </div>
            <div class="ocard-main">
              <b>${esc(ho.client)}</b>
              <span>${esc(ho.sku || "Без описания")} · менеджер ${esc(ho.manager)}</span>
            </div>
            <div class="ocard-foot">
              <span>Ждёт принятия координатором</span>
              <button class="btn pri xs" onclick="acceptHandoff('${esc(ho.id)}')">Принять в работу</button>
            </div>
          </article>
        `).join("") || `<div class="empty-state"><b>Новых передач нет</b><p>Когда менеджер передаст сделку, она появится здесь.</p></div>`;
      } else if (cur.type === "accepted_handoff") {
        cardsHtml = cur.items.map(ho => `
          <article class="ocard" data-entity-id="${esc(ho.dealId)}">
            <div class="ocard-top">
              <span class="pill green">Принята в работу</span>
              <b class="num">${fmtMoney(ho.amount)}</b>
            </div>
            <div class="ocard-main">
              <b>${esc(ho.client)}</b>
              <span>${esc(ho.sku || "Без описания")} · менеджер ${esc(ho.manager)}</span>
            </div>
            <div class="ocard-foot">
              <span>Сделка готова к оформлению заказа</span>
              <button class="btn pri xs" onclick="openNewOrderModalFromDeal('${esc(ho.dealId)}')">Создать заказ из сделки</button>
            </div>
          </article>
        `).join("") || `<div class="empty-state"><b>Нет принятых сделок без заказа</b></div>`;
      } else {
        cardsHtml = cur.items.map(o => {
          const whLabel = (o.warehouses || []).map(w => w === "tver" ? "Тверь" : "Балашиха").join(" + ") || "Склад не назначен";
          return `
          <article class="ocard" data-entity-id="${esc(o.shipmentId || o.id)}" onclick="openOrder('${esc(o.id)}')">
            <div class="ocard-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="pill ${o.cb ? 'cb' : 'amber'}">${esc(o.cb || `#${o.number || ''} · Ждёт 1С`)}</span>
                <span class="pill ${o.tone === 'amber' ? 'amber' : o.tone === 'green' ? 'green' : o.tone === 'red' ? 'red' : 'blue'}">${esc(o.stageLabel)}</span>
              </div>
              <b class="num">${o.hasUnpriced ? 'Цена не указана' : fmtMoney(o.amount)}</b>
            </div>
            <div class="ocard-main">
              <b>${esc(o.client)}</b>
              <span>${esc(o.itemsSummary || o.address || "Адрес не указан")}${o.packs ? ` · ${o.packs} уп.` : ""}</span>
            </div>
            <div class="ocard-foot">
              <span>${esc(whLabel)} · ${esc(o.courier)}</span>
              <span>${esc(o.shipOn)}</span>
            </div>
          </article>`;
        }).join("") || `<div class="empty-state"><b>В очереди «${esc(cur.label)}» пусто</b></div>`;
      }

      return `
        <div class="sec-h"><h3>Рабочие очереди координатора</h3></div>
        <div class="coord-queues">
          ${queues.map(q => `
            <button type="button" class="coord-q" aria-pressed="${this.coordQueue === q.id}" onclick="AlmalyViews._coordTouched=true;AlmalyViews.coordQueue='${q.id}';renderDash()">
              ${esc(q.label)} <i>${q.items.length}</i>
            </button>
          `).join("")}
        </div>
        <div style="display:grid;gap:10px">${cardsHtml}</div>
      `;
    },

    /* --- Модалка: Создать задание на склад (009: assignee_id + instructions!) --- */
    _whStaffByCode: {},
    async loadWarehouseAssignees(warehouseId) {
      const sel = document.getElementById("wjAssignee");
      if (!sel) return;
      const wh = (this.hooks?.getWarehouses?.() || []).find(w => w.id === warehouseId);
      const code = wh?.code || "";
      if (!code || !this.hooks?.isLive()) {
        sel.innerHTML = `<option value="">Любой сотрудник склада</option>`;
        return;
      }
      sel.innerHTML = `<option value="">Загрузка сотрудников…</option>`;
      try {
        const list = await Api.listWarehouseStaff(code);
        this._whStaffByCode[code] = Array.isArray(list) ? list : [];
        sel.innerHTML = `<option value="">Любой сотрудник склада</option>` +
          this._whStaffByCode[code].map(u => `<option value="${esc(u.id)}">${esc(u.display_name)}</option>`).join("");
      } catch {
        sel.innerHTML = `<option value="">Любой сотрудник склада</option>`;
      }
    },

    async openCreateWarehouseJobModal(orderId) {
      const isLive = Boolean(this.hooks?.isLive());
      let ordDetail = null;
      if (isLive) {
        try { ordDetail = await Api.getOrder(orderId); } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      const warehouses = this.hooks?.getWarehouses?.() || [];
      const docs = (this.hooks?.getRawDocs?.() || []).filter(d => d.order_id === orderId && d.kind === "packing");
      if (isLive && !docs.length) {
        this.hooks?.toast?.("Сначала прикрепите упаковочный лист 1С (PDF) к заказу");
        return;
      }
      const items = ordDetail?.items || [];
      const card = document.getElementById("modalBody");
      card.classList.add("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Задание на склад · Заказ #${esc(ordDetail?.number || "")}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <div class="f3">
          <label class="field">Склад отгрузки *
            <select id="wjWh" onchange="AlmalyViews.loadWarehouseAssignees(this.value)">${warehouses.map(w => `<option value="${esc(w.id)}">${esc(w.name || w.code)}</option>`).join("")}</select>
          </label>
          <label class="field">Ответственный склада
            <select id="wjAssignee"><option value="">Любой сотрудник склада</option></select>
          </label>
          <label class="field">Дата отгрузки *
            <input id="wjDate" type="date" value="${todayIso()}">
          </label>
        </div>
        <label class="field">Упаковочный лист 1С (версия PDF) *
          <select id="wjDoc">${docs.map(d => `<option value="${esc(d.id)}">v${d.version} · ${esc(d.number_1c || d.document_key)}</option>`).join("")}</select>
        </label>
        <label class="field">Инструкции для сборки (009)
          <input id="wjInstr" placeholder="Например: проверить партию и тон, упаковать на паллету">
        </label>
        <div class="field">
          <span>Количество к сборке с этого склада (можно разделить заказ на несколько складов)</span>
          <div id="wjItems" style="display:grid;gap:6px">
            ${items.map(it => `
              <div class="line-box" style="margin:0;gap:10px">
                <div class="grow"><b>${esc(it.name)}</b> <small class="mono" style="color:var(--mut)">${esc(it.sku)} · всего ${Number(it.quantity)} ${esc(it.unit)}</small></div>
                <input type="number" step="any" min="0" max="${Number(it.quantity)}" data-item-id="${esc(it.id)}" value="${Number(it.quantity)}" style="width:92px;height:34px;padding:0 8px;border-radius:8px;border:1px solid var(--line2);background:var(--surf2);color:var(--ink)">
              </div>
            `).join("")}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" id="wjSaveBtn" class="btn pri" onclick="AlmalyViews.saveWarehouseJob('${esc(orderId)}')">Отправить на склад</button>
        </div>
      `;
      document.getElementById("modal").classList.add("show");
      if (warehouses[0]) await this.loadWarehouseAssignees(warehouses[0].id);
    },

    async saveWarehouseJob(orderId) {
      if (this._busy.has("wj-create")) return;
      const warehouse_id = document.getElementById("wjWh")?.value;
      const assignee_id = document.getElementById("wjAssignee")?.value || undefined;
      const instructions = document.getElementById("wjInstr")?.value.trim() || undefined;
      const document_version_id = document.getElementById("wjDoc")?.value;
      const ship_on = document.getElementById("wjDate")?.value || todayIso();
      const items = [...document.querySelectorAll("#wjItems input[data-item-id]")]
        .map(inp => ({ item_id: inp.dataset.itemId, planned: Number(inp.value || 0) }))
        .filter(x => x.planned > 0)
        .map(x => ({ item_id: x.item_id, planned: x.planned.toFixed(3) }));
      if (!warehouse_id || !document_version_id) { this.hooks?.toast?.("Выберите склад и документ 1С"); return; }
      if (!items.length) { this.hooks?.toast?.("Укажите количество хотя бы по одной позиции"); return; }

      this._busy.add("wj-create");
      const btn = document.getElementById("wjSaveBtn");
      if (btn) btn.disabled = true;
      try {
        const body = { warehouse_id, document_version_id, ship_on, items };
        if (assignee_id) body.assignee_id = assignee_id;
        if (instructions) body.instructions = instructions;
        await Api.createWarehouseJob(orderId, body);
        await this.hooks?.syncLive?.({ silent: true });
        window.closeModal?.();
        this.hooks?.toast?.("Задание отправлено на склад");
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete("wj-create");
        if (btn) btn.disabled = false;
      }
    },

    /* --- Модалка: Создать отгрузку / рейс (009: delivery_window + comment!) --- */
    async openCreateShipmentModal(orderId) {
      const isLive = Boolean(this.hooks?.isLive());
      let ordDetail = null;
      let couriers = [];
      if (isLive) {
        try {
          [ordDetail, couriers] = await Promise.all([
            Api.getOrder(orderId),
            Api.staff("courier").catch(() => []),
          ]);
        } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      const warehouses = this.hooks?.getWarehouses?.() || [];
      const clients = this.hooks?.getClients?.() || [];
      const client = clients.find(c => c.id === ordDetail?.client_id);
      const items = ordDetail?.items || [];

      const card = document.getElementById("modalBody");
      card.classList.add("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Новая отгрузка · Заказ #${esc(ordDetail?.number || "")}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <div class="f3">
          <label class="field">Способ
            <select id="shMethod" onchange="document.getElementById('shCourWrap').style.display=this.value==='courier'?'':'none'">
              <option value="courier">Курьер</option>
              <option value="pickup">Самовывоз</option>
              <option value="carrier">Транспортная компания</option>
            </select>
          </label>
          <label class="field">Склад
            <select id="shWh"><option value="">Не указан</option>${warehouses.map(w => `<option value="${esc(w.id)}">${esc(w.name || w.code)}</option>`).join("")}</select>
          </label>
          <label class="field">Дата
            <input id="shDate" type="date" value="${todayIso()}">
          </label>
        </div>
        <div class="f2">
          <label class="field">Временной интервал<input id="shWin" placeholder="10:00–14:00"></label>
          <label class="field" id="shCourWrap">Курьер
            <select id="shCour"><option value="">Не назначен</option>${couriers.map(c => `<option value="${esc(c.id)}">${esc(c.display_name)}</option>`).join("")}</select>
          </label>
        </div>
        <div class="f2">
          <label class="field">Получатель<input id="shRecip" value="${esc(client?.name || "")}" placeholder="ФИО или компания"></label>
          <label class="field">Телефон<input id="shPhone" value="${esc(client?.phone || "")}" placeholder="+7 926 ..."></label>
        </div>
        <label class="field">Адрес доставки<input id="shAddr" value="${esc(client?.address || client?.city || "")}" placeholder="Город, улица, дом"></label>
        <label class="field">Комментарий курьеру / логистике<input id="shComm" placeholder="Пропуск, заезд со двора, звонить за час"></label>
        <div class="field">
          <span>Позиции в эту отгрузку</span>
          <div id="shItems" style="display:grid;gap:6px">
            ${items.map(it => `
              <div class="line-box" style="margin:0;gap:10px">
                <div class="grow"><b>${esc(it.name)}</b> <small class="mono" style="color:var(--mut)">${esc(it.sku)} · в заказе ${Number(it.quantity)} ${esc(it.unit)}</small></div>
                <input type="number" step="any" min="0" max="${Number(it.quantity)}" data-item-id="${esc(it.id)}" value="${Number(it.quantity)}" style="width:92px;height:34px;padding:0 8px;border-radius:8px;border:1px solid var(--line2);background:var(--surf2);color:var(--ink)">
              </div>
            `).join("")}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" id="shSaveBtn" class="btn pri" onclick="AlmalyViews.saveShipment('${esc(orderId)}')">Создать отгрузку</button>
        </div>
      `;
      document.getElementById("modal").classList.add("show");
    },

    async saveShipment(orderId) {
      if (this._busy.has("sh-create")) return;
      const method = document.getElementById("shMethod")?.value || "courier";
      const warehouse_id = document.getElementById("shWh")?.value || undefined;
      const courier_id = method === "courier" ? (document.getElementById("shCour")?.value || undefined) : undefined;
      const scheduled_on = document.getElementById("shDate")?.value || undefined;
      const delivery_window = document.getElementById("shWin")?.value.trim() || undefined;
      const recipient = document.getElementById("shRecip")?.value.trim() || undefined;
      const phone = document.getElementById("shPhone")?.value.trim() || undefined;
      const address = document.getElementById("shAddr")?.value.trim() || undefined;
      const comment = document.getElementById("shComm")?.value.trim() || undefined;
      const items = [...document.querySelectorAll("#shItems input[data-item-id]")]
        .map(inp => ({ item_id: inp.dataset.itemId, planned: Number(inp.value || 0) }))
        .filter(x => x.planned > 0)
        .map(x => ({ item_id: x.item_id, planned: x.planned.toFixed(3) }));
      if (!items.length) { this.hooks?.toast?.("Укажите хотя бы одну позицию в отгрузку"); return; }

      this._busy.add("sh-create");
      const btn = document.getElementById("shSaveBtn");
      if (btn) btn.disabled = true;
      try {
        const body = { method, items };
        if (warehouse_id) body.warehouse_id = warehouse_id;
        if (courier_id) body.courier_id = courier_id;
        if (scheduled_on) body.scheduled_on = scheduled_on;
        if (delivery_window) body.delivery_window = delivery_window;
        if (recipient) body.recipient = recipient;
        if (phone) body.phone = phone;
        if (address) body.address = address;
        if (comment) body.comment = comment;
        await Api.createShipment(orderId, body);
        await this.hooks?.syncLive?.({ silent: true });
        window.closeModal?.();
        this.hooks?.toast?.(`Отгрузка (${METHOD_LABELS[method] || method}) создана`);
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete("sh-create");
        if (btn) btn.disabled = false;
      }
    },

    /* --- Модалка: Редактировать рейс (009: PATCH /api/shipments/{id}) --- */
    openEditShipmentModal(shipmentId) {
      const sh = (this.hooks?.getRawShipments?.() || []).find(s => s.id === shipmentId);
      if (!sh) return;
      const card = document.getElementById("modalBody");
      card.classList.remove("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Редактирование рейса</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <div class="opnote">При изменении адреса устаревшие GPS-координаты сбрасываются автоматически. Ручная фиксация курьера сохраняется.</div>
        <div class="f2">
          <label class="field">Дата доставки<input id="esDate" type="date" value="${esc(sh.scheduled_on || "")}"></label>
          <label class="field">Интервал<input id="esWin" value="${esc(sh.delivery_window || "")}" placeholder="10:00–14:00"></label>
        </div>
        <div class="f2">
          <label class="field">Получатель<input id="esRecip" value="${esc(sh.recipient || "")}"></label>
          <label class="field">Телефон<input id="esPhone" value="${esc(sh.phone || "")}"></label>
        </div>
        <label class="field">Адрес доставки<input id="esAddr" value="${esc(sh.address || "")}"></label>
        <label class="field">Комментарий<input id="esComm" value="${esc(sh.comment || "")}"></label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" id="esSaveBtn" class="btn pri" onclick="AlmalyViews.saveEditShipment('${esc(shipmentId)}')">Сохранить</button>
        </div>
      `;
      document.getElementById("modal").classList.add("show");
    },

    async saveEditShipment(shipmentId) {
      if (this._busy.has("sh-edit-" + shipmentId)) return;
      const body = {};
      const dt = document.getElementById("esDate")?.value || "";
      const win = document.getElementById("esWin")?.value.trim() || "";
      const recip = document.getElementById("esRecip")?.value.trim() || "";
      const phone = document.getElementById("esPhone")?.value.trim() || "";
      const addr = document.getElementById("esAddr")?.value.trim() || "";
      const comm = document.getElementById("esComm")?.value.trim() || "";

      body.scheduled_on = dt || null;
      body.delivery_window = win || null;
      body.recipient = recip || null;
      body.phone = phone || null;
      body.address = addr || null;
      body.comment = comm || null;

      this._busy.add("sh-edit-" + shipmentId);
      const btn = document.getElementById("esSaveBtn");
      if (btn) btn.disabled = true;
      try {
        if (this.hooks?.isLive()) {
          await Api.patchShipment(shipmentId, body);
          delete this.shipDetailCache[shipmentId];
          await this.hooks?.syncLive?.({ silent: true });
          window.renderOrderSheet?.();
        }
        window.closeModal?.();
        this.hooks?.toast?.("Параметры рейса обновлены");
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busy.delete("sh-edit-" + shipmentId);
        if (btn) btn.disabled = false;
      }
    },

    SHIP_STATES,
    WH_STATES,
    METHOD_LABELS,
  };

  window.AlmalyViews = Views;
})();
