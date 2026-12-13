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
    docSync(DROWS);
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
  if (r.status === "Доставлен") return {k: "done", label: "Доставлен", cls: "green", ic: "check"};
  if (!isAssigned(r)) return {k: "new", label: "Без курьера", cls: "amber", ic: "user"};
  const notes = courierNotes(r.courier_comment);
  if (notes.onsite) return {k: "onsite", label: "На месте", cls: "violet", ic: "pin"};
  if (notes.enroute) return {k: "enroute", label: "В пути", cls: "blue", ic: "truck"};
  if (r.status === "Согласован" || agreementOf(r)) return {k: "agreed", label: "Согласован", cls: "indigo", ic: "calcheck"};
  return isAccepted(r) ? {k: "ack", label: "Принят", cls: "blue", ic: "check"} :
    {k: "sent", label: "Не принят", cls: "amber", ic: "send"};
}
function dlCourierLabel(r) {
  return isAssigned(r) ? cChip(r) || e(rowCourierName(r)) : "";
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
  const today = dlIso(dlDay(0));
  const key = r => dlIso(r.date) || "9999";
  const priority = r => {
    if (!dlActive(r)) return 0;
    if (key(r) < today) return 3;
    if (!r.date || !isAssigned(r)) return 2;
    const d = dealerOf(r);
    return d.check.length || !d.price || !r.phone || !isAccepted(r) ? 1 : 0;
  };
  const ranks = new Map(hist ? [] : list.map(r => [r, priority(r)]));
  return list.slice().sort((a, b) => hist ? (dlIso(b.date) || "").localeCompare(dlIso(a.date) || "") || b.posting.localeCompare(a.posting)
    : ranks.get(b) - ranks.get(a) || key(a).localeCompare(key(b)) || a.posting.localeCompare(b.posting));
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
  if (!r.date) return "Без даты";
  const day = r.date === dlDay(0) ? "Сегодня" : r.date === dlDay(1) ? "Завтра" : shortDate(r.date);
  const slot = info.time || agreementOf(r)?.slot;
  return (d.deadline ? "До " + day.toLowerCase() : day) + (slot ? ", " + slot : "");
}
// «Назначить дату» прямо с карточки дилерского заказа без даты: дата и время, остальные поля заказа не трогаем
const dlCanQuickDate = r => !!r && !!SCRIPT_URL && !!DKEY() && dlActive(r) && !r.date && /^DL-\d+$/.test(String(r.posting || "").trim());
function openDlQuickDate(posting) {
  const r = DROWS.find(x => x.posting === posting) || (DELIV || {})[posting];
  if (!dlCanQuickDate(r)) { toast("Заказ изменился. Обновите список.", true); return; }
  const time = deliveryDetails(r.comment).time || "";
  $("sheetPanel").innerHTML = `<div class="grab"></div>
    <div class="m-sh-head"><h2>Назначить дату · ${e(r.cb || posting)}</h2><button type="button" class="m-x" data-close aria-label="Закрыть">${ic("x")}</button></div>
    <form class="o-box o-form" data-dlquick="${e(posting)}">
      <label>Дата доставки<input name="date" type="date" min="${dlIso(dlDay(0))}" required></label>
      <label>Время<input name="time" value="${e(time)}" placeholder="Например: 10:00–12:00" maxlength="100"></label>
      <button class="m-btn pri o-save">Сохранить дату</button>
    </form>`;
  sheetShow();
  const inp = $("sheetPanel").querySelector('input[name="date"]');
  if (inp) inp.focus();
}
async function dlQuickDateSubmit(f) {
  const button = f.querySelector(".o-save");
  if (!button || button.disabled) return;
  const posting = f.dataset.dlquick, r = DROWS.find(x => x.posting === posting) || (DELIV || {})[posting];
  if (!dlCanQuickDate(r)) { toast("Заказ изменился. Обновите список.", true); return; }
  const date = dlFromIso(f.elements.date.value), time = f.elements.time.value.trim();
  if (!date) { toast("Выберите дату", true); return; }
  const data = {date};
  if (time !== (deliveryDetails(r.comment).time || "")) data.comment = deliveryComment({...deliveryDetails(r.comment), time});  // время меняем только если его правили
  button.disabled = true;
  const label = button.innerHTML;
  button.textContent = "Сохраняю…";
  try {
    const row = await sheetApi({action: "update", key: DKEY(), posting, data});
    dlPut(row);
    closeSheet();
    toast("Дата доставки сохранена ✓");
    if (ADMIN() && isAssigned(r) && typeof notifyCourier === "function") notifyCourier(posting, `Назначена дата доставки: ${date}${time ? " · " + time : ""}`);
  } catch (err) {
    button.disabled = false; button.innerHTML = label;
    toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён — установите Dealers.gs" : err.message, true);
  }
}
function dlCard(r, n) {
  const d = dealerOf(r), st = dlState(r), cash = dealerCash(r);
  const cargo = cargoView(r.packs);
  const date = dlIso(r.date);
  const late = dlActive(r) && date && date < dlIso(dlDay(0));
  const status = late ? '<span class="o-pill red">Дата прошла</span>' : `<span class="o-pill ${st.cls}">${e(st.label)}</span>`;
  const meta = `<span class="src dl">Дилер</span><span class="o-cb">${e(r.cb || r.posting)}</span>${dlCourierLabel(r)}`;
  const flags = dlActive(r) ? dlFlags(r, d) : "";
  const noPrice = d.price == null || d.price === 0;
  const price = noPrice ? `<span class="d-price miss">${ic("alert", "s")}Сумма за доставку не указана</span>` : `<span class="d-price">Доставка <b>${rub(d.price)}</b></span>`;
  const pay = ADMIN() && num(r.pay) ? `<span class="d-pay">Курьеру <b>${rub(num(r.pay))}</b></span>` : "";
  const dateBtn = dlCanQuickDate(r) ? `<button type="button" class="m-btn tint sm" data-dquick="${e(r.posting)}">${ic("cal")}Назначить дату</button>` : "";
  const act = dateBtn + (dlActive(r) && !isAssigned(r) ? `<button type="button" class="m-btn pri sm" data-dsend="${e(r.posting)}">${ic("send")}Отправить курьеру</button>`
    : cash && r.status === "Доставлен" && !cash.done ? `<button type="button" class="m-btn ok sm" data-dcash="${e(r.posting)}">${ic("cash")}Наличные сданы</button>` : "");
  return `<article class="o-card d-card st-${st.k}${late ? " late" : ""}${flags || (noPrice && dlActive(r)) ? " d-attn" : ""}" data-dcard="${e(r.posting)}" tabindex="0" aria-haspopup="dialog" style="--i:${Math.min(n, 10)}">
  ${cardHeader(dlWhen(r), !r.date && dlActive(r), status, r.address, meta)}
  <div class="o-meta"><span>${ic("box", "s")}${e(r.packs ? cargo.summary : "Количество не указано")}</span>
  ${!r.phone ? `<span class="d-miss">${ic("phone", "s")}Нет телефона</span>` : ""}${d.want && !isAssigned(r) ? `<span>${ic("user", "s")}Дилер указал: ${e(d.want)}</span>` : ""}</div>
  ${cargo.check ? '<span class="cargo-warn">Уточните количество в составе заказа</span>' : ""}
  ${flags ? `<div class="d-flags">${flags}</div>` : ""}
  <div class="d-money">${price}${cash ? `<span class="d-cash${cash.done ? " done" : ""}">${ic("cash", "s")}Наличные ${rub(cash.sum)}${cash.done ? " · сданы" : ""}</span>` : ""}${pay}</div>
  ${cardFooter(docMark(r.posting), act)}
</article>`;
}
function dlKpis() {
  const act = DROWS.filter(dlActive), cashDue = DROWS.filter(r => { const c = dealerCash(r); return c && !c.done && r.status !== "Отменён"; });
  const tiles = [
    ["В работе", act.length, ""],
    ["Без курьера", act.filter(r => !isAssigned(r)).length, act.some(r => !isAssigned(r)) ? "amber" : ""],
    ["Наличные · не сданы", rub(cashDue.reduce((s, r) => s + dealerCash(r).sum, 0)), cashDue.length ? "green" : ""],
    ["Нет цены доставки", DROWS.filter(r => r.status !== "Отменён" && (dealerOf(r).price == null || dealerOf(r).price === 0)).length, "red"],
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
  DL_CF = validCourierFilter(DL_CF);
  const q = DL_FIND.trim(), matches = orderMatcher(q);
  const found = q ? DROWS.filter(r => matches(r)) : DROWS;
  const assigned = found.filter(r => cfPassRow(r, DL_CF));
  const counts = Object.fromEntries(DL_FILTERS.map(([k, , f]) => [k, assigned.filter(f).length]));
  $("dFilters").innerHTML = DL_FILTERS.map(([k, label, , hot]) => `<button type="button" role="tab" aria-selected="${DL_FILTER === k}" data-dfilter="${k}" class="${hot && counts[k] ? hot === "red" ? "hot red" : "hot" : ""}">${label}<em>${counts[k]}</em></button>`).join("");
  const f = (DL_FILTERS.find(x => x[0] === DL_FILTER) || DL_FILTERS[0])[2];
  const scope = found.filter(f);
  const list = dlSort(assigned.filter(f), DL_FILTER === "history");
  const reset = q || DL_CF !== "all" || DL_FILTER !== "work" ? resetFilterButton("dl") : "";
  if (!DROWS.length) {
    box.innerHTML = `<div class="m-empty"><div class="m-empty-ic">${ic("store")}</div><b>Заказов дилеров пока нет</b><p>${DL_OLD ? "Скрипт таблицы ещё не обновлён — после установки Dealers.gs заказы подтянутся сами (каждые 5 минут)." : "Новые строки из таблицы дилеров появляются здесь в течение 5 минут."}</p>${DL_TABLE ? `<a class="m-btn ghost" href="${e(DL_TABLE)}" target="_blank" rel="noopener">${ic("link")}Открыть таблицу дилеров</a>` : ""}</div>`;
    return;
  }
  const empty = `<div class="m-empty"><div class="m-empty-ic">${ic("checkc")}</div><b>${q ? "Ничего не нашли" : "Здесь пусто"}</b><p>${q ? "Проверьте запрос или выберите другую вкладку." : "Других заказов в этом фильтре нет."}</p></div>`;
  const warn = DL_LAST && DL_LAST.error === "edit" ? `<div class="m-banner d-warn" role="alert">${ic("alert")}<span><b>Скрипт не может писать в таблицу дилеров.</b> Импорт и отметки «доставил» встанут, пока владелец таблицы не даст аккаунту скрипта доступ «Редактор».</span></div>` : "";
  const ro = DL_LAST && DL_LAST.ro && !warn ? `<div class="m-banner d-ro" role="status">${ic("key")}<span><b>Таблица дилеров — только чтение.</b> Заказы подтягиваются, курьеров можно назначать. «Доставит/доставил» впишем в таблицу, когда у аккаунта скрипта появятся права редактора.</span></div>` : "";
  const trSec = typeof transferSection === "function" ? transferSection("dl", r => f(r) && cfPassRow(r, DL_CF) && (!q || matches(r))) : "";
  box.innerHTML = warn + ro + courierBar("dl", scope) + reset + trSec + (list.length ? `<div class="o-cards${anim && !REDUCED() ? " d-anim" : ""}">${list.map(dlCard).join("")}</div>` : empty);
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
  const curId = isAssigned(r) ? cidOf(r) : "", sel = curId && (cById(curId) || {}).active !== false ? curId : want ? want.id : defaultCid(DL_CF);
  const live = dlActive(r);
  const qa = [
    tel ? `<a class="m-qa" href="${e(tel)}">${ic("phone")}<span>Клиенту</span></a>` : "",
    r.lat && r.lon ? `<a class="m-qa" href="https://yandex.ru/maps/?pt=${e(r.lon)},${e(r.lat)}&z=16&l=map" target="_blank" rel="noopener">${ic("map")}<span>На карте</span></a>` : "",
    DL_TABLE ? `<a class="m-qa" href="${e(DL_TABLE)}${d.row ? (DL_TABLE.includes("#") ? "&" : "#") + "range=A" + d.row : ""}" target="_blank" rel="noopener">${ic("link")}<span>${d.row ? "Строка " + d.row : "Таблица"}</span></a>` : "",
    ADMIN() && live && isAssigned(r) ? `<button type="button" class="m-qa" data-remind="${e(r.posting)}">${ic("bell")}<span>Напомнить</span></button>` : "",
  ].filter(Boolean).join("");
  const cargo = cargoView(r.packs);
  const factsRaw = [
    ["Сумма за доставку", d.price == null || d.price === 0 ? `<span class="d-miss">не указано</span>` : rub(d.price)],
    ADMIN() ? ["Курьеру", num(r.pay) ? rub(num(r.pay)) : "—"] : null,
    ["Груз", e(cargo.summary)],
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
  const rec = live && typeof recommendCourier === "function" && typeof allKnownRows === "function" ? recommendCourier(r, allKnownRows(), courierList()) : null;
  const form = live ? `<form class="d-form" data-dform="${e(r.posting)}">
  <div class="d-f"><span>Курьер${d.want && !isAssigned(r) ? ` · дилер просит: ${e(fixCourierName(d.want))}` : ""}${isAssigned(r) && r.auto && typeof autoTag === "function" ? autoTag(r) : isAssigned(r) && r.manual && typeof manualTag === "function" ? manualTag(r) : ""}</span>${courierPicker(!isAssigned(r) && !want && manyCouriers() ? "auto" : sel, r.date, {cur: curId, rec, auto: !isAssigned(r) && manyCouriers()})}</div>
  <div class="d-row2">${ADMIN() ? `<label class="d-f"><span>Цена курьеру, ₽</span><input name="delivery" inputmode="numeric" autocomplete="off" value="${num(r.delivery) || ""}" placeholder="${d.price ? Math.round(d.price) : "2500"}"></label>` : ""}
  <label class="d-f"><span>Дата доставки</span><input type="date" name="date" value="${dlIso(r.date)}"></label></div>
  <div class="sdock sd-col"><div class="sd-row"><button type="button" class="soft" data-close>Закрыть</button><button class="f1 m-go">${ic("send")}${isAssigned(r) ? "Сохранить" : "Отправить курьеру"}</button></div>${more ? `<div class="sd-sec">${more}</div>` : ""}</div>
</form>` : "";
  $("sheetPanel").innerHTML = `<div class="grab"></div>
<div class="m-sh-head"><div><div class="m-eyebrow"><span class="src dl">Дилер</span><span class="o-pill ${st.cls}">${ic(st.ic)}${e(st.label)}</span>${dlCourierLabel(r)}<span class="o-cb">${e(r.cb)}</span></div>
<h2>${e(area)}</h2><div class="mut">${e(rest)}</div></div>
<button type="button" class="m-x" data-close aria-label="Закрыть">${ic("x")}</button></div>
${qa ? `<div class="m-qas">${qa}</div>` : ""}
${cash ? `<div class="cash-big${cash.done ? " done" : ""}">${ic("cash")}<div><small>${cash.done ? "Наличные сданы " + e(String(cash.at).slice(0, 5)) : "Курьер берёт наличными"}</small><b class="num">${rub(cash.sum)}</b></div></div>` : ""}
${flags ? `<div class="d-flags">${flags}</div>` : ""}
<div class="d-facts" style="--n:${factsN}">${facts}</div>
${cargoDetails(cargo)}
${r.phone ? `<p class="d-line">${ic("phone", "s")}<a href="${e(tel)}">${e(dlPhone(r.phone))}</a></p>` : `<p class="d-line d-miss">${ic("phone", "s")}Телефон не распознан — проверьте в таблице дилеров</p>`}
${note}
${docBlockHtml(r.posting, r.cb, "dl")}
${form}
${!live && more ? `<div class="sdock sd-col"><div class="sd-sec">${more}</div></div>` : ""}`;
  sheetShow();
}

async function dlSubmit(f) {
  const posting = f.dataset.dform, r = DROWS.find(x => x.posting === posting) || DELIV[posting];
  const cid = (f.querySelector("input[name=courier_id]:checked") || {}).value, isAuto = cid === "auto", cc = isAuto ? null : cById(cid);
  if (!cc && !isAuto) { toast("Выберите курьера", true); return; }
  const courier = cc ? cc.name : "";
  const date = dlFromIso(f.elements.date.value);
  const delivery = f.elements.delivery ? String(f.elements.delivery.value || "").replace(/\D/g, "") : undefined;
  if (ADMIN() && !isAssigned(r) && !delivery) { toast("Укажите цену курьеру", true); f.elements.delivery.focus(); return; }
  const btn = f.querySelector(".m-go"), label = btn.innerHTML;
  btn.disabled = true; btn.textContent = "Сохраняю…";
  try {
    let row;
    if (!isAssigned(r) || cid !== cidOf(r)) {
      const ex = r.ver != null && r.ver !== "" ? {ver: r.ver, expect_cid: r.courier_id || ""} : {};
      const out = await sheetApi({action: "dealer_send", key: DKEY(), posting, data: {courier_id: cid, ...(courier ? {courier} : {}), date, ...ex, ...(delivery !== undefined ? {delivery} : {})}});
      row = out.row || out;
      const who = courier || (row && isAssigned(row) ? rowCourierName(row) : "курьер");
      const why = isAuto && row && row.auto_why ? ` (${row.auto_why})` : "";
      toast(out.pushed ? `Отправлено: ${who} получил уведомление${why} ✓` : `Передано ${courierDat(who)}${why} ✓`);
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

// ---------- накладная ЦБ / УУЦБ: блок «Документ 1С» (Ozon у владельца, дилерские — у владельца и менеджера по дилерам) ----------
let DOCS = {};  // posting → {name, mime, at}; из list (ответы update / assign накладную не несут — держим отдельно)
const docIsDl = p => /^DL-\d+$/.test(String(p || "").trim());
const docKey = p => docIsDl(p) ? DKEY() : ADMIN();
const docCanEdit = p => !!SCRIPT_URL && !!docKey(p);
function docSync(rows) {
  for (const r of rows || []) {
    if (!r || !r.posting) continue;
    if (r.doc && r.doc.name) DOCS[r.posting] = r.doc; else delete DOCS[r.posting];
  }
}
const docOf = p => DOCS[p] || null;
const docMark = p => docOf(p) ? '<button type="button" class="o-docmark" data-doc-open="' + e(p) + '" title="Открыть накладную" aria-label="Открыть накладную">' + ic("note", "s") + 'Накладная</button>' : "";
// how: "ozon" — номер правится окном «Номер ЦБ» (там же FBS); "dl" — номер из таблицы дилеров
function docBlockHtml(posting, cb, how) {
  const d = docOf(posting), can = docCanEdit(posting), pe = e(posting);
  const num = cb ? '<span class="o-cb">' + e(cb) + "</span>" : '<span class="o-cb need">Без номера</span>';
  const edit = how === "ozon" && ADMIN() ? '<button type="button" class="m-btn ghost sm" data-edit-cb="' + pe + '" data-cur-cb="' + e(cb || "") + '">' + ic("edit", "s") + (cb ? "Изменить номер" : "Указать номер") + "</button>"
    : how === "dl" ? '<small class="m-doc-hint">номер — из таблицы дилеров</small>' : "";
  const file = d ? '<div class="m-doc-file"><span class="m-doc-ic ' + (docIsPdf(d) ? "pdf" : "img") + '">' + (docIsPdf(d) ? "PDF" : "ФОТО") + "</span>" +
      '<span class="m-doc-meta"><b>' + e(d.name) + "</b><small>Прикреплено " + e(docAtText(d.at)) + " · курьер видит в своём заказе</small></span></div>" +
      '<div class="m-doc-acts"><button type="button" class="m-btn tint sm" data-doc-open="' + pe + '">Открыть</button>' +
      (can ? '<button type="button" class="m-btn ghost sm" data-doc-pick="' + pe + '">Заменить PDF</button><button type="button" class="m-btn ghost danger sm" data-doc-del="' + pe + '">Удалить</button>' : "") + "</div>"
    : can ? '<button type="button" class="m-btn tint m-doc-add" data-doc-pick="' + pe + '">' + ic("note", "s") + "Прикрепить PDF / фото</button>" +
      '<small class="m-doc-hint">PDF 1С заполнит номер, упаковки и вес. Для фото введите данные вручную. До 8 МБ.</small>'
    : '<small class="m-doc-hint">Файл не прикреплён</small>';
  return '<section class="o-box m-doc" data-docbox="' + pe + '" data-cb="' + e(cb || "") + '" data-how="' + e(how || "") + '">' +
    '<div class="o-box-h"><h3>' + ic("note", "s") + 'Документ 1С</h3></div><div class="m-doc-num">' + num + edit + "</div>" + file +
    (can ? '<input type="file" accept="application/pdf,image/*" data-doc-file="' + pe + '" hidden>' : "") + "</section>";
}
function docRedraw(posting) {
  document.querySelectorAll(".m-doc[data-docbox]").forEach(box => {
    if (box.dataset.docbox === posting) box.outerHTML = docBlockHtml(posting, box.dataset.cb, box.dataset.how);
  });
  if (typeof drawOrders === "function" && ADMIN()) try { drawOrders(); } catch {}
  try { drawDealers(); } catch {}
}
function docBusy(posting, on, text) {
  const box = [...document.querySelectorAll(".m-doc[data-docbox]")].find(b => b.dataset.docbox === posting);
  if (!box) return;
  box.classList.toggle("busy", !!on);
  box.querySelectorAll("button").forEach(b => { b.disabled = !!on; });
  let st = box.querySelector(".m-doc-st");
  if (on) { if (!st) { st = document.createElement("div"); st.className = "m-doc-st"; box.appendChild(st); } st.innerHTML = '<i></i>' + e(text || "Загружаю…"); }
  else if (st) st.remove();
}
async function inspectPacking(file) {
  try {
    const {readPacking} = await import("./packing.mjs?v=2");
    return await readPacking(file);
  } catch {
    return null;
  }
}

function packingSummary(result) {
  if (!result) return "Автозаполнение недоступно. Проверьте номер, упаковки и вес вручную.";
  if (!result.packs) return result.cb + " · состав и вес нужно проверить вручную";
  return result.cb + " · " + result.count + " уп. · " + result.kg.toLocaleString("ru-RU") + " кг"
    + (result.items.some(item => item.extra) ? " · уточните количество клея" : "");
}

function confirmPacking(row, result) {
  const old = String(row.cb || "").trim().toUpperCase();
  const mismatch = old && old !== row.posting && old !== result.cb;
  const previousCount = Array.from(String(row.packs || "").matchAll(/(\d+)\s*уп/gi))
    .reduce((sum, m) => sum + Number(m[1]), 0);
  const conflict = result.packs && row.packs && result.packs !== row.packs &&
    (previousCount !== result.count || packingWeight(row.packs) || /[A-Z]{2,6}\d{5}/i.test(row.packs));
  if (!mismatch && !conflict) return true;
  return confirm("В заказе: " + [old, row.packs].filter(Boolean).join(" · ") +
    "\nВ документе: " + [result.cb, result.packs].filter(Boolean).join(" · ") +
    "\nПрикрепить файл и заменить распознанные поля?");
}

async function docUpload(posting, file, quiet, createPacks) {
  docBusy(posting, true, "Читаю накладную…");
  let uploaded = false;
  try {
    const prep = await docPrepare(file);
    const result = quiet ? null : await inspectPacking(file);
    const row = rowOf(posting);
    if (result && row && !confirmPacking(row, result)) return false;
    docBusy(posting, true, "Загружаю накладную…");
    const key = docKey(posting);
    const out = await sheetApi({action: "upload_doc", key, posting, name: prep.name, mime: prep.mime, data: prep.data});
    uploaded = true;
    DOCS[posting] = out && out.doc ? out.doc : {name: prep.name, mime: prep.mime, at: ""};
    if (quiet) {
      // Совместимость с прежним dealer_create, который сокращал состав до первой позиции.
      if (createPacks && row && row.packs !== createPacks) {
        const updated = await sheetApi({action: "update", key, posting, data: {packs: createPacks}});
        dlPut(updated);
        if (updated.packs !== createPacks) throw new Error("Состав накладной сохранён не полностью");
      }
      return true;
    }
    if (result && row) {
      const data = {cb: result.cb};
      if (result.packs) data.packs = result.packs;
      const updated = await sheetApi({action: "update", key, posting, data});
      if (docIsDl(posting)) dlPut(updated);
      else DELIV[posting] = updated;
      if ([...document.querySelectorAll("[data-docbox]")].some(box => box.dataset.docbox === posting)) {
        if (docIsDl(posting)) openDealer(posting);
        else reopen(posting);
      }
    }
    toast("Прикреплено. " + packingSummary(result), !result?.packs);
    return true;
  } catch (err) {
    toast((uploaded ? "Файл прикреплён. Проверьте поля заказа: " : "Ошибка загрузки: ") + docErrText(err), true);
    return quiet && uploaded ? "partial" : false;
  } finally { docBusy(posting, false); docRedraw(posting); }
}

document.addEventListener("change", async ev => {
  const input = ev.target.closest?.("form[data-dcreate] input[name=docfile]");
  if (!input) return;
  const form = input.form, file = input.files[0];
  const hint = input.parentElement.querySelector("small");
  const button = form.querySelector(".m-go");
  for (const name of ["cb", "packs"]) {
    const field = form.elements[name];
    if (field.dataset.parsed === field.value) field.value = field.dataset.previous || "";
    delete field.dataset.parsed;
  }
  if (!file) {
    hint.textContent = "PDF или фото до 8 МБ";
    button.disabled = false;
    return;
  }
  button.disabled = true;
  hint.textContent = "Читаю накладную…";
  const result = await inspectPacking(file);
  if (!form.isConnected || input.files[0] !== file) return;
  button.disabled = false;
  hint.textContent = packingSummary(result);
  if (!result) return;
  const {cb, packs} = form.elements;
  if (!confirmPacking({cb: cb.value, packs: packs.value}, result)) {
    input.value = "";
    hint.textContent = "Выбор файла отменён";
    return;
  }
  for (const field of [cb, packs]) {
    if (!result[field.name]) continue;
    field.dataset.previous = field.value;
    field.value = field.dataset.parsed = result[field.name];
  }
});
async function docDelete(posting) {
  if (!confirm("Удалить прикреплённую накладную? Курьер перестанет её видеть.")) return;
  docBusy(posting, true, "Удаляю…");
  try {
    await sheetApi({action: "delete_doc", key: docKey(posting), posting});
    delete DOCS[posting];
    toast("Накладная удалена");
  } catch (err) { toast(docErrText(err), true); }
  finally { docBusy(posting, false); docRedraw(posting); }
}
document.addEventListener("click", ev => {
  const t = ev.target.closest && ev.target.closest("[data-doc-open],[data-doc-pick],[data-doc-del]");
  if (!t) return;
  ev.preventDefault(); ev.stopPropagation();
  if (t.dataset.docOpen) { docOpenFor(docKey(t.dataset.docOpen), t.dataset.docOpen, t); return; }
  if (t.dataset.docDel) { docDelete(t.dataset.docDel); return; }
  if (t.dataset.docPick) {
    const box = t.closest(".m-doc");
    const inp = box && box.querySelector("input[data-doc-file]");
    if (inp) { inp.value = ""; inp.click(); }
  }
}, true);
document.addEventListener("change", ev => {
  const inp = ev.target.closest && ev.target.closest("input[data-doc-file]");
  if (!inp || !inp.files || !inp.files[0]) return;
  docUpload(inp.dataset.docFile, inp.files[0]);
});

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
    toast(s && (s.added || s.updated || s.reassigned) ? `Из таблицы: новых ${s.added || 0}, изменено ${(s.updated || 0) + (s.reassigned || 0)}` : "Таблица дилеров сверена ✓");
  } catch (err) { toast(isOldScript(err) ? "Скрипт таблицы ещё не обновлён — установите Dealers.gs" : err.message, true); }
}

// ---------- создание заказа дилера прямо в программе (с записью в Google Таблицу дилеров) ----------
function openNewDealerSheet() {
  const iso = off => { const d = new Date(Date.now() + off * 864e5); return new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/Moscow"}).format(d); };
  const t0 = iso(0), t1 = iso(1);
  const autoDef = manyCouriers() && (AA_ON === true || DEALER_MODE());
  $("sheetPanel").innerHTML = `<div class="grab"></div>
<div class="m-sh-head"><div><div class="m-eyebrow"><span class="src dl">Дилер</span>Новый заказ</div>
<h2>Создать доставку</h2><div class="mut">Строка запишется в таблицу дилеров и сразу уйдёт курьеру</div></div>
<button type="button" class="m-x" data-close aria-label="Закрыть">${ic("x")}</button></div>
<form class="d-form" data-dcreate>
  <details class="m-more-f"><summary>${ic("note", "s")}Вставить текстом из WhatsApp / Telegram${ic("chev", "s m-chev")}</summary>
    <label><textarea name="raw_paste" rows="3" placeholder="Вставьте сообщение от дилера — адрес, телефон, дата, упаковки и наличные заполнятся сами"></textarea></label>
    <button type="button" class="m-btn tint sm" data-dparse>${ic("spark", "s")}Заполнить поля из текста</button>
  </details>
  <div class="d-row2">
    <label class="d-f"><span>Номер ЦБ / заказа</span><input name="cb" placeholder="ЦБ-1056" autocomplete="off"></label>
    <label class="d-f"><span>Упаковок</span><input name="packs" placeholder="14 уп" autocomplete="off"></label>
  </div>
  <label class="d-f m-doc-f"><span>${ic("note", "s")} Накладная ЦБ / УУЦБ — PDF или фото (необязательно)</span><input type="file" name="docfile" accept="application/pdf,image/*"><small class="m-doc-hint">PDF 1С заполнит номер, упаковки и вес. Для фото введите данные вручную. До 8 МБ.</small></label>
  <label class="d-f"><span>Адрес доставки</span><textarea name="address" rows="2" placeholder="г. Химки, ул. Молодёжная, 18" required></textarea></label>
  <div class="d-row2">
    <label class="d-f"><span>Телефон клиента</span><input name="phone" type="tel" inputmode="tel" placeholder="+7 900 000-00-00" autocomplete="off"></label>
    <label class="d-f"><span>Сумма за доставку, ₽</span><input name="price" inputmode="numeric" placeholder="3500" autocomplete="off"></label>
  </div>
  <div class="d-row2">
    ${ADMIN() ? `<label class="d-f"><span>Оплата курьеру, ₽</span><input name="delivery" inputmode="numeric" placeholder="2800" autocomplete="off"></label>` : ""}
    <label class="d-f"><span>Взять наличными, ₽</span><input name="cash" inputmode="numeric" placeholder="0 (если не нужно)" autocomplete="off"></label>
  </div>
  <div class="m-fl"><span>Когда везти</span>
    <div class="m-seg" role="group" aria-label="День доставки">
      <button type="button" data-day="${t0}" aria-pressed="true">Сегодня</button><button type="button" data-day="${t1}" aria-pressed="false">Завтра</button>
      <input name="date" type="date" value="${t0}" aria-label="Дата доставки"></div>
    <span class="slots">${DELIVERY_SLOTS.map(x => `<button type="button" data-slot="${x}" aria-pressed="false">${slotLabel(x)}</button>`).join("")}</span>
    <input name="time" placeholder="или своё время, например: до обеда" maxlength="100" aria-label="Время доставки"></div>
  ${manyCouriers() ? `<div class="d-f"><span>Кому передать</span><div data-dcpick>${courierPicker(autoDef ? "auto" : defaultCid(DL_CF), t0, {auto: true, none: true})}</div></div>` : ""}
  <details class="m-more-f"><summary>${ic("note", "s")}Разгрузка, прораб и комментарий${ic("chev", "s m-chev")}</summary>
    <label>Разгрузка<input name="unload" placeholder="Нет / Лифт, эт. 5 / Лестница" maxlength="80"></label>
    <label>Телефон прораба<input name="foreman" type="tel" placeholder="+7 900 000-00-00" maxlength="30"></label>
    <label>Комментарий курьеру<textarea name="note" rows="2" maxlength="1000" placeholder="Подъезд, пропуск, особенности"></textarea></label>
  </details>
  <div class="sdock"><button type="button" class="soft" data-close style="flex:0 0 112px">Отмена</button><button class="f1 m-go">${ic("send")}Создать и отправить</button></div>
</form>`;
  sheetShow();
  setTimeout(() => $("sheetPanel").querySelector("input[name=cb]")?.focus({preventScroll: true}), 320);
}
function refreshDealerCreateRec(f) {
  if (!f || !f.querySelector("[data-dcpick]") || typeof recommendCourier !== "function" || typeof allKnownRows !== "function") return;
  const sel = (f.querySelector("input[name=courier_id]:checked") || {}).value;
  const date = f.elements.date ? f.elements.date.value : "";
  const address = f.elements.address ? f.elements.address.value.trim() : "";
  const rec = address ? recommendCourier({address, date: dlFromIso(date)}, allKnownRows(), courierList()) : null;
  f.querySelector("[data-dcpick]").innerHTML = courierPicker(sel !== undefined ? sel : "auto", date, {auto: true, none: true, rec});
}
async function dlCreateSubmit(f) {
  if (f.querySelector(".m-go").disabled) return;
  const address = (f.elements.address.value || "").trim();
  if (!address) { toast("Укажите адрес доставки", true); f.elements.address.focus(); return; }
  const pick = f.querySelector("input[name=courier_id]:checked");
  const cid = pick ? pick.value : (manyCouriers() ? "auto" : mainCid());
  const data = {
    cb: (f.elements.cb.value || "").trim(),
    packs: (f.elements.packs.value || "").trim(),
    address,
    phone: (f.elements.phone.value || "").trim(),
    price: (f.elements.price.value || "").replace(/\D/g, ""),
    cash: (f.elements.cash.value || "").replace(/\D/g, ""),
    date: dlFromIso(f.elements.date.value),
    time: (f.elements.time.value || "").trim(),
    unload: f.elements.unload ? f.elements.unload.value.trim() : "",
    foreman: f.elements.foreman ? f.elements.foreman.value.trim() : "",
    note: f.elements.note ? f.elements.note.value.trim() : "",
    courier_id: cid,
  };
  const docFile = f.elements.docfile && f.elements.docfile.files ? f.elements.docfile.files[0] : null;
  if (docFile) { const de = docFileError(docFile, true); if (de) { toast(de, true); return; } }
  if (ADMIN() && f.elements.delivery && f.elements.delivery.value.trim()) data.delivery = f.elements.delivery.value.replace(/\D/g, "");
  const btn = f.querySelector(".m-go"), label = btn.innerHTML;
  btn.disabled = true; btn.textContent = "Создаю…";
  try {
    const out = await sheetApi({action: "dealer_create", key: DKEY(), data});
    const row = out && out.row ? out.row : out;
    if (row && row.posting) dlPut(row);
    let docOk = null;
    if (docFile && row && row.posting) {
      btn.textContent = "Загружаю накладную…";
      const createPacks = packingWeight(data.packs) ? data.packs : "";
      docOk = await docUpload(row.posting, docFile, true, createPacks);
    }
    closeSheet();
    if (docOk === "partial") {
      toast("Заказ создан, файл прикреплён. Проверьте состав и вес в карточке заказа.", true);
      return;
    }
    const who = row && isAssigned(row) ? ` → ${rowCourierName(row)}` : "";
    toast(`Заказ ${row && row.cb || ""} создан${who}${out && out.pushed ? " · пуш ушёл" : ""}${out && out.sheet_written === false ? " (таблица только чтение)" : ""}${docOk === true ? " · накладная прикреплена" : ""} ✓${docOk === false ? " Накладную прикрепите в карточке заказа" : ""}`, docOk === false);
  } catch (err) {
    btn.disabled = false; btn.innerHTML = label;
    toast(isOldScript(err) ? "Обновите Dealers.gs в скрипте таблицы" : err.message, true);
  }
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
  if (ev.target.closest?.('[data-clear-filters="dl"]')) {
    DL_CF = "all"; DL_FILTER = "work"; DL_FIND = ""; $("dFind").value = "";
    drawDealers(true); return;
  }
  const t = ev.target.closest && ev.target.closest("[data-dfilter],[data-dsend],[data-dquick],[data-dcash],[data-dstatus],[data-dcard],[data-dreload],[data-dsync],[data-dlogout],[data-dnew],[data-dparse]");
  if (!t) return;
  if (t.dataset.dfilter) { DL_FILTER = t.dataset.dfilter; drawDealers(true); return; }
  if (t.dataset.dsend) { ev.stopPropagation(); openDealer(t.dataset.dsend); setTimeout(() => document.querySelector(".d-form .m-go")?.scrollIntoView({block: "nearest", behavior: REDUCED() ? "auto" : "smooth"}), 320); return; }
  if (t.dataset.dquick) { ev.stopPropagation(); openDlQuickDate(t.dataset.dquick); return; }
  if (t.dataset.dcash) { ev.stopPropagation(); dlCash(t.dataset.dcash, !!t.dataset.undo, t); return; }
  if (t.dataset.dstatus) { dlStatus(t.dataset.p, t.dataset.dstatus, t); return; }
  if (t.hasAttribute("data-dreload")) { loadDealers(); return; }
  if (t.hasAttribute("data-dsync")) { busyBtn(t, () => dlSync(t)); return; }
  if (t.hasAttribute("data-dnew")) { openNewDealerSheet(); return; }
  if (t.hasAttribute("data-dparse")) {
    const f = t.closest("form");
    const parsed = typeof parseDealerChatText === "function" ? parseDealerChatText(f.elements.raw_paste.value) : {};
    if (parsed.cb) f.elements.cb.value = parsed.cb;
    if (parsed.packs) f.elements.packs.value = parsed.packs;
    if (parsed.address) f.elements.address.value = parsed.address;
    if (parsed.phone) f.elements.phone.value = parsed.phone;
    if (parsed.foreman && f.elements.foreman) f.elements.foreman.value = parsed.foreman;
    if (parsed.date) { f.elements.date.value = parsed.date; f.querySelectorAll("[data-day]").forEach(b => b.setAttribute("aria-pressed", b.dataset.day === parsed.date)); }
    if (parsed.time) f.elements.time.value = parsed.time;
    if (parsed.cash) f.elements.cash.value = parsed.cash;
    refreshDealerCreateRec(f);
    toast(Object.keys(parsed).length ? "Поля заполнены из текста ✓" : "Не удалось распознать поля — проверьте текст", !Object.keys(parsed).length);
    return;
  }
  if (t.hasAttribute("data-dlogout")) { if (confirm("Выйти из раздела «Дилеры» на этом устройстве?")) { store.del("dlv_dealer"); location.reload(); } return; }
  if (t.dataset.dcard && (ev.target.closest("[data-order-info]") || !ev.target.closest("a,button:not([data-dcard])"))) openDealer(t.dataset.dcard);
});
document.addEventListener("keydown", ev => {
  const c = ev.target.closest && ev.target.closest("[data-dcard]");
  if (c && (ev.key === "Enter" || ev.key === " ") && ev.target === c) { ev.preventDefault(); openDealer(c.dataset.dcard); }
});
document.addEventListener("submit", ev => {
  const f = ev.target.closest && ev.target.closest("form[data-dform], form[data-dcreate], form[data-dlquick]");
  if (!f) return;
  ev.preventDefault(); ev.stopPropagation();
  if (f.hasAttribute("data-dlquick")) dlQuickDateSubmit(f); else if (f.hasAttribute("data-dcreate")) dlCreateSubmit(f); else dlSubmit(f);
}, true);
document.addEventListener("input", ev => {
  if (ev.target.id === "dFind") { DL_FIND = ev.target.value; drawDealers(); }
  const fc = ev.target.closest && ev.target.closest("form[data-dcreate]");
  if (fc && (ev.target.name === "address" || ev.target.name === "date")) refreshDealerCreateRec(fc);
});
// пока раздел открыт — подтягиваем изменения раз в минуту (таблицу дилеров скрипт сверяет каждые 5 минут)
setInterval(() => { if (!document.hidden && document.body.dataset.view === "dealers" && DKEY()) loadDealers(true); }, 60e3);
