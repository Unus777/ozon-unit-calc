/* ==========================================================================
   operations.js — Этапы 008–011:
   • Межскладские перемещения (напрямую из полей API 009 без эвристик)
   • Файлы / PDF (inline просмотр + скачивание), комментарии, проблемы склада
   • Поручения (действия), сравнение и объединение дублей клиентов
   • Управленческая аналитика (все 12 серверных отчётов + графики + CSV)
   ========================================================================== */
(function () {
  const Api = window.AlmalyApi;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const fmtMoney = v => window.AlmalyCashbook ? window.AlmalyCashbook.fmtMoney(v) : (Number(v || 0).toLocaleString("ru-RU") + " ₽");

  const MOVE_STATES = {
    planned:  { label:"Запланировано", tone:"blue" },
    sent:     { label:"Отправлено",    tone:"amber" },
    received: { label:"Принято",       tone:"green" }
  };

  const REPORT_KINDS = [
    { id:"managers",        label:"Менеджеры",        hint:"Продажи, новые/повторные клиенты и средний чек" },
    { id:"customers",       label:"Клиенты",          hint:"Выручка, заказы и средний чек по покупателям" },
    { id:"funnel",          label:"Воронка",          hint:"Когорта сделок, переходы и конверсия шагов" },
    { id:"refusals",        label:"Отказы",           hint:"Причины проигранных сделок" },
    { id:"active_clients",  label:"Активная база",    hint:"Активные клиенты и число взаимодействий за период" },
    { id:"inactive",        label:"Неактивные",       hint:"Без активности более 30 дней" },
    { id:"order_statuses",  label:"Статусы заказов",  hint:"Распределение заказов по текущему статусу" },
    { id:"orders",          label:"Сроки заказов",    hint:"Сроки доставки, опоздания и полнота получения" },
    { id:"warehouse_times", label:"Сроки складов",    hint:"Среднее время сборки и отгрузки по складам" },
    { id:"departments",     label:"Подразделения",    hint:"Исполнение поручений по отделам" },
    { id:"employees",       label:"Сотрудники",       hint:"Исполнение поручений по ответственным" },
    { id:"transfers",       label:"Перемещения",      hint:"Незавершённые между складами" }
  ];

  const REPORT_COL_META = {
    display_name:         { label:"Сотрудник" },
    name:                 { label:"Клиент" },
    manager_id:           { label:"Менеджер", staff:true },
    orders:               { label:"Заказов", num:true, sum:true },
    revenue:              { label:"Выручка, ₽", money:true, sum:true },
    avg_check_rub:        { label:"Средний чек, ₽", money:true },
    new_clients:          { label:"Новые клиенты", num:true, sum:true },
    repeat_clients:       { label:"Повторные", num:true, sum:true },
    unpriced:             { label:"Без цены", num:true, sum:true },
    stage:                { label:"Этап", stage:true },
    deals:                { label:"Сейчас на этапе", num:true, sum:true },
    reached:              { label:"Дошли до этапа", num:true },
    next_stage:           { label:"Следующий этап", stage:true },
    advanced:             { label:"Перешли дальше", num:true },
    step_conversion_pct:  { label:"Конверсия шага, %", pct:true },
    conversion_pct:       { label:"Общая в победу, %", pct:true },
    refusal_reason:       { label:"Причина отказа" },
    interactions:         { label:"Взаимодействий", num:true, sum:true },
    last_activity:        { label:"Последняя активность", dt:true },
    state:                { label:"Статус заказа", orderState:true },
    number:               { label:"№ заказа", prefix:"#" },
    created_at:           { label:"Создан", dt:true },
    scheduled_on:         { label:"План. дата" },
    last_receipt:         { label:"Получен", dt:true },
    late_trips:           { label:"Опозданий", num:true, sum:true },
    fulfilled:            { label:"Выполнен", bool:true },
    warehouse_name:       { label:"Склад" },
    shipped_jobs:         { label:"Отгружено заданий", num:true, sum:true },
    avg_assembly_minutes: { label:"Ср. сборка, мин", dec:true },
    avg_dispatch_minutes: { label:"Ср. до отгрузки, мин", dec:true },
    department:           { label:"Подразделение" },
    owners:               { label:"Ответственных", num:true },
    total:                { label:"Всего", num:true, sum:true },
    done:                 { label:"Выполнено", num:true, sum:true },
    cancelled:            { label:"Отменено", num:true, sum:true },
    overdue:              { label:"Просрочено", num:true, sum:true },
    late:                 { label:"С опозданием", num:true, sum:true },
    document_ref:         { label:"Документ" },
    origin_id:            { label:"Откуда", wh:true },
    destination_id:       { label:"Куда", wh:true },
    sent_at:              { label:"Отправлено", dt:true },
  };

  const HIDDEN_REPORT_COLS = new Set(["client_id", "owner_id", "id", "warehouse_code"]);

  const STAGE_LABELS = {
    lead: "Новый",
    contact: "Контакт",
    negotiation: "Переговоры",
    interested: "Заинтересован",
    confirmed: "Подтверждён",
    handoff: "Передан координатору",
    won: "Выиграна",
    lost: "Отказ",
  };

  const ORDER_STATE_LABELS = {
    draft: "Черновик",
    new: "Новый",
    open: "В работе",
    in_work: "В работе",
    picking: "На сборке",
    packed: "Собран",
    shipped: "Отгружен",
    in_delivery: "В доставке",
    delivered: "Доставлен",
    partial: "Частично доставлен",
    closed: "Завершён",
    cancelled: "Отменён",
  };

  const HISTORY_LABELS = {
    planned: "Запланировано",
    sent: "Отправлено",
    received: "Принято",
    comment: "Комментарий",
    created: "Создано",
    edited: "Изменено",
    accepted: "Принято в работу",
    picking: "В сборке",
    packed: "Собрано",
    shipped: "Отгружено",
    issue: "Проблема",
    delay: "Задержка",
    review: "На согласовании",
    done: "Выполнено",
    working: "В работе",
    cancelled: "Отменено",
  };

  function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function todayIso() { return isoDate(new Date()); }
  function monthStartIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  }

  function createDemoMoves() {
    const td = todayIso();
    return [
      {
        id:"mv-1", origin_id:"tver", destination_id:"balashikha",
        origin_code:"tver", destination_code:"balashikha",
        origin_name:"Тверь", destination_name:"Балашиха",
        origin_owner_name:"Склад Тверь", destination_owner_name:"Склад Балашиха",
        scheduled_on:td, document_ref:"ПМ-014", state:"sent",
        sent_at:td + "T08:15:00+03:00", received_at:null,
        items:[
          { sku:"VHF612503", name:"Бетон Грей 60×120", quantity:40, unit:"уп" },
          { sku:"VHFZ612810", name:"Бетон Крем 60×120", quantity:24, unit:"уп" }
        ],
        history:[
          { action:"planned", created_at:td + " 07:40", comment:"Пополнение шоу-рума и под заказ ЦБ-418" },
          { action:"sent", created_at:td + " 08:15", comment:"Отгружено машиной, пломба №441" }
        ],
        files:[]
      }
    ];
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function sha256Hex(file) {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
  }

  const Ops = {
    moves: [],
    movesHasMore: false,
    movesLoading: false,
    movesError: null,
    moveFilter: "all",
    moveQuery: "",
    selectedMoveId: null,
    moveDetailsCache: {},
    moveExtrasLoading: new Set(),
    jobFilesCache: {},
    taskMetaCache: {},
    _busyKeys: new Set(),

    reportKind: "managers",
    reportPreset: "month",
    reportStart: monthStartIso(),
    reportEnd: todayIso(),
    reportRows: null,
    reportLoading: false,
    reportError: null,

    hooks: null,
    init(hooks) { this.hooks = hooks; },

    resetEmpty() {
      this.moves = [];
      this.movesHasMore = false;
      this.movesLoading = false;
      this.movesError = null;
      this.moveFilter = "all";
      this.moveQuery = "";
      this.selectedMoveId = null;
      this.moveDetailsCache = {};
      this.moveExtrasLoading = new Set();
      this.jobFilesCache = {};
      this.taskMetaCache = {};
      this._busyKeys = new Set();
      this.reportKind = "managers";
      this.reportPreset = "month";
      this.reportStart = monthStartIso();
      this.reportEnd = todayIso();
      this.reportRows = null;
      this.reportLoading = false;
      this.reportError = null;
    },

    loadDemo() {
      this.resetEmpty();
      this.moves = createDemoMoves();
      this.selectedMoveId = this.moves[0]?.id || null;
    },

    whLabelById(id) {
      if (!id) return "—";
      const whs = this.hooks?.getWarehouses?.() || [];
      const found = whs.find(w => w.id === id);
      if (found) return found.name || found.code;
      return String(id).slice(0, 8);
    },

    whCodeById(id) {
      if (!id) return "";
      const whs = this.hooks?.getWarehouses?.() || [];
      return whs.find(w => w.id === id)?.code || "";
    },

    staffNameById(id) {
      if (!id) return "—";
      const me = this.hooks?.getMe?.();
      if (me && me.id === id) return me.display_name || "Вы";
      const list = this.hooks?.getStaff?.() || [];
      const u = list.find(x => x.id === id);
      return u ? u.display_name : String(id).slice(0, 8);
    },

    // Этап 009: названия обоих складов и ответственных приходят прямо с сервера — без эвристик!
    mapMove(m) {
      return {
        ...m,
        origin_code: m.origin_code || this.whCodeById(m.origin_id),
        destination_code: m.destination_code || this.whCodeById(m.destination_id),
        origin_name: m.origin_name || this.whLabelById(m.origin_id),
        destination_name: m.destination_name || this.whLabelById(m.destination_id),
        origin_owner_name: m.origin_owner_name || this.staffNameById(m.origin_owner),
        destination_owner_name: m.destination_owner_name || this.staffNameById(m.destination_owner),
      };
    },

    /* ==================== 1. СИНХРОНИЗАЦИЯ ПЕРЕМЕЩЕНИЙ (LIVE) ==================== */
    async syncMovesLive({ append = false } = {}) {
      if (!this.hooks?.isLive()) return;
      const epoch = Api.getSessionEpoch();
      const offset = append ? this.moves.length : 0;
      const limit = 50;
      this.movesLoading = true;
      this.movesError = null;
      try {
        const list = await Api.listTransfers({ limit, offset });
        if (epoch !== Api.getSessionEpoch()) return;
        if (Array.isArray(list)) {
          const mapped = list.map(m => this.mapMove(m));
          if (append) {
            const seen = new Set(this.moves.map(x => x.id));
            mapped.forEach(m => { if (!seen.has(m.id)) this.moves.push(m); });
          } else {
            this.moves = mapped;
          }
          this.movesHasMore = list.length === limit;
          if (this.selectedMoveId && !this.moves.some(x => x.id === this.selectedMoveId)) {
            this.selectedMoveId = this.moves[0]?.id || null;
          } else if (!this.selectedMoveId && this.moves.length) {
            this.selectedMoveId = this.moves[0].id;
          }
          if (this.selectedMoveId) this.loadMoveExtras(this.selectedMoveId);
        }
      } catch (e) {
        if (e.name === "AbortError") return;
        if (e.status === 401) { this.hooks?.onUnauthorized?.(); return; }
        if (e.status === 403) {
          this.moves = [];
          this.movesError = "Раздел перемещений недоступен для вашей роли";
        } else {
          this.movesError = Api.friendlyError(e);
        }
      } finally {
        this.movesLoading = false;
      }
    },

    async loadMoveExtras(id) {
      if (!this.hooks?.isLive() || !id || this.moveExtrasLoading.has(id)) return;
      const epoch = Api.getSessionEpoch();
      this.moveExtrasLoading.add(id);
      try {
        const [history, files] = await Promise.all([
          Api.listHistory("transfers", id).catch(() => []),
          Api.listFiles("transfers", id).catch(() => [])
        ]);
        if (epoch !== Api.getSessionEpoch()) return;
        this.moveDetailsCache[id] = { history: Array.isArray(history) ? history : [], files: Array.isArray(files) ? files : [] };
        this.renderMoves();
      } catch {
      } finally {
        this.moveExtrasLoading.delete(id);
      }
    },

    selectMove(id) {
      this.selectedMoveId = id;
      this.renderMoves();
      if (this.hooks?.isLive()) this.loadMoveExtras(id);
    },

    /* ==================== 2. ЭКРАН «ПЕРЕМЕЩЕНИЯ» ==================== */
    renderMoves() {
      const pane = document.getElementById("pane-moves");
      if (!pane) return;
      const isLive = Boolean(this.hooks?.isLive());
      const me = this.hooks?.getMe?.();
      const caps = this.hooks?.getCaps?.() || {};
      const roleInfo = this.hooks?.getRoleInfo?.() || {};

      let list = this.moves.slice();
      if (roleInfo.warehouseScope && !isLive) {
        list = list.filter(m => m.origin_code === roleInfo.warehouseScope || m.destination_code === roleInfo.warehouseScope);
      }
      if (this.moveFilter === "pending") list = list.filter(m => m.state !== "received");
      if (this.moveFilter === "received") list = list.filter(m => m.state === "received");
      if (this.moveQuery.trim()) {
        const q = this.moveQuery.toLowerCase();
        list = list.filter(m => (
          (m.document_ref || "") + " " + (m.origin_name || "") + " " + (m.destination_name || "") +
          " " + (m.origin_owner_name || "") + " " + (m.destination_owner_name || "") +
          " " + (m.items || []).map(i => `${i.sku} ${i.name || ""}`).join(" ")
        ).toLowerCase().includes(q));
      }

      const sel = list.find(m => m.id === this.selectedMoveId) || list[0] || null;
      if (sel && sel.id !== this.selectedMoveId) this.selectedMoveId = sel.id;
      if (sel && isLive && !this.moveDetailsCache[sel.id] && !this.moveExtrasLoading.has(sel.id)) {
        this.loadMoveExtras(sel.id);
      }

      const plannedCnt = this.moves.filter(m => m.state === "planned").length;
      const sentCnt = this.moves.filter(m => m.state === "sent").length;
      const recvCnt = this.moves.filter(m => m.state === "received").length;

      const extras = sel
        ? (isLive
            ? (this.moveDetailsCache[sel.id] || { history: [], files: [], loading: this.moveExtrasLoading.has(sel.id) })
            : { history: sel.history || [], files: sel.files || [] })
        : { history: [], files: [] };

      let canSend = false;
      let canReceive = false;
      if (sel) {
        if (isLive) {
          const myWhIds = new Set(me?.warehouses || []);
          const isWhRole = Boolean(caps.isWarehouse);
          canSend = sel.state === "planned" && isWhRole && myWhIds.has(sel.origin_id);
          canReceive = sel.state === "sent" && isWhRole && myWhIds.has(sel.destination_id);
        } else {
          canSend = sel.state === "planned" && Boolean(roleInfo.isWh && roleInfo.warehouseScope === sel.origin_code);
          canReceive = sel.state === "sent" && Boolean(roleInfo.isWh && roleInfo.warehouseScope === sel.destination_code);
        }
      }

      pane.innerHTML = `
        <div class="opstats">
          <div class="opstat"><span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/></svg></span><div><small>Запланировано</small><b>${plannedCnt}</b></div></div>
          <div class="opstat"><span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg></span><div><small>В пути</small><b>${sentCnt}</b></div></div>
          <div class="opstat"><span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg></span><div><small>Принято</small><b>${recvCnt}</b></div></div>
          <div class="opstat"><span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg></span><div><small>Всего</small><b>${this.moves.length}</b></div></div>
        </div>

        ${this.movesError ? `<div class="err-box" style="margin-bottom:12px">${esc(this.movesError)}</div>` : ""}

        <div class="bar">
          <div class="search">
            <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input id="moveSearch" type="search" placeholder="Документ, склад, ответственный или артикул" value="${esc(this.moveQuery)}">
          </div>
          <div class="seg">
            <button aria-selected="${this.moveFilter === 'all'}" onclick="AlmalyOps.moveFilter='all';AlmalyOps.renderMoves()">Все (${this.moves.length})</button>
            <button aria-selected="${this.moveFilter === 'pending'}" onclick="AlmalyOps.moveFilter='pending';AlmalyOps.renderMoves()">В работе (${plannedCnt + sentCnt})</button>
            <button aria-selected="${this.moveFilter === 'received'}" onclick="AlmalyOps.moveFilter='received';AlmalyOps.renderMoves()">Принято (${recvCnt})</button>
          </div>
        </div>

        <div class="crm-split">
          <div class="crm-left">
            ${list.map(m => {
              const st = MOVE_STATES[m.state] || MOVE_STATES.planned;
              const isSel = sel && sel.id === m.id;
              const totalQty = (m.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0);
              return `
              <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(m.id)}" onclick="AlmalyOps.selectMove('${esc(m.id)}')">
                <div class="ocard-top">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="pill cb">${esc(m.document_ref || 'Без №')}</span>
                    <span class="pill ${st.tone}">${st.label}</span>
                  </div>
                  <span class="mono" style="font-size:12.5px;color:var(--mut)">${esc(m.scheduled_on || '—')}</span>
                </div>
                <div class="ocard-main">
                  <b>${esc(m.origin_name)} → ${esc(m.destination_name)}</b>
                  <span>${(m.items || []).map(i => `${i.name || i.sku} (${i.quantity} ${i.unit || 'уп'})`).join(" · ") || "Без позиций"}</span>
                </div>
                <div class="ocard-foot">
                  <span>Отпр.: ${esc(m.origin_owner_name || '—')} · Получ.: ${esc(m.destination_owner_name || '—')}</span>
                  <b>${totalQty} уп.</b>
                </div>
              </article>`;
            }).join("") || `<div class="empty-state"><b>Перемещений нет</b><p>${caps.canCreateMove ? 'Нажмите «+ Перемещение», чтобы запланировать переброску между складами.' : 'Назначенных перемещений по вашему складу пока нет.'}</p></div>`}
            ${isLive && this.movesHasMore ? `<div class="pager-row"><button class="btn ghost sm" onclick="AlmalyOps.syncMovesLive({append:true}).then(()=>AlmalyOps.renderMoves())">Загрузить ещё</button></div>` : ""}
          </div>

          <div class="crm-right always">
            ${sel ? `
            <div class="detail-card">
              <div class="detail-head">
                <span class="opicon ${(MOVE_STATES[sel.state] || MOVE_STATES.planned).tone === 'green' ? 'teal' : (MOVE_STATES[sel.state] || MOVE_STATES.planned).tone}">
                  <svg class="ic" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                </span>
                <div class="grow">
                  <h2>${esc(sel.document_ref || 'Перемещение')}</h2>
                  <small>${esc(sel.origin_name)} → ${esc(sel.destination_name)}</small>
                </div>
                <span class="pill ${(MOVE_STATES[sel.state] || MOVE_STATES.planned).tone}">${(MOVE_STATES[sel.state] || MOVE_STATES.planned).label}</span>
              </div>

              <div class="optrack" style="grid-template-columns:repeat(3,1fr)">
                <span class="passed">Запланировано</span>
                <span class="${sel.state === 'sent' || sel.state === 'received' ? 'passed' : ''}">Отправлено</span>
                <span class="${sel.state === 'received' ? 'passed' : ''}">Принято</span>
              </div>

              ${(canSend || canReceive) ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                ${canSend ? `<button class="btn pri wide wh-big-btn" data-act="move-send" onclick="AlmalyOps.confirmMoveSend('${esc(sel.id)}')">Подтвердить отправку</button>` : ''}
                ${canReceive ? `<button class="btn ok wide wh-big-btn" data-act="move-receive" onclick="AlmalyOps.confirmMoveReceive('${esc(sel.id)}')">Подтвердить приёмку</button>` : ''}
              </div>` : (sel.state !== "received" ? `
              <div class="opnote">
                ${sel.state === "planned"
                  ? `Ожидает подтверждения отправки от склада «${esc(sel.origin_name)}»`
                  : `В пути — ожидает подтверждения приёмки от склада «${esc(sel.destination_name)}»`}
              </div>` : '')}

              <div class="detail-box">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Состав перемещения (${(sel.items || []).length})</span>
                ${(sel.items || []).map(i => `
                  <div class="detail-kv" style="padding:5px 0">
                    <span><b>${esc(i.name || i.sku)}</b> <small class="mono" style="color:var(--mut)">${esc(i.sku)}</small></span>
                    <b>${Number(i.quantity)} ${esc(i.unit || 'уп')}</b>
                  </div>
                `).join("")}
              </div>

              <div>
                <div class="detail-kv"><span>Плановая дата</span><b class="mono">${esc(sel.scheduled_on || '—')}</b></div>
                <div class="detail-kv"><span>Склад отправления</span><b>${esc(sel.origin_name)} (${esc(sel.origin_owner_name || '—')})</b></div>
                <div class="detail-kv"><span>Склад назначения</span><b>${esc(sel.destination_name)} (${esc(sel.destination_owner_name || '—')})</b></div>
                <div class="detail-kv"><span>Факт отправки</span><b class="mono">${sel.sent_at ? esc(String(sel.sent_at).slice(0, 16).replace("T", " ")) : "—"}</b></div>
                <div class="detail-kv"><span>Факт приёмки</span><b class="mono">${sel.received_at ? esc(String(sel.received_at).slice(0, 16).replace("T", " ")) : "—"}</b></div>
              </div>

              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn ghost sm" onclick="AlmalyOps.promptComment('transfers','${esc(sel.id)}')">+ Комментарий</button>
                <button class="btn ghost sm" onclick="AlmalyOps.pickAndUploadFile('transfers','${esc(sel.id)}')">+ Фото / PDF</button>
              </div>

              ${extras.loading ? `<div class="skel"></div>` : ""}

              ${extras.files?.length ? `
              <div style="display:grid;gap:6px">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Файлы (${extras.files.length})</span>
                ${extras.files.map(f => `
                  <div class="line-box" style="margin:0">
                    <span class="trunc">${esc(f.mime || 'Файл')} · <small style="color:var(--mut)">${String(f.created_at || '').slice(0, 16).replace('T', ' ')}</small></span>
                    <div style="display:flex;gap:6px">
                      <button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(f.id)}', true)">Открыть</button>
                      <button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(f.id)}', false)">Скачать</button>
                    </div>
                  </div>
                `).join("")}
              </div>` : ''}

              ${extras.history?.length ? `
              <div style="display:grid;gap:6px">
                <span style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Журнал действий</span>
                ${extras.history.map(h => `
                  <div class="opnote" style="flex-direction:column;gap:2px;padding:9px 11px">
                    <div style="display:flex;justify-content:space-between;width:100%;font-size:12px">
                      <b>${esc(HISTORY_LABELS[h.action] || h.action)}</b>
                      <span style="color:var(--mut)">${String(h.created_at || '').slice(0, 16).replace('T', ' ')}</span>
                    </div>
                    ${h.comment ? `<span>${esc(h.comment)}</span>` : ''}
                  </div>
                `).join("")}
              </div>` : ''}
            </div>` : ''}
          </div>
        </div>
      `;
      const mi = document.getElementById("moveSearch");
      if (mi) mi.oninput = e => {
        this.moveQuery = e.target.value;
        this.renderMoves();
        const el = document.getElementById("moveSearch");
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      };
    },

    async confirmMoveSend(id) {
      const lockKey = "mv-send-" + id;
      if (this._busyKeys.has(lockKey)) return;
      this._busyKeys.add(lockKey);
      try {
        if (this.hooks?.isLive()) {
          await Api.sendTransfer(id);
          await this.syncMovesLive();
          delete this.moveDetailsCache[id];
          await this.loadMoveExtras(id);
          this.hooks?.toast?.("Отправка перемещения подтверждена");
          this.renderMoves();
          return;
        }
        const m = this.moves.find(x => x.id === id);
        if (m) { m.state = "sent"; m.sent_at = new Date().toISOString(); this.renderMoves(); }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busyKeys.delete(lockKey);
      }
    },

    async confirmMoveReceive(id) {
      const lockKey = "mv-recv-" + id;
      if (this._busyKeys.has(lockKey)) return;
      this._busyKeys.add(lockKey);
      try {
        if (this.hooks?.isLive()) {
          await Api.receiveTransfer(id);
          await this.syncMovesLive();
          delete this.moveDetailsCache[id];
          await this.loadMoveExtras(id);
          this.hooks?.toast?.("Приёмка перемещения подтверждена");
          this.renderMoves();
          return;
        }
        const m = this.moves.find(x => x.id === id);
        if (m) { m.state = "received"; m.received_at = new Date().toISOString(); this.renderMoves(); }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busyKeys.delete(lockKey);
      }
    },

    _moveDraftItems: [],
    addMoveItemRow() {
      this._moveDraftItems.push({ sku: "", name: "", quantity: 10, unit: "уп" });
      this._renderMoveItemRows();
    },
    removeMoveItemRow(idx) {
      if (this._moveDraftItems.length <= 1) return;
      this._moveDraftItems.splice(idx, 1);
      this._renderMoveItemRows();
    },
    _readMoveItemRows() {
      const wrap = document.getElementById("mvItemsWrap");
      if (!wrap) return this._moveDraftItems;
      this._moveDraftItems = [...wrap.querySelectorAll(".item-row-edit")].map(r => ({
        sku: r.querySelector("[data-f='sku']")?.value.trim() || "",
        name: r.querySelector("[data-f='name']")?.value.trim() || "",
        quantity: Number(r.querySelector("[data-f='qty']")?.value || 0),
        unit: r.querySelector("[data-f='unit']")?.value.trim() || "уп"
      }));
      return this._moveDraftItems;
    },
    _renderMoveItemRows() {
      const wrap = document.getElementById("mvItemsWrap");
      if (!wrap) return;
      wrap.innerHTML = this._moveDraftItems.map((it, idx) => `
        <div class="item-row-edit compact">
          <input data-f="sku" placeholder="Артикул" value="${esc(it.sku)}">
          <input data-f="name" placeholder="Наименование плитки" value="${esc(it.name)}">
          <input data-f="qty" type="number" min="0.001" step="any" placeholder="Кол-во" value="${esc(it.quantity)}">
          <input data-f="unit" placeholder="Ед." value="${esc(it.unit)}">
          <button type="button" class="xbtn" style="width:30px;height:30px" onclick="AlmalyOps._readMoveItemRows();AlmalyOps.removeMoveItemRow(${idx})" ${this._moveDraftItems.length <= 1 ? "disabled" : ""}>✕</button>
        </div>
      `).join("");
    },

    async openNewMoveModal() {
      let tverStaff = [], balStaff = [];
      if (this.hooks?.isLive()) {
        [tverStaff, balStaff] = await Promise.all([
          Api.listWarehouseStaff("tver").catch(() => []),
          Api.listWarehouseStaff("balashikha").catch(() => [])
        ]);
      }
      const whs = this.hooks?.getWarehouses?.() || [
        { id:"tver", code:"tver", name:"Тверь" },
        { id:"balashikha", code:"balashikha", name:"Балашиха" }
      ];
      this._moveDraftItems = [{ sku: "", name: "", quantity: 10, unit: "уп" }];
      const staffOpts = (arr, fallback) => arr.length
        ? arr.map(u => `<option value="${esc(u.id)}">${esc(u.display_name)}</option>`).join("")
        : `<option value="">${fallback}</option>`;

      const card = document.getElementById("modalBody");
      card.classList.add("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Новое перемещение</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <div class="f2">
          <label class="field">Откуда<select id="mvOrig">${whs.map(w => `<option value="${esc(w.id)}" ${w.code === 'tver' ? 'selected' : ''}>${esc(w.name || w.code)}</option>`).join("")}</select></label>
          <label class="field">Куда<select id="mvDest">${whs.map(w => `<option value="${esc(w.id)}" ${w.code === 'balashikha' ? 'selected' : ''}>${esc(w.name || w.code)}</option>`).join("")}</select></label>
        </div>
        ${this.hooks?.isLive() ? `
        <div class="f2">
          <label class="field">Отв. Тверь<select id="mvOwnTver">${staffOpts(tverStaff, "Нет сотрудника")}</select></label>
          <label class="field">Отв. Балашиха<select id="mvOwnBal">${staffOpts(balStaff, "Нет сотрудника")}</select></label>
        </div>` : ''}
        <div class="f2">
          <label class="field">Документ 1С<input id="mvDoc" placeholder="ПМ-016"></label>
          <label class="field">Плановая дата<input id="mvDate" type="date" value="${todayIso()}"></label>
        </div>
        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span>Товарные позиции</span>
            <button type="button" class="btn text" onclick="AlmalyOps._readMoveItemRows();AlmalyOps.addMoveItemRow()">+ Добавить позицию</button>
          </div>
          <div id="mvItemsWrap" class="item-builder"></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" id="mvSaveBtn" class="btn pri" onclick="AlmalyOps.saveNewMove()">Создать перемещение</button>
        </div>
      `;
      this._renderMoveItemRows();
      document.getElementById("modal").classList.add("show");
    },

    async saveNewMove() {
      if (this._busyKeys.has("mv-create")) return;
      const origin_id = document.getElementById("mvOrig").value;
      const destination_id = document.getElementById("mvDest").value;
      const document_ref = document.getElementById("mvDoc").value.trim() || undefined;
      const scheduled_on = document.getElementById("mvDate").value || todayIso();
      if (origin_id === destination_id) {
        this.hooks?.toast?.("Склад отправки и склад приёмки должны различаться"); return;
      }
      const rawItems = this._readMoveItemRows();
      const items = rawItems
        .filter(i => (i.sku || i.name) && i.quantity > 0)
        .map(i => ({ sku: i.sku || i.name.slice(0, 24), name: i.name || i.sku, quantity: Number(i.quantity).toFixed(3), unit: i.unit || "уп" }));
      if (!items.length) {
        this.hooks?.toast?.("Добавьте хотя бы одну позицию с количеством больше 0"); return;
      }

      this._busyKeys.add("mv-create");
      const btn = document.getElementById("mvSaveBtn");
      if (btn) btn.disabled = true;
      try {
        if (this.hooks?.isLive()) {
          const origCode = this.whCodeById(origin_id);
          const tverId = document.getElementById("mvOwnTver")?.value;
          const balId = document.getElementById("mvOwnBal")?.value;
          const origin_owner = origCode === "tver" ? tverId : balId;
          const destination_owner = origCode === "tver" ? balId : tverId;
          if (!origin_owner || !destination_owner) {
            this.hooks?.toast?.("Назначьте ответственных сотрудников на обоих складах"); return;
          }
          const created = await Api.createTransfer({
            origin_id, destination_id, origin_owner, destination_owner,
            scheduled_on, document_ref, items
          });
          await this.syncMovesLive();
          if (created?.id) {
            this.selectedMoveId = created.id;
            await this.loadMoveExtras(created.id);
          }
          window.closeModal?.();
          this.renderMoves();
          this.hooks?.toast?.("Перемещение создано и уведомление отправлено");
          return;
        }
        const id = "mv-" + Date.now();
        this.moves.unshift({
          id, origin_id, destination_id,
          origin_code: origin_id, destination_code: destination_id,
          origin_name: origin_id === "tver" ? "Тверь" : "Балашиха",
          destination_name: destination_id === "tver" ? "Тверь" : "Балашиха",
          origin_owner_name: "Склад", destination_owner_name: "Склад",
          scheduled_on, document_ref: document_ref || "ПМ-001", state: "planned",
          items: items.map(i => ({ ...i, quantity: Number(i.quantity) })),
          history: [{ action: "planned", created_at: todayIso(), comment: "Создано в демо" }],
          files: []
        });
        this.selectedMoveId = id;
        window.closeModal?.();
        this.renderMoves();
        this.hooks?.toast?.("Перемещение добавлено");
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busyKeys.delete("mv-create");
        if (btn) btn.disabled = false;
      }
    },

    /* ==================== 3. КОММЕНТАРИИ, ПРОБЛЕМЫ И ФАЙЛЫ ==================== */
    async promptComment(resource, id, onDone) {
      const comment = prompt("Введите комментарий:");
      if (!comment || !comment.trim()) return;
      if (this.hooks?.isLive()) {
        try {
          await Api.addComment(resource, id, comment.trim());
          this.hooks?.toast?.("Комментарий сохранён");
          if (resource === "transfers") { delete this.moveDetailsCache[id]; await this.loadMoveExtras(id); }
          if (resource === "tasks") { delete this.taskMetaCache[id]; }
          if (typeof onDone === "function") await onDone();
          return;
        } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      if (typeof onDone === "function") await onDone();
      this.hooks?.toast?.("Комментарий добавлен");
    },

    pickAndUploadFile(resource, id, { accept = "application/pdf,image/jpeg,image/png", onDone = null } = {}) {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = accept;
      inp.onchange = async () => {
        const file = inp.files?.[0];
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) {
          this.hooks?.toast?.("Файл больше 8 МБ — уменьшите размер"); return;
        }
        if (!this.hooks?.isLive()) {
          if (typeof onDone === "function") await onDone();
          this.hooks?.toast?.(`Файл «${file.name}» прикреплён (демо)`);
          return;
        }
        try {
          await Api.uploadFile(resource, id, file);
          this.hooks?.toast?.(`Файл «${file.name}» загружен`);
          if (resource === "transfers") { delete this.moveDetailsCache[id]; await this.loadMoveExtras(id); }
          if (typeof onDone === "function") await onDone();
        } catch (e) {
          this.hooks?.toast?.(Api.friendlyError(e));
        }
      };
      inp.click();
    },

    async uploadOrderPackingPdf(orderId, { number_1c, packs_text, weight_kg, file } = {}) {
      const runWithFile = async f => {
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) { this.hooks?.toast?.("PDF больше 8 МБ"); return; }
        if (!this.hooks?.isLive()) return;
        try {
          const hash = await sha256Hex(f);
          const num1c = number_1c !== undefined ? number_1c : (prompt("Номер накладной 1С (ЦБ / УУЦБ):", "") || "");
          const payload = {
            document_key: `packing-${orderId}`,
            kind: "packing",
            storage_key: `db://${hash.slice(0, 16)}`,
            sha256: hash
          };
          if (num1c.trim()) payload.number_1c = num1c.trim();
          if (packs_text) payload.packs_text = packs_text;
          if (weight_kg) payload.weight_kg = Number(weight_kg).toFixed(3);
          const doc = await Api.addDocument(orderId, payload);
          await Api.uploadFile("documents", doc.id, f);
          await window.syncFromLiveApi?.({ silent: true });
          this.hooks?.toast?.(`Накладная 1С v${doc.version} загружена`);
          return doc;
        } catch (e) {
          this.hooks?.toast?.(Api.friendlyError(e));
          throw e;
        }
      };
      if (file) return runWithFile(file);
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = "application/pdf";
      inp.onchange = () => runWithFile(inp.files?.[0]);
      inp.click();
    },

    async openFile(fileId, inline = false) {
      if (!this.hooks?.isLive()) {
        this.hooks?.toast?.("Просмотр реальных файлов доступен в Live-режиме"); return;
      }
      try {
        const { blob, filename } = await Api.downloadFileBlob(fileId);
        if (inline) {
          const url = URL.createObjectURL(blob);
          const win = window.open(url, "_blank", "noopener");
          if (!win) triggerBlobDownload(blob, filename);
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        } else {
          triggerBlobDownload(blob, filename);
        }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      }
    },

    /* ==================== 4. ПОРУЧЕНИЯ (008–009) ==================== */
    async reportTaskDelay(taskId) {
      const comment = prompt("Укажите причину задержки по поручению:");
      if (!comment || !comment.trim()) return;
      if (this.hooks?.isLive()) {
        try {
          await Api.reportTaskDelay(taskId, comment.trim());
          await window.syncFromLiveApi?.({ silent: true });
          this.hooks?.toast?.("Задержка зафиксирована");
          return;
        } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      const t = this.hooks?.getTasks?.().find(x => x.id === taskId);
      if (t) { t.delayReason = comment.trim(); this.hooks?.renderTasks?.(); }
      this.hooks?.toast?.("Задержка зафиксирована");
    },

    async setTaskState(taskId, nextState) {
      const lockKey = "task-st-" + taskId + "-" + nextState;
      if (this._busyKeys.has(lockKey)) return;
      this._busyKeys.add(lockKey);
      try {
        if (this.hooks?.isLive()) {
          await Api.updateTaskState(taskId, nextState);
          await window.syncFromLiveApi?.({ silent: true });
          this.hooks?.toast?.({
            accepted: "Поручение принято",
            working: "Поручение в работе",
            review: "Отправлено на согласование",
            done: "Поручение выполнено",
            cancelled: "Поручение отменено"
          }[nextState] || "Статус обновлён");
          return;
        }
        const t = this.hooks?.getTasks?.().find(x => x.id === taskId);
        if (t) { t.state = nextState; t.done = nextState === "done"; this.hooks?.renderAll?.(); }
      } catch (e) {
        this.hooks?.toast?.(Api.friendlyError(e));
      } finally {
        this._busyKeys.delete(lockKey);
      }
    },

    /* ==================== 5. СРАВНЕНИЕ И ОБЪЕДИНЕНИЕ ДУБЛЕЙ КЛИЕНТОВ ==================== */
    async checkLiveDuplicates(phone, inn) {
      if (!this.hooks?.isLive() || (!phone && !inn)) return [];
      try {
        return await Api.findDuplicateClients({ phone: phone || undefined, inn: inn || undefined });
      } catch { return []; }
    },

    openMergeModal(targetId) {
      const clients = this.hooks?.getClients?.() || [];
      const target = clients.find(c => c.id === targetId);
      if (!target) return;
      const others = clients.filter(c => c.id !== targetId);
      if (!others.length) { this.hooks?.toast?.("Нет других карточек для объединения"); return; }

      const card = document.getElementById("modalBody");
      card.classList.add("wide-m");
      card.innerHTML = `
        <div class="sh-head" style="margin:0"><h2>Объединение дублей клиента</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
        <label class="field">Выберите карточку-дубль (будет объединена в основную и архивирована)
          <select id="mergeSrc" onchange="AlmalyOps.renderMergeDiff('${esc(targetId)}', this.value)">
            ${others.map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.phone || '—')} · ИНН ${esc(c.inn || '—')}</option>`).join("")}
          </select>
        </label>
        <div id="mergeDiffBox"></div>
        <label class="chk-pill" style="width:fit-content">
          <input type="checkbox" id="mergeConfirmChk" onchange="document.getElementById('mergeGoBtn').disabled=!this.checked">
          Подтверждаю перенос сделок, заказов, контактов и истории в основную карточку
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
          <button type="button" id="mergeGoBtn" class="btn pri" disabled onclick="AlmalyOps.confirmMerge('${esc(targetId)}')">Объединить карточки</button>
        </div>
      `;
      this.renderMergeDiff(targetId, others[0].id);
      document.getElementById("modal").classList.add("show");
    },

    renderMergeDiff(targetId, sourceId) {
      const box = document.getElementById("mergeDiffBox");
      if (!box) return;
      const clients = this.hooks?.getClients?.() || [];
      const a = clients.find(c => c.id === targetId);
      const b = clients.find(c => c.id === sourceId);
      if (!a || !b) return;
      const conflictInn = a.inn && b.inn && a.inn !== b.inn;
      const conflictKind = a.kind && b.kind && a.kind !== b.kind;
      const rows = [
        ["Название", a.name, b.name],
        ["Тип", a.kind, b.kind],
        ["Телефон", a.phone || "—", b.phone || "—"],
        ["Email", a.email || "—", b.email || "—"],
        ["ИНН", a.inn || "—", b.inn || "—"],
        ["Город", a.city || "—", b.city || "—"],
        ["Сделок", String(a.deals || 0), String(b.deals || 0)],
      ];
      box.innerHTML = `
        ${(conflictInn || conflictKind) ? `<div class="err-box" style="margin-bottom:8px">Внимание: различаются ${[conflictKind && 'тип клиента', conflictInn && 'ИНН'].filter(Boolean).join(' и ')} — сервер отклонит объединение с ошибкой 409.</div>` : ""}
        <div class="tbl-wrap">
          <table class="tbl">
            <thead><tr><th>Поле</th><th>Основная (остаётся)</th><th>Дубль (в архив)</th></tr></thead>
            <tbody>${rows.map(([k, v1, v2]) => `<tr><td><b>${k}</b></td><td>${esc(v1)}</td><td>${esc(v2)}</td></tr>`).join("")}</tbody>
          </table>
        </div>
      `;
    },

    async confirmMerge(targetId) {
      const sourceId = document.getElementById("mergeSrc")?.value;
      if (!sourceId) return;
      if (this.hooks?.isLive()) {
        try {
          await Api.mergeClients(targetId, sourceId);
          await window.syncFromLiveApi?.({ silent: true });
          window.closeModal?.();
          this.hooks?.toast?.("Карточки объединены, дубль архивирован");
          return;
        } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); return; }
      }
      window.closeModal?.();
      this.hooks?.toast?.("Карточки объединены (демо)");
    },

    /* ==================== 6. УПРАВЛЕНЧЕСКАЯ АНАЛИТИКА (12 ОТЧЁТОВ + ГРАФИК + CSV) ==================== */
    setReportPreset(preset) {
      this.reportPreset = preset;
      const now = new Date();
      const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
      if (preset === "today") {
        this.reportStart = isoDate(now);
        this.reportEnd = isoDate(now);
      } else if (preset === "yesterday") {
        const yest = new Date(y, m, d - 1);
        this.reportStart = isoDate(yest);
        this.reportEnd = isoDate(yest);
      } else if (preset === "week") {
        const weekAgo = new Date(y, m, d - 6);
        this.reportStart = isoDate(weekAgo);
        this.reportEnd = isoDate(now);
      } else if (preset === "month") {
        this.reportStart = isoDate(new Date(y, m, 1));
        this.reportEnd = isoDate(now);
      } else if (preset === "quarter") {
        const qm = Math.floor(m / 3) * 3;
        this.reportStart = isoDate(new Date(y, qm, 1));
        this.reportEnd = isoDate(now);
      } else if (preset === "year") {
        this.reportStart = isoDate(new Date(y, 0, 1));
        this.reportEnd = isoDate(now);
      }
      this.loadReport(this.reportKind);
    },

    async loadReport(kind = this.reportKind) {
      this.reportKind = kind;
      this.reportError = null;
      if (!this.hooks?.isLive()) {
        this.reportRows = this.buildDemoReport(kind);
        this.renderAnalytics();
        return;
      }
      const epoch = Api.getSessionEpoch();
      this.reportLoading = true;
      this.reportRows = null;
      this.renderAnalytics();
      try {
        const data = await Api.getAnalyticsReport(kind, { start: this.reportStart, end: this.reportEnd });
        if (epoch !== Api.getSessionEpoch()) return;
        this.reportRows = Array.isArray(data) ? data : [];
      } catch (e) {
        if (e.name === "AbortError") return;
        if (e.status === 401) { this.hooks?.onUnauthorized?.(); return; }
        this.reportError = Api.friendlyError(e);
        this.reportRows = [];
      } finally {
        if (epoch === Api.getSessionEpoch()) {
          this.reportLoading = false;
          this.renderAnalytics();
        }
      }
    },

    async exportReportCsv() {
      if (!this.hooks?.isLive()) {
        const rows = this.buildDemoReport(this.reportKind);
        if (!rows.length) { this.hooks?.toast?.("Нет строк для выгрузки"); return; }
        const cols = Object.keys(rows[0]);
        const csv = "\uFEFF" + [cols.join(";"), ...rows.map(r => cols.map(c => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(";"))].join("\r\n");
        triggerBlobDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `report-${this.reportKind}.csv`);
        this.hooks?.toast?.("CSV сохранён");
        return;
      }
      try {
        const { blob, filename } = await Api.downloadAnalyticsCsv(this.reportKind, { start: this.reportStart, end: this.reportEnd });
        triggerBlobDownload(blob, filename);
        this.hooks?.toast?.("CSV выгружен с сервера");
      } catch (e) { this.hooks?.toast?.(Api.friendlyError(e)); }
    },

    buildDemoReport(kind) {
      if (kind === "managers") return [
        { display_name:"Артём", orders:12, revenue:1420500, avg_check_rub:118375, new_clients:4, repeat_clients:3, unpriced:0 }
      ];
      if (kind === "funnel") return [
        { stage:"contact", deals:4, reached:12, next_stage:"negotiation", advanced:9, step_conversion_pct:75, conversion_pct:33.3 },
        { stage:"negotiation", deals:3, reached:9, next_stage:"confirmed", advanced:6, step_conversion_pct:66.7, conversion_pct:33.3 },
        { stage:"confirmed", deals:5, reached:6, next_stage:"won", advanced:4, step_conversion_pct:66.7, conversion_pct:33.3 }
      ];
      return [];
    },

    formatReportCell(col, val) {
      const meta = REPORT_COL_META[col] || {};
      // Никогда не подставляем 0 там, где сервер вернул null!
      if (val === null || val === undefined || val === "") return "—";
      if (meta.money) return fmtMoney(val);
      if (meta.pct) return `${Number(val).toFixed(1)}%`;
      if (meta.dec) return Number(val).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
      if (meta.bool) return val ? "Да" : "Нет";
      if (meta.stage) return STAGE_LABELS[val] || val;
      if (meta.orderState) return ORDER_STATE_LABELS[val] || val;
      if (meta.staff) return this.staffNameById(val);
      if (meta.wh) return /^[0-9a-f-]{30,}$/i.test(String(val)) ? this.whLabelById(val) : String(val);
      if (meta.dt) return String(val).slice(0, 16).replace("T", " ");
      if (meta.prefix) return meta.prefix + val;
      return String(val);
    },

    buildChartHtml(kind, rows) {
      if (!rows.length) return "";
      let items = [];
      if (kind === "managers" || kind === "customers") {
        items = rows.filter(r => r.revenue != null).map(r => ({
          label: r.display_name || r.name || "Без имени",
          val: Number(r.revenue),
          txt: `${fmtMoney(r.revenue)} · ${r.orders} зак.${r.avg_check_rub != null ? ` · чек ${fmtMoney(r.avg_check_rub)}` : ""}`
        }));
      } else if (kind === "funnel") {
        items = rows.map(r => ({
          label: STAGE_LABELS[r.stage] || r.stage,
          val: Number(r.reached ?? r.deals ?? 0),
          txt: `дошли: ${r.reached ?? "—"} · сейчас: ${r.deals}${r.step_conversion_pct != null ? ` · шаг ${Number(r.step_conversion_pct).toFixed(1)}%` : ""}`
        }));
      } else if (kind === "order_statuses") {
        items = rows.map(r => ({
          label: ORDER_STATE_LABELS[r.state] || r.state,
          val: Number(r.orders || 0),
          txt: `${r.orders} заказов`
        }));
      } else if (kind === "warehouse_times") {
        items = rows.map(r => ({
          label: r.warehouse_name || r.warehouse_code,
          val: Number(r.shipped_jobs || 0),
          txt: `отгружено: ${r.shipped_jobs} · сборка: ${r.avg_assembly_minutes != null ? `${Number(r.avg_assembly_minutes).toFixed(1)} мин` : "—"} · до отгр.: ${r.avg_dispatch_minutes != null ? `${Number(r.avg_dispatch_minutes).toFixed(1)} мин` : "—"}`
        }));
      } else if (kind === "employees" || kind === "departments") {
        items = rows.map(r => ({
          label: r.display_name || r.department || "Без отдела",
          val: Number(r.total || 0),
          txt: `всего ${r.total} · выполнено ${r.done} · просрочено ${r.overdue}`
        }));
      }
      if (!items.length) return "";
      const maxVal = Math.max(...items.map(x => x.val), 1);
      return `
        <div class="an-bars">
          ${items.slice(0, 10).map(it => {
            const pct = Math.max(4, Math.round((it.val / maxVal) * 100));
            return `
            <div class="an-bar-row">
              <div class="an-bar-top"><b>${esc(it.label)}</b><span>${esc(it.txt)}</span></div>
              <div class="an-bar-track"><i style="width:${pct}%"></i></div>
            </div>`;
          }).join("")}
        </div>
      `;
    },

    onReportRowClick(kind, row) {
      if ((kind === "customers" || kind === "active_clients" || kind === "inactive") && (row.client_id || row.id)) {
        window.openClientFromAnalytics?.(row.client_id || row.id);
      } else if (kind === "orders" && row.id) {
        window.openOrder?.(row.id);
      } else if (kind === "transfers" && row.id) {
        this.selectMove(row.id);
        window.switchTab?.("moves");
      }
    },

    renderAnalytics() {
      const pane = document.getElementById("pane-analytics");
      if (!pane) return;
      const isLive = Boolean(this.hooks?.isLive());
      if (!isLive && this.reportRows === null) {
        this.reportRows = this.buildDemoReport(this.reportKind);
      }
      const rows = Array.isArray(this.reportRows) ? this.reportRows : [];
      const allCols = rows.length ? Object.keys(rows[0]) : [];
      // Показываем manager_id только в active_clients (в managers есть display_name)
      const cols = allCols.filter(c => !HIDDEN_REPORT_COLS.has(c) && !(c === "manager_id" && this.reportKind === "managers"));
      const meta = REPORT_KINDS.find(r => r.id === this.reportKind) || REPORT_KINDS[0];

      // Сводная KPI-панель для ключевых отчётов
      let kpiHtml = "";
      if (rows.length && (this.reportKind === "managers" || this.reportKind === "customers")) {
        const revVals = rows.map(r => r.revenue).filter(v => v != null).map(Number);
        const totRev = revVals.length ? revVals.reduce((a, b) => a + b, 0) : null;
        const totOrd = rows.reduce((a, r) => a + Number(r.orders || 0), 0);
        const totNew = rows.reduce((a, r) => a + Number(r.new_clients || 0), 0);
        const totRep = rows.reduce((a, r) => a + Number(r.repeat_clients || 0), 0);
        const avgChk = totRev != null && totOrd > 0 ? totRev / totOrd : null;
        kpiHtml = `
          <div class="opstats" style="margin-bottom:12px">
            <div class="opstat"><span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/></svg></span><div><small>Выручка (получено)</small><b>${totRev != null ? fmtMoney(totRev) : "—"}</b><em>${totOrd} заказов</em></div></div>
            <div class="opstat"><span class="opicon"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg></span><div><small>Средний чек</small><b>${avgChk != null ? fmtMoney(avgChk) : "—"}</b></div></div>
            <div class="opstat"><span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/></svg></span><div><small>Новые клиенты</small><b>${totNew}</b></div></div>
            <div class="opstat"><span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/></svg></span><div><small>Повторные клиенты</small><b>${totRep}</b></div></div>
          </div>`;
      } else if (rows.length && this.reportKind === "active_clients") {
        const totInt = rows.reduce((a, r) => a + Number(r.interactions || 0), 0);
        kpiHtml = `
          <div class="opstats" style="margin-bottom:12px">
            <div class="opstat"><span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/></svg></span><div><small>Активная база</small><b>${rows.length}</b><em>клиентов с активностью</em></div></div>
            <div class="opstat"><span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span><div><small>Взаимодействий</small><b>${totInt}</b></div></div>
          </div>`;
      }

      const hasTotals = rows.length > 0 && cols.some(c => REPORT_COL_META[c]?.sum);
      const totalsRow = hasTotals ? `
        <tfoot><tr>
          ${cols.map((c, idx) => {
            const m = REPORT_COL_META[c] || {};
            if (idx === 0) return `<td>Итого (${rows.length})</td>`;
            if (!m.sum) return `<td></td>`;
            const vals = rows.map(r => r[c]).filter(v => v !== null && v !== undefined);
            if (!vals.length) return `<td class="r">—</td>`;
            const sum = vals.reduce((acc, v) => acc + Number(v), 0);
            return `<td class="r">${m.money ? fmtMoney(sum) : sum.toLocaleString("ru-RU")}</td>`;
          }).join("")}
        </tr></tfoot>` : "";

      const clickableKind = ["customers", "active_clients", "inactive", "orders", "transfers"].includes(this.reportKind);
      const chartHtml = this.buildChartHtml(this.reportKind, rows);

      pane.innerHTML = `
        <div class="bar">
          <div class="chips">
            ${REPORT_KINDS.map(k => `<button class="chip" aria-pressed="${this.reportKind === k.id}" onclick="AlmalyOps.loadReport('${k.id}')">${esc(k.label)}</button>`).join("")}
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            ${[
              ["today","Сегодня"],["yesterday","Вчера"],["week","Неделя"],
              ["month","Месяц"],["quarter","Квартал"],["year","Год"]
            ].map(([p, lbl]) => `<button class="btn ${this.reportPreset === p ? 'pri' : 'ghost'} xs" onclick="AlmalyOps.setReportPreset('${p}')">${lbl}</button>`).join("")}
            <input type="date" class="pill" style="height:32px;padding:0 10px;border:1px solid var(--line2)" value="${esc(this.reportStart)}" onchange="AlmalyOps.reportPreset='custom';AlmalyOps.reportStart=this.value;AlmalyOps.loadReport()">
            <span style="color:var(--mut)">—</span>
            <input type="date" class="pill" style="height:32px;padding:0 10px;border:1px solid var(--line2)" value="${esc(this.reportEnd)}" onchange="AlmalyOps.reportPreset='custom';AlmalyOps.reportEnd=this.value;AlmalyOps.loadReport()">
            <button class="btn pri sm" onclick="AlmalyOps.exportReportCsv()">Скачать CSV</button>
          </div>
        </div>

        ${kpiHtml}

        <section class="panel">
          <div class="panel-h">
            <div>
              <h2>${esc(meta.label)}</h2>
              <small style="color:var(--mut);font-size:12.5px">${esc(meta.hint)} · ${esc(this.reportStart)} — ${esc(this.reportEnd)}</small>
            </div>
            <span class="pill">${this.reportLoading ? "Загрузка…" : `${rows.length} строк`}</span>
          </div>
          ${this.reportError ? `
            <div class="panel-b">
              <div class="err-box">${esc(this.reportError)}</div>
              <button class="btn ghost sm" style="margin-top:10px" onclick="AlmalyOps.loadReport()">Повторить</button>
            </div>` :
            this.reportLoading || (isLive && this.reportRows === null) ? `
            <div class="panel-b" style="display:grid;gap:10px">
              <div class="skel lg"></div><div class="skel"></div><div class="skel"></div>
            </div>` :
            rows.length ? `
              ${chartHtml ? `<div class="panel-b" style="padding-bottom:6px">${chartHtml}</div>` : ""}
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead><tr>${cols.map(c => `<th class="${REPORT_COL_META[c]?.num || REPORT_COL_META[c]?.money || REPORT_COL_META[c]?.pct || REPORT_COL_META[c]?.dec ? 'r' : ''}">${esc(REPORT_COL_META[c]?.label || c)}</th>`).join("")}</tr></thead>
                  <tbody>
                    ${rows.map((r, idx) => `<tr ${clickableKind ? `style="cursor:pointer" onclick="AlmalyOps.onReportRowClick('${this.reportKind}', AlmalyOps.reportRows[${idx}])"` : ""}>${cols.map(c => `<td class="${REPORT_COL_META[c]?.num || REPORT_COL_META[c]?.money || REPORT_COL_META[c]?.pct || REPORT_COL_META[c]?.dec ? 'r num' : ''}">${esc(this.formatReportCell(c, r[c]))}</td>`).join("")}</tr>`).join("")}
                  </tbody>
                  ${totalsRow}
                </table>
              </div>
            ` : `<div class="panel-b"><div class="empty-state" style="border:0"><b>Данных за выбранный период нет</b><p>Выберите другой период или другой отчёт.</p></div></div>`}
        </section>
      `;
    }
  };

  window.AlmalyOps = Ops;
})();
