// Раздел «Дилеры» экрана менеджера: заказы из таблицы « Заказы Дилеры» (строки DL-0001 листа «Доставки»).
// Работает и у владельца (ключ dlv_admin), и у менеджера по дилерам (ссылка #dealer=<ключ>): тот видит только
// заказы дилеров — без Ozon, без выплат курьерам и денег магазина (это же режет сервер).
// Пока скрипт таблицы старый, раздел показывает подсказку и ничего не ломает.
const DEALER_KEY = () => store.get("dlv_dealer");
const DEALER_MODE = () => !ADMIN() && !!DEALER_KEY();
const DKEY = () => ADMIN() || DEALER_KEY();
let DL_TABLE = "", DL_LAST = null, DROWS = [], DL_LOADED = false, DL_ERR = "", DL_FILTER = "work", DL_FIND = "", COURIERS = null, DL_OLD = false, DL_BUSY = false;

function applyDealerAccess(hash) {
  const m = /(?:^|[#&])dealer=([A-Za-z0-9_\-]{24,})/.exec(String(hash || "").replace(/^.*?#/, "#"));
  if (!m) return false;
  store.set("dlv_dealer", m[1]);
  return true;
}
const courierList = () => (Array.isArray(COURIERS) && COURIERS.length ? COURIERS : [{id: "rashad", name: MAIN_COURIER, main: true, color: COURIER_COLORS[0], active: true}]);
const otherCouriers = () => courierList().filter(c => !c.main).map(c => c.name);
const mainCourier = () => (courierList().find(c => c.main) || {name: MAIN_COURIER}).name;
// Строка основного курьера: Ozon без курьера/его имя и его дилерские
const isMainRow = r => !!r && cidOfRow(r, courierList()) === (courierList().find(c => c.main) || courierList()[0]).id && isAssigned(r);
const dlActive = r => r.status === "Новый" || r.status === "Согласован";
const dlDay = off => { const d = new Date(); d.setDate(d.getDate() + off); return d.toLocaleDateString("ru-RU", {day: "2-digit", month: "2-digit", year: "numeric"}); };
const dlIso = d => { const m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(d || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
const dlFromIso = d => d ? d.split("-").reverse().join(".") : "";
const isOldScript = err => /Неизвестное действие|Нет доступа/.test(String(err && err.message || err || ""));

// Реестр со старого скрипта: без id/цвета — достраиваем, чтобы фронт работал одинаково
function norm(list) {
  if (!Array.isArray(list) || !list.length) return null;
  return list.map((c, i) => Object.assign({}, c, {id: c.id && c.id !== "main" ? c.id : c.main ? "rashad" : "c" + (i + 1), name: fixCourierName(c.name),
    color: c.color || COURIER_COLORS[i % COURIER_COLORS.length], active: c.active !== false}));
}
async function loadCouriers() {
  if (COURIERS) return COURIERS;
  // владелец получает реестр со ссылками (couriers_admin), дилер — только имена и загрузку
  if (ADMIN()) try { COURIERS = norm(await sheetApi({action: "couriers_admin", key: ADMIN()})); CADMIN = true; DL_OLD = false; } catch { CADMIN = false; }
  if (CADMIN && typeof loadAutoAssign === "function") loadAutoAssign();
  if (!COURIERS) try { COURIERS = norm(await sheetApi({action: "couriers", key: DKEY()})); DL_OLD = false; }
  catch (err) { COURIERS = null; if (/Неизвестное действие/.test(err.message || "")) DL_OLD = true; }
  if (!DL_OLD && !DL_TABLE) sheetApi({action: "dealer_meta", key: DKEY()}).then(m => {
    DL_LAST = m && m.last || null;
    DL_TABLE = m && /^https:\/\/docs\.google\.com\//.test(m.table || "") ? m.table : "";
    const a = $("dlTableLink");
    if (a && DL_TABLE) { a.href = DL_TABLE; a.hidden = false; }
    if (document.body.dataset.view === "dealers") drawDealers();
  }).catch(() => {});
  return courierList();
}
// Владелец: строки дилеров уже пришли вместе с «Доставками» — второй запрос не нужен
function dealersFromDeliv() {
  if (!ADMIN()) return;
  DROWS = Object.values(DELIV || {}).filter(isDealerRow);
  DL_LOADED = true;
  dealerBadge();
  if (document.body.dataset.view === "dealers") drawDealers();
}
async function loadDealers(silent) {
  if (!DKEY() || !SCRIPT_URL) { DL_ERR = "nokey"; drawDealers(); splashHide(); return; }
  if (DL_BUSY) return;
  DL_BUSY = true;
  if (!silent && !DL_LOADED && $("dList")) $("dList").innerHTML = skelCards(3);
  try {
    splashStep("Загружаем заказы дилеров…");
    await loadCouriers();
    const rows = await sheetApi({action: "list", key: DKEY()});
    DROWS = (rows || []).filter(isDealerRow);
    if (ADMIN()) for (const r of DROWS) DELIV[r.posting] = r;
    DL_LOADED = true; DL_ERR = "";
    if (DEALER_MODE() && $("ltSub")) {
      const now = new Date(), day = now.toLocaleDateString("ru-RU", {weekday: "short", day: "numeric", month: "long"});
      $("ltSub").textContent = `${day[0].toUpperCase() + day.slice(1)} · ${now.toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"})}`;
    }
  } catch (err) { DL_ERR = err.message || "Таблица не ответила"; }
  finally { DL_BUSY = false; }
  drawDealers(!silent);
  dealerBadge();
  splashHide();
}
function dealerBadge() {
  const n = DROWS.filter(r => dlActive(r) && !isAssigned(r)).length;
  document.querySelectorAll("[data-dbadge]").forEach(b => { b.hidden = !n; b.textContent = n; });
}

function dlState(r) {
  if (r.status === "Отменён") return {k: "cancel", label: "Отменён", cls: "red", ic: "x"};
  if (r.status === "Доставлен") return {k: "done", label: isAssigned(r) && r.courier !== DL_UNASSIGNED ? `Доставил ${rowCourierName(r)}` : "Доставлен", cls: "green", ic: "check"};
  if (!isAssigned(r)) return {k: "new", label: "Без курьера", cls: "amber", ic: "user"};
  if (r.status === "Согласован" || agreementOf(r)) return {k: "agreed", label: `${rowCourierName(r)} · согласовано`, cls: "indigo", ic: "calcheck"};
  return {k: "sent", label: `У курьера · ${rowCourierName(r)}`, cls: "blue", ic: "truck"};
}
const DL_FILTERS = [
  ["work", "В работе", r => dlActive(r)],
  ["today", "Сегодня", r => dlActive(r) && r.date === dlDay(0)],
  ["tomorrow", "Завтра", r => dlActive(r) && r.date === dlDay(1)],
  ["nodate", "Без даты", r => dlActive(r) && !r.date],
  ["nocourier", "Без курьера", r => dlActive(r) && !isAssigned(r), "hot"],
  ["cash", "Наличные", r => { const c = dealerCash(r); return !!c && (dlActive(r) || (r.status === "Доставлен" && !c.done)); }],
  ["check", "Проверь", r => dlActive(r) && (dealerOf(r).check.length > 0 || dealerOf(r).price == null), "red"],
  ["history", "История", r => !dlActive(r)],
];
function dlSort(list, hist) {
  const key = r => dlIso(r.date) || "9999";
  return list.slice().sort((a, b) => hist ? (dlIso(b.date) || "").localeCompare(dlIso(a.date) || "") || b.posting.localeCompare(a.posting)
    : key(a).localeCompare(key(b)) || a.posting.localeCompare(b.posting));
}
function dlFlags(r, d) {
  const list = d.check.filter(f => f !== "price" && !(f === "date" && !dlActive(r)));
  return list.map(f => `<span class="d-flag">${ic("alert", "s")}проверь: ${e(DL_CHECK[f] || f)}</span>`).join("");
}
function dlPhone(p) {
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(String(p || ""));
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : String(p || "");
}
function dlWhen(r) {
  const info = deliveryDetails(r.comment), d = dealerOf(r);
  if (!r.date) return "без даты";
  const day = r.date === dlDay(0) ? "сегодня" : r.date === dlDay(1) ? "завтра" : shortDate(r.date);
  return (d.deadline ? "до " : "") + day + (info.time ? ", " + info.time : "");
}
function dlCard(r, n) {
  const d = dealerOf(r), st = dlState(r), cash = dealerCash(r), [area, rest] = addrParts(r.address || "Адрес не указан");
  const flags = dlActive(r) ? dlFlags(r, d) : "";
  const noPrice = d.price == null || d.price === 0;
  const price = noPrice ? `<span class="d-price miss">${ic("alert", "s")}Сумма за доставку не указана</span>` : `<span class="d-price">Сумма за доставку <b>${rub(d.price)}</b></span>`;
  const pay = ADMIN() && num(r.pay) ? `<span class="d-pay">Курьеру <b>${rub(num(r.pay))}</b></span>` : "";
  const act = dlActive(r) && !isAssigned(r) ? `<button type="button" class="m-btn pri sm" data-dsend="${e(r.posting)}">${ic("send")}Отправить курьеру</button>`
    : cash && r.status === "Доставлен" && !cash.done ? `<button type="button" class="m-btn ok sm" data-dcash="${e(r.posting)}">${ic("cash")}Наличные сданы</button>` : "";
  return `<article class="o-card d-card st-${st.k}${flags || (noPrice && dlActive(r)) ? " d-attn" : ""}" data-dcard="${e(r.posting)}" tabindex="0" aria-haspopup="dialog" style="--i:${Math.min(n, 10)}">
  <header class="o-card-h"><span class="o-cb">${e(r.cb || r.posting)}</span><span class="o-pill ${st.cls}">${ic(st.ic)}${e(st.label)}</span>${isAssigned(r) ? cChip(r) : ""}
  <span class="o-when ${!r.date && dlActive(r) ? "warn" : ""}">${ic("clock", "s")}${e(dlWhen(r))}</span></header>
  <div class="o-addr"><b>${e(area)}</b>${rest ? `<span>${e(rest)}</span>` : ""}</div>
  <div class="o-meta"><span>${ic("box", "s")}${e(r.packs || "кол-во не указано")}</span>${r.phone ? `<span>${ic("phone", "s")}${e(dlPhone(r.phone))}</span>` : `<span class="d-miss">${ic("phone", "s")}нет телефона</span>`}${d.want && !isAssigned(r) ? `<span>${ic("user", "s")}дилер указал: ${e(d.want)}</span>` : ""}</div>
  ${flags ? `<div class="d-flags">${flags}</div>` : ""}
  <div class="d-money">${price}${cash ? `<span class="d-cash${cash.done ? " done" : ""}">${ic("cash", "s")}Наличные ${rub(cash.sum)}${cash.done ? " · сданы" : ""}</span>` : ""}${pay}</div>
  ${act ? `<div class="o-act">${act}</div>` : ""}
</article>`;
}
function dlKpis() {
  const act = DROWS.filter(dlActive), cashDue = DROWS.filter(r => { const c = dealerCash(r); return c && !c.done && r.status !== "Отменён"; });
  const tiles = [
    ["В работе", act.length, ""],
    ["Без курьера", act.filter(r => !isAssigned(r)).length, act.some(r => !isAssigned(r)) ? "amber" : ""],
    ["Наличные · не сданы", rub(cashDue.reduce((s, r) => s + dealerCash(r).sum, 0)), cashDue.length ? "green" : ""],
    ["Без суммы за доставку", DROWS.filter(r => r.status !== "Отменён" && (dealerOf(r).price == null || dealerOf(r).price === 0)).length, "red"],
  ];
  return `<div class="d-kpis">${tiles.map(([k, v, c]) => `<div class="d-kpi ${c}"><span>${k}</span><b class="num">${v}</b></div>`).join("")}</div>`;
}
function drawDealers(anim) {
  const box = $("dList");
  if (!box) return;
  $("dHead").hidden = !DL_LOADED;
  if (DL_ERR === "nokey") {
    box.innerHTML = `<div class="m-empty"><div class="m-empty-ic">${ic("key")}</div><b>Нет доступа к заказам дилеров</b><p>Откройте ссылку доступа, которую прислал владелец.</p></div>`;
    return;
  }
  if (DL_ERR && !DL_LOADED) {
    box.innerHTML = `<div class="m-empty m-errcard"><div class="m-empty-ic red">${ic("alert")}</div><b>Не удалось загрузить заказы дилеров</b><p>${e(DL_ERR)}</p><button type="button" class="m-btn pri" data-dreload>${ic("refresh")}Повторить</button></div>`;
    return;
  }
  if (!DL_LOADED) return;
  $("dKpis").innerHTML = dlKpis();
  const counts = Object.fromEntries(DL_FILTERS.map(([k, , f]) => [k, DROWS.filter(f).length]));
  $("dFilters").innerHTML = DL_FILTERS.map(([k, label, , hot]) => `<button type="button" role="tab" aria-selected="${DL_FILTER === k}" data-dfilter="${k}" class="${hot && counts[k] ? hot === "red" ? "hot red" : "hot" : ""}">${label}<em>${counts[k]}</em></button>`).join("");
  const q = DL_FIND.trim().toLowerCase().replace(/\s+/g, " ");
  const f = (DL_FILTERS.find(x => x[0] === DL_FILTER) || DL_FILTERS[0])[2];
  let list = q ? DROWS.filter(r => [r.cb, r.posting, r.address, r.phone, r.courier, deliveryDetails(r.comment).note].join(" ").toLowerCase().includes(q)) : DROWS.filter(f);
  list = dlSort(list.filter(cfPassRow), DL_FILTER === "history" && !q);
  if (!DROWS.length) {
    box.innerHTML = `<div class="m-empty"><div class="m-empty-ic">${ic("store")}</div><b>Заказов дилеров пока нет</b><p>${DL_OLD ? "Скрипт таблицы ещё не обновлён — после установки Dealers.gs заказы подтянутся сами (каждые 5 минут)." : "Новые строки из таблицы дилеров появляются здесь в течение 5 минут."}</p>${DL_TABLE ? `<a class="m-btn ghost" href="${e(DL_TABLE)}" target="_blank" rel="noopener">${ic("link")}Открыть таблицу дилеров</a>` : ""}</div>`;
    return;
  }
  const empty = `<div class="m-empty"><div class="m-empty-ic">${ic("checkc")}</div><b>${q ? "Ничего не нашли" : "Здесь пусто"}</b><p>${q ? "Проверьте ЦБ, адрес или телефон." : "Других заказов в этом фильтре нет."}</p></div>`;
  const warn = DL_LAST && DL_LAST.error === "edit" ? `<div class="m-banner d-warn" role="alert">${ic("alert")}<span><b>Скрипт не может писать в таблицу дилеров.</b> Импорт и отметки «доставил» встанут, пока владелец таблицы не даст аккаунту скрипта доступ «Редактор».</span></div>` : "";
  const ro = DL_LAST && DL_LAST.ro && !warn ? `<div class="m-banner d-ro" role="status">${ic("key")}<span><b>Таблица дилеров — только чтение.</b> Заказы подтягиваются, курьеров можно назначать. «Доставит/доставил» впишем в таблицу, когда у аккаунта скрипта появятся права редактора.</span></div>` : "";
  box.innerHTML = warn + ro + courierBar("dl") + (list.length ? `<div class="o-cards${anim && !REDUCED() ? " d-anim" : ""}">${list.map(dlCard).join("")}</div>` : empty);
  const st = $("dSync");
  if (st) st.textContent = `${plural(DROWS.length, "заказ", "заказа", "заказов")} · обновлено ${new Date().toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"})}`;
  selPaint();
}

function openDealer(posting) {
  const r = DROWS.find(x => x.posting === posting) || (DELIV || {})[posting];
  if (!r) return;
  const d = dealerOf(r), st = dlState(r), cash = dealerCash(r), info = deliveryDetails(r.comment), [area, rest] = addrParts(r.address || "Адрес не указан");
  const tel = telHref(r.phone, r.ext);
  const want = courierList().find(c => c.name === fixCourierName(d.want) && c.active !== false);
  const curId = isAssigned(r) ? cidOf(r) : "", sel = curId && (cById(curId) || {}).active !== false ? curId : want ? want.id : defaultCid();
  const live = dlActive(r);
  const qa = [
    tel ? `<a class="m-qa" href="${e(tel)}">${ic("phone")}<span>Клиенту</span></a>` : "",
    r.lat && r.lon ? `<a class="m-qa" href="https://yandex.ru/maps/?pt=${e(r.lon)},${e(r.lat)}&z=16&l=map" target="_blank" rel="noopener">${ic("map")}<span>На карте</span></a>` : "",
    DL_TABLE ? `<a class="m-qa" href="${e(DL_TABLE)}${d.row ? (DL_TABLE.includes("#") ? "&" : "#") + "range=A" + d.row : ""}" target="_blank" rel="noopener">${ic("link")}<span>${d.row ? "Строка " + d.row : "Таблица"}</span></a>` : "",
    ADMIN() && live && isAssigned(r) ? `<button type="button" class="m-qa" data-remind="${e(r.posting)}">${ic("bell")}<span>Напомнить</span></button>` : "",
  ].filter(Boolean).join("");
  const factsRaw = [
    ["Сумма за доставку", d.price == null || d.price === 0 ? `<span class="d-miss">не указано</span>` : rub(d.price)],
    ADMIN() ? ["Курьеру", num(r.pay) ? rub(num(r.pay)) : "—"] : null,
    ["Упаковок", e(r.packs || "—")],
    ["Дата", e(dlWhen(r))],
  ].filter(Boolean);
  const factsN = factsRaw.length % 2 ? 3 : 2;  // 4 плитки — 2×2, 3 плитки — в ряд: без одинокой плитки внизу
  const facts = factsRaw.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("");
  const note = info.note ? `<div class="d-note">${e(info.note).replace(/\n/g, "<br>")}</div>` : "";
  const flags = live ? dlFlags(r, d) : "";
  const more = [
    live ? `<button type="button" class="m-btn ghost sm" data-dstatus="Доставлен" data-p="${e(r.posting)}">${ic("check")}Отметить доставленным</button>` : "",
    r.status === "Доставлен" ? `<button type="button" class="m-btn ghost sm" data-dstatus="Согласован" data-p="${e(r.posting)}">${ic("back")}Вернуть в работу</button>` : "",
    cash && r.status === "Доставлен" ? `<button type="button" class="m-btn ${cash.done ? "ghost" : "ok"} sm" data-dcash="${e(r.posting)}" data-undo="${cash.done ? 1 : ""}">${ic("cash")}${cash.done ? "Наличные не сданы" : "Наличные сданы"}</button>` : "",
    live ? `<button type="button" class="m-btn ghost danger sm" data-dstatus="Отменён" data-p="${e(r.posting)}">${ic("x")}Отменить</button>` : "",
  ].filter(Boolean).join("");
  const form = live ? `<form class="d-form" data-dform="${e(r.posting)}">
  <div class="d-f"><span>Курьер${d.want && !isAssigned(r) ? ` · дилер просит: ${e(fixCourierName(d.want))}` : ""}${isAssigned(r) && r.auto && typeof autoTag === "function" ? autoTag(r) : ""}</span>${courierPicker(sel, r.date, {cur: curId})}</div>
  <div class="d-row2">${ADMIN() ? `<label class="d-f"><span>Цена курьеру, ₽</span><input name="delivery" inputmode="numeric" autocomplete="off" value="${num(r.delivery) || ""}" placeholder="${d.price ? Math.round(d.price) : "2500"}"></label>` : ""}
  <label class="d-f"><span>Дата доставки</span><input type="date" name="date" value="${dlIso(r.date)}"></label></div>
  <div class="sdock sd-col"><div class="sd-row"><button type="button" class="soft" data-close>Закрыть</button><button class="f1 m-go">${ic("send")}${isAssigned(r) ? "Сохранить" : "Отправить курьеру"}</button></div>${more ? `<div class="sd-sec">${more}</div>` : ""}</div>
</form>` : "";
  $("sheetPanel").innerHTML = `<div class="grab"></div>
<div class="m-sh-head"><div><div class="m-eyebrow"><span class="src dl">Дилер</span><span class="o-pill ${st.cls}">${ic(st.ic)}${e(st.label)}</span><span class="o-cb">${e(r.cb)}</span></div>
<h2>${e(area)}</h2><div class="mut">${e(rest)}</div></div>
<button type="button" class="m-x" data-close aria-label="Закрыть">${ic("x")}</button></div>
${qa ? `<div class="m-qas">${qa}</div>` : ""}
${cash ? `<div class="cash-big${cash.done ? " done" : ""}">${ic("cash")}<div><small>${cash.done ? "Наличные сданы " + e(String(cash.at).slice(0, 5)) : "Курьер берёт наличными"}</small><b class="num">${rub(cash.sum)}</b></div></div>` : ""}
${flags ? `<div class="d-flags">${flags}</div>` : ""}
<div class="d-facts" style="--n:${factsN}">${facts}</div>
${r.phone ? `<p class="d-line">${ic("phone", "s")}<a href="${e(tel)}">${e(dlPhone(r.phone))}</a></p>` : `<p class="d-line d-miss">${ic("phone", "s")}Телефон не распознан — проверьте в таблице дилеров</p>`}
${note}
${form}
${!live && more ? `<div class="sdock sd-col"><div class="sd-sec">${more}</div></div>` : ""}`;
  sheetShow();
}

async function dlSubmit(f) {
  const posting = f.dataset.dform, r = DROWS.find(x => x.posting === posting) || DELIV[posting];
  const cid = (f.querySelector("input[name=courier_id]:checked") || {}).value, cc = cById(cid);
  if (!cc) { toast("Выберите курьера", true); return; }
  const courier = cc.name;
  const date = dlFromIso(f.elements.date.value);
  const delivery = f.elements.delivery ? String(f.elements.delivery.value || "").replace(/\D/g, "") : undefined;
  if (ADMIN() && !isAssigned(r) && !delivery) { toast("Укажите цену курьеру", true); f.elements.delivery.focus(); return; }
  const btn = f.querySelector(".m-go"), label = btn.innerHTML;
  btn.disabled = true; btn.textContent = "Сохраняю…";
  try {
    let row;
    if (!isAssigned(r) || cid !== cidOf(r)) {
      const ex = r.ver != null && r.ver !== "" ? {ver: r.ver, expect_cid: r.courier_id || ""} : {};
      const out = await sheetApi({action: "dealer_send", key: DKEY(), posting, data: {courier_id: cid, courier, date, ...ex, ...(delivery !== undefined ? {delivery} : {})}});
      row = out.row || out;
      toast(out.pushed ? `Отправлено: ${courier} получил уведомление ✓` : `Передано ${courierDat(courier)} ✓`);
    } else {
      const data = {date};
      if (delivery !== undefined) data.delivery = delivery;
      row = await sheetApi({action: "update", key: DKEY(), posting, data});
      toast("Сохранено ✓");
    }
    dlPut(row);
    closeSheet();
  } catch (err) {
    btn.disabled = false; btn.innerHTML = label;
    toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён — установите Dealers.gs" : err.message, true);
  }
}
function dlPut(row) {
  if (!row || !row.posting) return;
  const i = DROWS.findIndex(x => x.posting === row.posting);
  if (i >= 0) DROWS[i] = Object.assign({}, DROWS[i], row); else DROWS.push(row);
  if (ADMIN()) DELIV[row.posting] = Object.assign({}, DELIV[row.posting] || {}, row);
  drawDealers();
  dealerBadge();
  if (typeof drawReport === "function" && ADMIN()) drawReport();
}
async function dlStatus(posting, status, btn) {
  const r = DROWS.find(x => x.posting === posting) || DELIV[posting];
  const ask = {"Доставлен": `Отметить ${r.cb} доставленным? В таблицу дилеров запишется «${rowCourierName(r)} доставил».`,
    "Согласован": `Вернуть ${r.cb} в работу? В таблице дилеров снова будет «${rowCourierName(r)} доставит».`,
    "Отменён": `Отменить ${r.cb}? Курьер перестанет его видеть в работе.`}[status];
  if (status === "Доставлен" && !isAssigned(r)) { toast("Сначала выберите курьера", true); return; }
  if (!confirm(ask)) return;
  btn.disabled = true;
  try { dlPut(await sheetApi({action: "update", key: DKEY(), posting, data: {status}})); closeSheet(); toast("Готово ✓"); }
  catch (err) { btn.disabled = false; toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён" : err.message, true); }
}
async function dlCash(posting, undo, btn) {
  if (btn) btn.disabled = true;
  try {
    dlPut(await sheetApi({action: "cash_done", key: DKEY(), posting, done: !undo}));
    toast(undo ? "Отметка снята" : "Наличные отмечены как сданные ✓");
    if (!$("sheet").hidden) openDealer(posting);
  } catch (err) { if (btn) btn.disabled = false; toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён" : err.message, true); }
}
async function dlSync(btn) {
  try {
    const s = await sheetApi({action: "dealer_sync", key: DKEY()});
    await loadDealers(true);
    toast(s && (s.added || s.updated) ? `Из таблицы: новых ${s.added || 0}, изменено ${s.updated || 0}` : "Таблица дилеров сверена ✓");
  } catch (err) { toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён — установите Dealers.gs" : err.message, true); }
}

function enterDealerMode() {
  document.body.classList.add("dealer-mode");
  $("keys").hidden = true; $("app").hidden = false;
  $("forget").hidden = true; $("presence").hidden = true;
  document.title = "Алмалы · Дилеры";
  setView("dealers");
  loadDealers();
}

document.addEventListener("click", ev => {
  const t = ev.target.closest && ev.target.closest("[data-dfilter],[data-dsend],[data-dcash],[data-dstatus],[data-dcard],[data-dreload],[data-dsync],[data-dlogout]");
  if (!t) return;
  if (t.dataset.dfilter) { DL_FILTER = t.dataset.dfilter; drawDealers(true); return; }
  if (t.dataset.dsend) { ev.stopPropagation(); openDealer(t.dataset.dsend); setTimeout(() => document.querySelector(".d-form .m-go")?.scrollIntoView({block: "nearest", behavior: REDUCED() ? "auto" : "smooth"}), 320); return; }
  if (t.dataset.dcash) { ev.stopPropagation(); dlCash(t.dataset.dcash, !!t.dataset.undo, t); return; }
  if (t.dataset.dstatus) { dlStatus(t.dataset.p, t.dataset.dstatus, t); return; }
  if (t.hasAttribute("data-dreload")) { loadDealers(); return; }
  if (t.hasAttribute("data-dsync")) { busyBtn(t, () => dlSync(t)); return; }
  if (t.hasAttribute("data-dlogout")) { if (confirm("Выйти из раздела «Дилеры» на этом устройстве?")) { store.del("dlv_dealer"); location.reload(); } return; }
  if (t.dataset.dcard && !ev.target.closest("a,button:not([data-dcard])")) openDealer(t.dataset.dcard);
});
document.addEventListener("keydown", ev => {
  const c = ev.target.closest && ev.target.closest("[data-dcard]");
  if (c && (ev.key === "Enter" || ev.key === " ") && ev.target === c) { ev.preventDefault(); openDealer(c.dataset.dcard); }
});
document.addEventListener("submit", ev => {
  const f = ev.target.closest && ev.target.closest("form[data-dform]");
  if (!f) return;
  ev.preventDefault(); ev.stopPropagation();
  dlSubmit(f);
}, true);
document.addEventListener("input", ev => {
  if (ev.target.id === "dFind") { DL_FIND = ev.target.value; drawDealers(); }
});
// пока раздел открыт — подтягиваем изменения раз в минуту (таблицу дилеров скрипт сверяет каждые 5 минут)
setInterval(() => { if (!document.hidden && document.body.dataset.view === "dealers" && DKEY()) loadDealers(true); }, 60e3);
