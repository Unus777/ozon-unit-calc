// Несколько курьеров у менеджера (и дилера): у каждого заказа ровно один курьер (courier_id).
// Выбор курьера с загрузкой на день, фильтр списков, массовое назначение, раздел «Курьеры»:
// «Сейчас» · «Выплаты» · «Архив: кто что отвёз» · «Команда» (добавить, переименовать, отключить, новая ссылка).
// Со старым скриптом таблицы всё работает как раньше: все строки — основного курьера, новые действия подсказывают обновить скрипт.
const COURIER_PAGE = "https://unus777.github.io/ozon-unit-calc/courier.html";
let CF = "all", DL_CF = "all", SEL = null, CTAB = "now", PAY_CID = "", CADMIN = false, NEWLINK = null;
let AA_ON = null;  // автораспределение новых заказов: true / false; null — старый скрипт без него
const ARCHF = {cid: "", src: "", preset: "30", from: "", to: "", q: ""};

const cById = id => courierList().find(c => c.id === id) || null;
const courierName0 = id => (cById(id) || {name: id || "—"}).name;
const cidOf = r => cidOfRow(r, courierList());
const manyCouriers = () => courierList().length > 1;
const activeCouriers = () => courierList().filter(c => c.active !== false);
const mainCid = () => (courierList().find(c => c.main) || courierList()[0] || {id: "rashad"}).id;
const isLiveRow = r => !!r && (r.status === "Новый" || r.status === "Согласован");
const fbsRow = r => (typeof isFbsSheetRow === "function" ? isFbsSheetRow(r) : isFbsSheetRowSafe(r));
const canAssign = () => !!SCRIPT_URL && (!!ADMIN() || (typeof DEALER_MODE === "function" && DEALER_MODE()));
function courierGen(name) {  // родительный: у Рашада, у Михаила, у Андрея, у Миши
  const n = String(name || "");
  if (/[йь]$/i.test(n)) return n.slice(0, -1) + "я";
  if (/[жшщчгкх]а$/i.test(n)) return n.slice(0, -1) + "и";
  if (/а$/i.test(n)) return n.slice(0, -1) + "ы";
  if (/я$/i.test(n)) return n.slice(0, -1) + "и";
  return /[бвгджзклмнпрстфхцчшщ]$/i.test(n) ? n + "а" : n;
}
function courierDat(name) {  // дательный: Рашаду, Михаилу, Андрею, Мише
  const n = String(name || "");
  if (/[йь]$/i.test(n)) return n.slice(0, -1) + "ю";
  if (/[ая]$/i.test(n)) return n.slice(0, -1) + "е";
  return /[бвгджзклмнпрстфхцчшщ]$/i.test(n) ? n + "у" : n;
}
const rowCourierName = r => { const c = r && cById(cidOf(r)); return c ? c.name : mainCourier(); };
const cAva = (c, cls = "") => `<i class="m-ava sm cc ${cls}" style="--cc:${e(c ? c.color : "#94A3B8")}">${e(String(c ? c.name : "?").slice(0, 1))}</i>`;
function cChip(r) {
  if (!manyCouriers() || !r) return "";
  const c = cById(cidOf(r));
  return c ? `<span class="c-chip" style="--cc:${e(c.color)}"><i></i>${e(c.name)}</span>` : "";
}
function defaultCid(filter = CF) {
  if (filter !== "all" && cById(filter) && cById(filter).active !== false) return filter;
  const m = cById(mainCid());
  return m && m.active !== false ? m.id : (activeCouriers()[0] || {}).id || "";
}

// ---------- загрузка курьера на день: точки и упаковки ----------
function loadOf(c, day) {
  if (ADMIN() && typeof DELIV === "object" && DELIV) {
    const l = courierLoadFrom(Object.values(DELIV), courierList())[c.id];
    return l ? courierLoadOn({load: l}, day) : null;
  }
  return courierLoadOn(c, day);
}
function loadText(c, day) {
  const l = loadOf(c, day);
  if (!l) return c.active === false ? "отключён" : "";
  const k = loadKey(day), when = !k ? "без даты" : k === todayStr() ? "сегодня" : k === dlDay(1) ? "завтра" : "на " + shortDate(k);
  return l.stops ? `${when}: ${plural(l.stops, "точка", "точки", "точек")}${l.packs ? " · " + l.packs + " уп" : ""}` : `${when}: свободен`;
}
function allKnownRows() {
  const map = {};
  if (typeof DELIV === "object" && DELIV) Object.values(DELIV).forEach(r => { if (r && r.posting) map[r.posting] = r; });
  if (Array.isArray(DROWS)) DROWS.forEach(r => { if (r && r.posting && !map[r.posting]) map[r.posting] = r; });
  return Object.values(map);
}
function courierPicker(sel, day, opts = {}) {
  const list = activeCouriers().slice();
  const keep = opts.cur && cById(opts.cur);
  if (keep && keep.active === false) list.push(keep);
  const rec = opts.rec || null;
  const auto = opts.auto ? `<label class="c-opt c-opt-auto"><input type="radio" name="courier_id" value="auto"${sel === "auto" ? " checked" : ""}>` +
    `<span class="c-opt-in"><i class="m-ava sm cc c-ava-auto" aria-hidden="true">${ic("spark", "s")}</i><span class="c-opt-t"><b>Авто</b><small>по маршруту и загрузке</small></span><span class="c-opt-ok">${ic("check", "s")}</span></span></label>` : "";
  return `<div class="c-pick" role="radiogroup" aria-label="Курьер" data-cpick>${auto}${list.map(c => `<label class="c-opt" style="--cc:${e(c.color)}">` +
    `<input type="radio" name="courier_id" value="${e(c.id)}"${c.id === sel ? " checked" : ""}${c.active === false ? " disabled" : ""}>` +
    `<span class="c-opt-in">${cAva(c)}<span class="c-opt-t"><b>${e(c.name)}${c.id === opts.cur ? ' <small class="c-now">сейчас</small>' : ""}${rec && rec.cid === c.id ? ` <small class="c-rec">${e(rec.label)}</small>` : ""}</b><small data-cload="${e(c.id)}">${e(loadText(c, day))}</small></span><span class="c-opt-ok">${ic("check", "s")}</span></span></label>`).join("")}` +
    `${opts.none ? `<label class="c-opt none"><input type="radio" name="courier_id" value=""${!sel ? " checked" : ""}><span class="c-opt-in">${cAva(null)}<span class="c-opt-t"><b>Без курьера</b><small>снять назначение</small></span><span class="c-opt-ok">${ic("check", "s")}</span></span></label>` : ""}</div>`;
}
function refreshLoads(f) {
  if (!f || !f.querySelector("[data-cpick]")) return;
  const day = f.elements.date ? f.elements.date.value : "";
  f.querySelectorAll("[data-cload]").forEach(x => { const c = cById(x.dataset.cload); if (c) x.textContent = loadText(c, day); });
}
document.addEventListener("input", ev => { if (ev.target && ev.target.name === "date") refreshLoads(ev.target.form); });
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-day]");
  if (b) { const f = b.closest("form"); requestAnimationFrame(() => refreshLoads(f)); }
});

// ---------- фильтр «чьи заказы» и режим выбора ----------
// Один формат поиска для магазинов и дилеров. Номера сравниваем внутри поля,
// чтобы конец ЦБ и начало отправления не образовали ложное совпадение.
function orderMatcher(query) {
  const clean = s => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^а-яa-z0-9]+/g, " ").trim();
  const terms = clean(query).split(" ").filter(Boolean);
  const compact = terms.join("");
  const number = /^(?:уу)?цб\d+$|^\d+$/.test(compact);
  const phoneKey = s => s.replace(/\D/g, "").replace(/^[78](?=\d{10}$)/, "");
  return (r = {}, p = {}) => {
    if (!terms.length) return !query.trim();
    const a = p.customer?.address || {};
    const ids = [r.cb, r.posting, p.posting_number, p.order_number].map(s => clean(s).replace(/ /g, ""));
    const phones = [r.phone, p.customer?.phone].map(s => phoneKey(String(s || "")));
    if (number && (ids.some(id => id.includes(compact)) || (/^\d+$/.test(compact) && phones.some(ph => ph.includes(phoneKey(compact)))))) return true;
    const fields = [r.address, a.address_tail, a.city, p.customer?.name, r.courier,
      deliveryDetails(r.comment).note, r.packs, ...(p.products || []).flatMap(x => [x.offer_id, x.name])];
    if (number) return fields.some(field => clean(field).replace(/ /g, "").includes(compact));
    const text = clean(fields.join(" "));
    return terms.every(t => text.includes(t) || ids.some(id => id.includes(t)) || phones.some(ph => ph.includes(t)));
  };
}
function validCourierFilter(id) {
  return manyCouriers() && id !== "all" && cById(id) ? id : "all";
}
function courierBar(scope, rows) {
  if (!manyCouriers()) return "";
  const selected = scope === "dl" ? DL_CF : CF;
  const ids = rows.map(r => r && isAssigned(r) ? cidOf(r) : "");
  const n = id => ids.filter(x => x === id).length;
  const chips = [`<button type="button" role="tab" data-cf="all" aria-selected="${selected === "all"}">Все<em>${rows.length}</em></button>`]
    .concat(courierList().filter(c => c.active !== false || selected === c.id || n(c.id)).map(c => `<button type="button" role="tab" data-cf="${e(c.id)}" aria-selected="${selected === c.id}" style="--cc:${e(c.color)}"><i></i>${e(c.name)}<em>${n(c.id)}</em></button>`));
  return `<div class="c-bar" data-courier-scope="${scope}"><div><small class="m-hint">Курьер</small><div class="c-fchips" role="tablist" aria-label="Курьер">${chips.join("")}</div></div>` +
    `${canAssign() ? `<button type="button" class="m-btn ${SEL ? "tint" : "ghost"} sm c-selbtn" data-selmode aria-pressed="${!!SEL}">${ic("select", "s")}${SEL ? "Готово" : "Выбрать"}</button>` : ""}</div>`;
}
function resetFilterButton(scope) {
  return `<button type="button" class="m-btn ghost sm filter-clear" data-clear-filters="${scope}">${ic("x", "s")}Сбросить фильтры</button>`;
}
const cfPassRow = (r, filter = CF) => filter === "all" || (!!r && isAssigned(r) && cidOf(r) === filter);
const cfPass = ([p]) => cfPassRow(DELIV[p.posting_number]);
function rowOf(posting) { return (typeof DELIV === "object" && DELIV && DELIV[posting]) || DROWS.find(x => x.posting === posting) || null; }
function selKeyOf(card) {
  if (card.dataset.dcard) return card.dataset.dcard;
  const p = ORDERS[+card.dataset.card];
  return p && p.posting_number;
}
function selable(posting) {
  const r = rowOf(posting);
  return isLiveRow(r) && !fbsRow(r) && (!!ADMIN() || isDealerRow(r));
}
function selPaint() {
  document.body.classList.toggle("sel-mode", !!SEL);
  document.querySelectorAll(".o-card[data-card], .o-card[data-dcard]").forEach(card => {
    const k = selKeyOf(card);
    card.classList.toggle("sel-no", !!SEL && !selable(k));
    card.classList.toggle("sel-on", !!SEL && SEL.has(k));
  });
  let bar = document.getElementById("selBar");
  if (!SEL) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "selBar"; bar.className = "c-selbar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Выбранные заказы");
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<span class="c-sel-n">${SEL.size ? `<b>${SEL.size}</b> ${plural(SEL.size, "заказ", "заказа", "заказов").replace(/^\d+\s*/, "")}` : "Отметьте заказы"}</span>` +
    `<button type="button" class="m-btn ghost sm" data-selall>Все видимые</button>` +
    `<button type="button" class="m-btn pri sm" data-selgo${SEL.size ? "" : " disabled"}>${ic("send", "s")}Назначить</button>` +
    `<button type="button" class="m-x" data-selmode aria-label="Отменить выбор">${ic("x")}</button>`;
}
document.addEventListener("click", ev => {  // в режиме выбора тап по карточке отмечает её, а не открывает
  if (!SEL) return;
  const card = ev.target.closest && ev.target.closest(".o-card[data-card], .o-card[data-dcard]");
  if (!card) return;
  ev.preventDefault(); ev.stopPropagation();
  const k = selKeyOf(card);
  if (!selable(k)) { toast("Этот заказ не переназначить: он доставлен, отменён, ещё не у курьера или это FBS", true); return; }
  if (SEL.has(k)) SEL.delete(k); else SEL.add(k);
  selPaint();
}, true);
document.addEventListener("click", ev => {
  const t = ev.target.closest && ev.target.closest("[data-cf], [data-selmode], [data-selall], [data-selgo], [data-reassign], [data-ctab]");
  if (!t) return;
  if (t.dataset.cf) {
    if (t.closest('[data-courier-scope="dl"]')) { DL_CF = t.dataset.cf; drawDealers(true); }
    else { CF = t.dataset.cf; drawOrders(true); }
    return;
  }
  if (t.hasAttribute("data-selmode")) { SEL = SEL ? null : new Set(); redrawLists(); return; }
  if (t.hasAttribute("data-selall")) {
    document.querySelectorAll(".o-card[data-card], .o-card[data-dcard]").forEach(card => {
      if (!card.getClientRects().length) return;
      const k = selKeyOf(card);
      if (k && selable(k)) SEL.add(k);
    });
    selPaint(); return;
  }
  if (t.hasAttribute("data-selgo")) { if (SEL && SEL.size) openAssignSheet([...SEL]); return; }
  if (t.dataset.reassign) { openAssignSheet([t.dataset.reassign]); return; }
  if (t.dataset.ctab) { CTAB = t.dataset.ctab; drawCourier(); if (CTAB === "pay") drawReport(); }
});
function redrawLists() {
  if (ADMIN() && typeof ORDERS !== "undefined" && ORDERS.length && typeof drawOrders === "function") drawOrders();
  if (typeof drawDealers === "function" && DL_LOADED) drawDealers();
  selPaint();
}

// ---------- назначить / переназначить (одному или пачкой) ----------
function openAssignSheet(postings) {
  const rows = postings.map(rowOf).filter(Boolean);
  if (!rows.length) return;
  if (!courierList().some(c => c.active !== false)) { toast("Нет активных курьеров", true); return; }
  const cids = [...new Set(rows.map(r => isAssigned(r) ? cidOf(r) : ""))], cur = cids.length === 1 ? cids[0] : "";
  const dates = [...new Set(rows.map(r => r.date || ""))], day = dates.length === 1 ? dates[0] : "";
  const allDl = rows.every(isDealerRow), one = rows.length === 1 ? rows[0] : null;
  const rec = one && typeof recommendCourier === "function" ? recommendCourier(one, allKnownRows(), courierList()) : null;
  const names = rows.slice(0, 4).map(r => r.cb || r.posting).join(", ") + (rows.length > 4 ? ` и ещё ${rows.length - 4}` : "");
  $("sheetPanel").innerHTML = `<div class="grab"></div>
<div class="m-sh-head"><div><div class="m-eyebrow">${ic("swap", "s")}${one ? "Курьер заказа" : "Назначить курьера"}</div>
<h2>${one ? e((one.cb || one.posting) + " · " + addrParts(one.address || "")[0]) : e(plural(rows.length, "заказ", "заказа", "заказов"))}</h2>
<div class="mut">${one ? (cur ? "Сейчас везёт " + e(courierName0(cur)) : "Курьер не назначен") : e(names)}</div></div>
<button type="button" class="m-x" data-close aria-label="Закрыть">${ic("x")}</button></div>
<form class="c-assign" data-assign="${e(postings.join(","))}">
  <div class="m-fl"><span>Кому${day ? " · загрузка " + e(loadKey(day) === todayStr() ? "на сегодня" : "на " + shortDate(loadKey(day))) : ""}</span>${courierPicker(cur ? (activeCouriers().find(c => c.id !== cur) || {}).id || cur : (rec ? rec.cid : defaultCid()), day, {cur, rec, auto: true, none: allDl && !!cur})}</div>
  <p class="m-hint">${ic("bell", "s")}Новый курьер получит уведомление о новом заказе. У прежнего заказ пропадёт из списка. Выбор менеджера фиксируется замком «вручную»; «Авто» — по маршруту и загрузке; «Без курьера» снимает замок.</p>
  <div class="sdock"><button type="button" class="soft" data-close style="flex:0 0 112px">Отмена</button><button class="f1 m-go">${ic("send")}Назначить</button></div>
</form>`;
  sheetShow();
}
function expectOf(postings) {  // что видел менеджер: версия строки и её курьер — сервер сверит под блокировкой
  const ex = {};
  postings.forEach(p => { const r = rowOf(p); if (r && r.ver != null && r.ver !== "") ex[p] = {ver: r.ver, cid: r.courier_id || ""}; });
  return ex;
}
function applyRow(row) {
  if (!row || !row.posting) return;
  if (ADMIN() && typeof DELIV === "object") DELIV[row.posting] = Object.assign({}, DELIV[row.posting] || {}, row);
  const i = DROWS.findIndex(x => x.posting === row.posting);
  if (i >= 0) DROWS[i] = Object.assign({}, DROWS[i], row);
}
document.addEventListener("submit", async ev => {
  const f = ev.target.closest && ev.target.closest("form[data-assign]");
  if (!f) return;
  ev.preventDefault();
  const postings = f.dataset.assign.split(",").filter(Boolean), pick = f.querySelector("input[name=courier_id]:checked");
  if (!pick) { toast("Выберите курьера", true); return; }
  const cid = pick.value, btn = f.querySelector(".m-go"), label = btn.innerHTML;
  btn.disabled = true; btn.textContent = "Назначаю…";
  try {
    const out = await sheetApi({action: "assign", key: ADMIN() || DKEY(), postings, courier_id: cid, expect: expectOf(postings), data: {}});
    (out.rows || []).forEach(applyRow);
    const errs = out.errors || [];
    if (errs.length) {
      toast(errs.length === postings.length ? errs[0].error : `Назначено ${(out.rows || []).length}, не вышло ${errs.length}: ${errs[0].error}`, true);
      btn.disabled = false; btn.innerHTML = label;
      if (SEL) errs.forEach(x => SEL.delete(x.posting));
      if (!(out.rows || []).length) return;
    } else {
      const r0 = (out.rows || [])[0];
      toast(cid === "auto" ? `Распределено${r0 && r0.auto_why ? ": " + r0.auto_why : ""}${out.pushed ? " · уведомление ушло" : ""} ✓`
        : cid ? `Теперь у ${courierGen(courierName0(cid))}${out.pushed ? " · уведомление ушло" : ""} ✓` : "Курьер снят ✓");
      SEL = null;
      closeSheet();
    }
    redrawLists();
    if (document.body.dataset.view === "courier") drawCourier();
    if (typeof dealerBadge === "function") dealerBadge();
  } catch (err) {
    btn.disabled = false; btn.innerHTML = label;
    toast(isOldScript(err) ? "Скрипт таблицы ещё старый — установите Couriers.gs, чтобы назначать курьеров" : err.message, true);
  }
});
// Метка «авто» / «вручную»: как был назначен курьер (видит только менеджер)
const autoTag = d => ` <small class="c-auto-tag" title="Назначен автоматически${d.auto_why ? ": " + e(d.auto_why) : ""}">авто</small>`;
const manualTag = d => ` <small class="c-lock-tag" title="${e((d && d.manual_why) || "Выбран менеджером")} — автораспределение не перенесёт">${ic("lock", "s")}${d && /таблиц/.test(d.manual_why || "") ? "таблица" : "вручную"}</small>`;
// Строка «Курьер» в карточке заказа
function courierRowHtml(d) {
  if (!d || !ADMIN() || !SCRIPT_URL || !manyCouriers()) return "";
  const c = isAssigned(d) ? cById(cidOf(d)) : null, live = isLiveRow(d), tr = live ? transferOf(d) : null;
  return `<div class="c-row" style="--cc:${e(c ? c.color : "#94A3B8")}">${cAva(c)}<div class="grow"><span>${live ? "Везёт" : d.status === "Доставлен" ? "Доставил" : "Курьер"}</span><b>${e(c ? c.name : "Не назначен")}${c && d.auto ? autoTag(d) : c && d.manual ? manualTag(d) : ""}</b>${tr ? `<small class="c-tr-note">${ic("swap", "s")}просит передать: ${e(tr.reason)}${tr.note ? " — " + e(tr.note) : ""}</small>` : ""}</div>` +
    `${live && !fbsRow(d) ? `<button type="button" class="m-btn tint sm" data-reassign="${e(d.posting)}">${ic("swap", "s")}Сменить</button>` : ""}</div>`;
}

// ---------- Запросы курьеров на передачу заказа ----------
function transferRequests(scope = "all") {
  if (!canAssign()) return [];
  const rows = scope === "dl" ? (Array.isArray(DROWS) ? DROWS : [])
    : scope === "oz" ? Object.values(DELIV || {}).filter(r => r && !isDealerRow(r))
    : allKnownRows();
  return rows.filter(r => r && isLiveRow(r) && !fbsRow(r) && isAssigned(r) && !!transferOf(r));
}
function transferCardHtml(r) {
  const tr = transferOf(r), curC = cById(cidOf(r)), others = activeCouriers().filter(c => c.id !== (curC && curC.id));
  const [area, rest] = addrParts(r.address || "Адрес не указан");
  const isDl = isDealerRow(r);
  const passBtn = others.length === 1
    ? `<button type="button" class="m-btn pri sm" data-tr-pass="${e(r.posting)}" data-to="${e(others[0].id)}">${ic("send", "s")}Передать ${e(courierDat(others[0].name))}</button>`
    : others.length > 1 ? `<button type="button" class="m-btn pri sm" data-reassign="${e(r.posting)}">${ic("swap", "s")}Выбрать курьера</button>` : "";
  const rateBtn = ADMIN() ? `<button type="button" class="m-btn tint sm" data-tr-rate="${e(r.posting)}">${ic("cash", "s")}Ставка…</button>` : "";
  return `<article class="o-card rt-card">
    <header class="o-card-h">${isDl ? '<span class="src dl">Дилер</span>' : ""}<span class="o-cb">${e(r.cb || r.posting)}</span><span class="o-pill amber">${ic("swap", "s")}Запрос от ${e(curC ? courierGen(curC.name) : "курьера")}</span>${tr.at ? `<span class="o-when">${ic("clock", "s")}${e(tr.at)}</span>` : ""}</header>
    <div class="o-addr"><b>${e(area)}</b>${rest ? `<span>${e(rest)}</span>` : ""}</div>
    <div class="o-meta"><span>${ic("box", "s")}${e(r.packs || "—")}</span>${ADMIN() && num(r.pay) ? `<span>${ic("cash", "s")}Ставка: ${rub(num(r.pay))}</span>` : ""}</div>
    <p class="rt-note">${ic("alert", "s")}<b>${e(tr.reason)}</b>${tr.note ? " — " + e(tr.note) : ""}</p>
    <div class="o-act rt-act">${passBtn}${rateBtn}<button type="button" class="m-btn ghost danger sm" data-tr-decline="${e(r.posting)}">${ic("x", "s")}Отклонить</button></div>
  </article>`;
}
function transferSection(scope = "all", include = () => true) {
  const list = transferRequests(scope).filter(include);
  if (!list.length) return "";
  return `<section class="o-sec s-tr"><h2 class="o-sh">${ic("swap", "s")}<span>Запросы курьеров на передачу</span><em>${list.length}</em></h2><div class="o-cards">${list.map(transferCardHtml).join("")}</div></section>`;
}
document.addEventListener("click", async ev => {
  const b = ev.target.closest && ev.target.closest("[data-tr-pass], [data-tr-rate], [data-tr-decline]");
  if (!b) return;
  ev.preventDefault(); ev.stopPropagation();
  const posting = b.dataset.trPass || b.dataset.trRate || b.dataset.trDecline;
  const r = rowOf(posting);
  if (!r) return;
  if (b.dataset.trPass) {
    const toCid = b.dataset.to, toName = courierName0(toCid);
    if (!confirm(`Одобрить передачу ${r.cb || posting} ${courierDat(toName)}?\n\n${toName} сразу получит уведомление о новом заказе.`)) return;
    b.disabled = true;
    try {
      const out = await sheetApi({action: "assign", key: ADMIN() || DKEY(), postings: [posting], courier_id: toCid, expect: expectOf([posting]), data: {}});
      (out.rows || []).forEach(applyRow);
      if ((out.errors || []).length) throw new Error(out.errors[0].error);
      toast(`Передано ${courierDat(toName)}${out.pushed ? " · уведомление ушло" : ""} ✓`);
      redrawLists();
      if (document.body.dataset.view === "courier") drawCourier();
      if (typeof dealerBadge === "function") dealerBadge();
    } catch (err) { toast(err.message, true); b.disabled = false; }
    return;
  }
  if (b.dataset.trRate) {
    const curPay = Math.round(num(r.delivery) || num(r.pay) || 0);
    const val = prompt(`Новая ставка за доставку ${r.cb || posting}, ₽ (сейчас ${curPay} ₽).\nЗаказ останется у ${courierGen(rowCourierName(r))}, курьер получит уведомление:`, curPay ? String(curPay) : "");
    if (val === null) return;
    const clean = String(val).replace(/\D/g, "");
    if (!clean) { toast("Укажите сумму в рублях", true); return; }
    b.disabled = true;
    try {
      const out = await sheetApi({action: "transfer_resolve", key: ADMIN(), posting, data: {decision: "rate", delivery: clean}});
      if (out && out.row) applyRow(out.row);
      toast(`Ставка обновлена: ${rub(clean)} ✓`);
      redrawLists();
      if (document.body.dataset.view === "courier") drawCourier();
    } catch (err) { toast(isOldScript(err) ? "Обновите Couriers.gs в таблице" : err.message, true); b.disabled = false; }
    return;
  }
  if (b.dataset.trDecline) {
    if (!confirm(`Отклонить запрос на передачу ${r.cb || posting}? Заказ останется у ${courierGen(rowCourierName(r))}.`)) return;
    b.disabled = true;
    try {
      const out = await sheetApi({action: "transfer_resolve", key: ADMIN() || DKEY(), posting, data: {decision: "decline"}});
      if (out && out.row) applyRow(out.row);
      toast("Запрос отклонён ✓");
      redrawLists();
      if (document.body.dataset.view === "courier") drawCourier();
    } catch (err) { toast(isOldScript(err) ? "Обновите Couriers.gs в таблице" : err.message, true); b.disabled = false; }
  }
});

// ---------- раздел «Курьеры» ----------
const CTABS = [["now", "Сейчас", "truck"], ["pay", "Выплаты", "cash"], ["arch", "Архив", "orders"], ["team", "Команда", "team"]];
function drawCourier() {
  const el = $("rashadCard");
  if (!el) return;
  if (!(ADMIN() && SCRIPT_URL)) {
    if ($("cTabs")) $("cTabs").innerHTML = "";
    ["report", "cArch", "cTeam"].forEach(id => { if ($(id)) $(id).hidden = true; });
    el.hidden = false;
    el.innerHTML = `<div class="m-empty"><div class="m-empty-ic">${ic("link")}</div><b>Таблица доставок не подключена</b><p>Вставьте ссылку доступа в настройках.</p><button type="button" class="m-btn tint" data-view="settings">Открыть настройки</button></div>`;
    return;
  }
  if ($("cTabs")) $("cTabs").innerHTML = `<div class="c-tabs" role="tablist" aria-label="Курьеры">${CTABS.map(([k, t, i]) => `<button type="button" role="tab" data-ctab="${k}" aria-selected="${CTAB === k}">${ic(i, "s")}${t}</button>`).join("")}</div>`;
  [["now", "rashadCard"], ["pay", "report"], ["arch", "cArch"], ["team", "cTeam"]].forEach(([k, id]) => { if ($(id)) $(id).hidden = CTAB !== k; });
  if (CTAB === "now") el.innerHTML = transferSection("all") + nowHtml();
  if (CTAB === "pay") drawReport();
  if (CTAB === "arch") drawArchive();
  if (CTAB === "team") drawTeam();
}
function courierStats(c) {
  const today = todayStr();
  const rows = Object.values(DELIV || {}).filter(r => r && !fbsRow(r) && cidOf(r) === c.id && isAssigned(r));
  const s = {active: 0, accepted: 0, agreed: 0, enroute: 0, onsite: 0, doneToday: 0, kg: 0, dl: 0, cash: 0};
  for (const r of rows) {
    if (r.status === "Доставлен" && String(r.delivered_at || "").includes(today.slice(0, 5))) s.doneToday++;
    if (r.status === "Доставлен") { const k = dealerCash(r); if (k && !k.done) s.cash += k.sum; }
    if (!isLiveRow(r)) continue;
    const p = (ORDERS || []).find(x => x.posting_number === r.posting);
    if (p && (p.status === "cancelled" || p.status === "delivered")) continue;
    s.active++;
    if (isDealerRow(r)) s.dl++;
    if (p) s.kg += orderKg(p);
    const n = courierNotes(r.courier_comment);
    if (isAccepted(r)) s.accepted++;
    if (agreementOf(r)) s.agreed++;
    if (n.enroute && !n.onsite) s.enroute++;
    if (n.onsite) s.onsite++;
  }
  return s;
}
function nowHtml() {
  const list = courierList().filter(c => c.active !== false || courierStats(c).active);
  const stat = (v, t) => `<div><b>${v}</b><span>${t}</span></div>`;
  const cards = list.map((c, n) => {
    const w = whereOf(c.id) || {}, latest = w.latest, on = isOnline(latest), s = courierStats(c);
    const fr = geoFresh(latest, Date.now()), act = courierActivity(Object.values(DELIV || {}), c.id, courierList(), todayStr());
    const total = s.active + s.doneToday, pct = total ? s.doneToday / total : 0;
    const batt = latest && latest.battery != null ? Math.round(latest.battery * 100) : null;
    return `<section class="m-card m-rashad c-card" style="--cc:${e(c.color)};--i:${n}">
    <div class="m-rh"><span class="m-ava cc ${on ? "on" : ""}">${e(c.name.slice(0, 1))}</span><div class="grow"><b>${e(c.name)}${c.active === false ? ' <small class="c-off">отключён</small>' : ""}</b><span class="gf-line gf-${fr.level}${on ? " m-on" : ""}">${geoDotHtml(fr.level)}${e(fr.stamp)}${latest && latest.acc != null ? " · ±" + e(latest.acc) + " м" : ""}</span><span class="gf-act ${act.kind}">${e(act.text)}</span></div>
    ${batt != null ? `<span class="m-batt ${batt < 20 ? "low" : ""}" title="Заряд телефона"><i style="--b:${batt}"></i>${batt}%</span>` : ""}</div>
    <div class="m-prog"><div class="m-prog-h"><span>Сегодня</span><b>${s.doneToday} из ${total} доставлено</b></div><div class="m-bar"><i style="--p:${pct}"></i></div></div>
    <div class="m-rstats">${stat(s.accepted, "принял")}${stat(s.agreed, "согласовал")}${stat(s.enroute, "в пути")}${stat(s.onsite, "на месте")}${stat(kgText(s.kg).replace("~", ""), "в машине")}</div>
    ${s.dl || s.cash ? `<div class="c-extra">${s.dl ? `<span><span class="src dl">Дилеры</span>${s.dl} в работе</span>` : ""}${s.cash ? `<span>${ic("cash", "s")}наличные к сдаче <b>${rub(s.cash)}</b></span>` : ""}</div>` : ""}
    <div class="m-ract"><button type="button" class="m-btn tint" data-cmap="${e(c.id)}">${ic("map")}На карте</button>
    <a class="m-btn ghost" href="courier.html?admin=1${c.main ? "" : "&c=" + encodeURIComponent(c.id)}" target="_blank" rel="noopener">${ic("truck")}Экран ${e(courierGen(c.name))}</a></div>
  </section>`;
  }).join("");
  return `<div class="c-grid${list.length > 1 ? " many" : ""}">${cards}</div>${boardHtml()}`;
}
function boardHtml() {  // заказы в работе по курьерам, с текущим этапом
  const groups = courierList().map(c => ({c, items: (ORDERS || []).map((p, i) => [p, i]).filter(([p]) => !isFbs(p) && otabCategory(p) === "courier" && cidOf(DELIV[p.posting_number]) === c.id)
    .map(([p, i]) => [p, i, flowOf(p)]).sort((a, b) => b[2].cur - a[2].cur)})).filter(g => g.items.length);
  return groups.map(g => `<section class="m-card m-board" style="--cc:${e(g.c.color)}"><div class="m-card-h"><h2>${manyCouriers() ? `<i class="m-cdot"></i>` : ""}Сейчас у ${e(courierGen(g.c.name))} <em>${g.items.length}</em></h2></div><ul>${g.items.map(([p, i, f]) => {
    const d = DELIV[p.posting_number];
    return `<li><button type="button" class="m-brow k-${f.now.k}" data-board="${i}"><span class="m-brow-ic">${ic(f.now.icon, "s")}</span>` +
      `<span class="m-brow-t"><b>${e(d && d.cb ? d.cb : "Без ЦБ")} · ${e(addrParts((d && d.address) || "")[0])}</b><small>${e(fmtLine(p))}</small></span>` +
      `<span class="m-brow-s"><b>${e(f.now.label)}</b><small>${e(f.now.when || "")}</small></span><span class="m-brow-bar"><i style="--p:${f.cur / 6}"></i></span></button></li>`;
  }).join("")}</ul></section>`).join("");
}
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-cmap]");
  if (!b) return;
  MAPF = manyCouriers() ? b.dataset.cmap : "all";
  OMAP_KEY = "";
  setView("map");
  drawCouriersLive();
});

// ---------- выплаты по курьеру ----------
const dmyIso = s => { const m = /^(\d\d)\.(\d\d)\.(\d{4})/.exec(String(s || "")); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
function paidPeriods(cid) {
  return (Array.isArray(PAYS) ? paysOfCid(PAYS, cid, courierList()) : []).filter(p => p.from || p.to).map(p => [dmyIso(p.from) || "0000", dmyIso(p.to) || "9999"]);
}
function payoutsHtml() {
  if (PAYS_ERR) return `<section class="m-card m-errcard" role="alert"><div class="m-empty-ic red">${ic("alert")}</div><b>Не удалось загрузить выплаты</b>
    <p>Таблица сейчас не ответила. Суммы не показываем, чтобы не перепутать начисленное с остатком к оплате.</p>
    <button type="button" class="m-btn pri" data-pay-retry>${ic("refresh")}Повторить</button></section>`;
  const list = courierList();
  if (!cById(PAY_CID)) PAY_CID = mainCid();
  const c = cById(PAY_CID), name = c ? c.name : mainCourier();
  const rows = rowsOfCid(Object.values(DELIV || {}), PAY_CID, list);
  const rep = deliveryReport(rows, paysOfCid(PAYS, PAY_CID, list));
  const left = rep.hasPayments ? rep.left : rep.done.pay;
  const today = new Date().toISOString().slice(0, 10);
  const per = p => p.from || p.to ? ` · за ${e(String(p.from || "…").slice(0, 5))}–${e(String(p.to || "…").slice(0, 5))}` : "";
  const pays = [...rep.payments].reverse().map(p => `<li><div><b>${rub(num(p.amount))}</b><small>${e(p.date)}${per(p)}${payCommentText(p) ? " · " + e(payCommentText(p)) : ""}</small></div>` +
    `${p.id ? `<button type="button" class="m-del" data-unpay="${e(p.id)}" aria-label="Удалить выплату">${ic("x", "s")}</button>` : ""}</li>`).join("");
  const months = rep.months.map(m => `<li><div><b>${e(m.label)}</b><small>${plural(m.n, "доставка", "доставки", "доставок")} · доставка ${rub(m.delivery)} · подъём ${rub(m.lift)}</small></div><b>${rub(m.pay)}</b></li>`).join("");
  const tabs = list.length > 1 ? `<div class="m-chips d-ctabs c-ptabs" role="tablist" aria-label="Курьер">${list.map(x => `<button type="button" role="tab" aria-selected="${x.id === PAY_CID}" data-payc="${e(x.id)}" style="--cc:${e(x.color)}">${cAva(x)}${e(x.name)}</button>`).join("")}</div>` : "";
  const cash = rep.cash && rep.cash.n ? `<div class="d-cashdue"><div class="d-cd-h">${ic("cash")}<div><span>Наличные к сдаче</span><b class="num">${rub(rep.cash.due)}</b></div></div>
    <ul class="m-rows">${rep.cash.rows.map(r => `<li><div><b>${e(r.cb)}</b><small>${e(shortDate(r.date || ""))} · ${e(addrParts(r.address || "")[0])}</small></div><b class="num">${rub(dealerCash(r).sum)}</b><button type="button" class="m-btn ok sm" data-dcash="${e(r.posting)}">${ic("check")}Сдал</button></li>`).join("")}</ul></div>` : "";
  return `${tabs}<section class="m-card m-payouts" style="--cc:${e(c ? c.color : "#3B63F0")}">
    <div class="m-card-h"><h2>Выплаты ${e(courierDat(name))}</h2>${rep.active.n ? `<span class="mut">в работе ${rub(rep.active.pay)}</span>` : ""}</div>
    <div class="m-money3">
      <div><span>Начислено</span><b class="money" data-count="${Math.round(rep.done.pay)}"><span>${money(rep.done.pay)}</span><small>₽</small></b></div>
      <div><span>Выплачено</span><b class="money" data-count="${Math.round(rep.paid)}"><span>${money(rep.paid)}</span><small>₽</small></b></div>
      <div class="hl ${left < 0 ? "neg" : ""}"><span>${left < 0 ? "Переплата" : "Осталось"}</span><b class="money" data-count="${Math.round(Math.abs(left))}"><span>${money(left)}</span><small>₽</small></b></div>
    </div>
    <div class="d-split"><div><span class="src oz">Ozon</span><b class="num">${rub(rep.ozon.pay)}</b><small>${plural(rep.ozon.n, "доставка", "доставки", "доставок")}</small></div>
      <div><span class="src dl">Дилеры</span><b class="num">${rub(rep.dealers.pay)}</b><small>${plural(rep.dealers.n, "доставка", "доставки", "доставок")}</small></div></div>
    ${cash}
    ${rep.hasPayments ? `<form class="m-payform c-payform" data-pay>
      <input type="hidden" name="courier_id" value="${e(PAY_CID)}">
      <div class="c-period"><span>За период</span><input name="from" type="date" aria-label="Период с"><i>—</i><input name="to" type="date" aria-label="Период по">
        <button type="button" class="m-btn ghost sm" data-paycalc>${ic("calc", "s")}Посчитать</button></div>
      <p class="mut c-calcres" data-paycalcres hidden></p>
      <input name="amount" inputmode="numeric" placeholder="Сумма, ₽" aria-label="Сумма выплаты" required>
      <input name="date" type="date" value="${today}" aria-label="Дата выплаты">
      <input name="comment" placeholder="Комментарий, например «наличные»" aria-label="Комментарий">
      <button class="m-btn pri">${ic("check")}Записать выплату</button></form>
      <h3 class="m-sub">История выплат</h3>${pays ? `<ul class="m-rows">${pays}</ul>` : '<p class="mut">Выплат пока не записано</p>'}`
      : '<p class="mut">Чтобы учитывать выплаты, обновите скрипт таблицы.</p>'}
    ${months ? `<details class="m-months"><summary>${ic("cal", "s")}По месяцам${ic("chev", "s m-chev")}</summary><ul class="m-rows">${months}</ul></details>` : ""}
  </section>`;
}
function periodItems(cid, from, to) {
  return archiveRows(Object.values(DELIV || {}), courierList(), {cid, from, to});
}
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-payc], [data-paycalc]");
  if (!b) return;
  if (b.dataset.payc) { PAY_CID = b.dataset.payc; drawReport(); return; }
  const f = b.closest("form"), from = f.elements.from.value, to = f.elements.to.value;
  if (!from && !to) { toast("Укажите период", true); return; }
  const items = periodItems(f.elements.courier_id.value, from, to), t = archiveTotals(items);
  f.elements.amount.value = Math.round(t.pay) || "";
  const res = f.querySelector("[data-paycalcres]");
  res.hidden = false;
  res.textContent = `${plural(t.n, "доставка", "доставки", "доставок")} за период: ${rub(t.pay)} (Ozon ${t.oz}, дилеры ${t.dl})`;
});
function drawReport() {
  if (!$("report")) return;
  const open = !!document.querySelector("#report details[open]");
  $("report").innerHTML = ADMIN() && SCRIPT_URL ? payoutsHtml() : "";
  if (open) document.querySelector("#report details")?.setAttribute("open", "");
  tickCount($("report"));
}
document.addEventListener("submit", async ev => {
  const f = ev.target.closest && ev.target.closest("#report form[data-pay]");
  if (!f) return;
  ev.preventDefault();
  const btn = f.querySelector("button:not([type=button])");
  btn.disabled = true;
  try {
    const d = f.elements, cid = d.courier_id.value, c = cById(cid), dmy = v => v ? v.split("-").reverse().join(".") : "";
    if (d.from.value && d.to.value && d.from.value > d.to.value) throw new Error("Начало периода позже конца");
    const p = await sheetApi({action: "pay", key: ADMIN(), data: {amount: d.amount.value, date: dmy(d.date.value), comment: d.comment.value.trim(),
      courier_id: cid, from: dmy(d.from.value), to: dmy(d.to.value), ...(c && !c.main ? {courier: c.name} : {})}});
    if (!p.courier_id) p.courier_id = cid;
    PAYS.push(p);
    drawReport();
    drawOwnerDash();
    toast(`Выплата ${courierDat(courierName0(cid))} записана ✓`);
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});
document.addEventListener("click", async ev => {
  if (ev.target.closest && ev.target.closest("[data-pay-retry]")) { await loadPays(); drawReport(); drawOwnerDash(); return; }
  const b = ev.target.closest && ev.target.closest("#report [data-unpay]");
  if (!b || !confirm("Удалить эту выплату?")) return;
  try {
    await sheetApi({action: "unpay", key: ADMIN(), id: b.dataset.unpay});
    PAYS = PAYS.filter(p => p.id !== b.dataset.unpay);
    drawReport();
    drawOwnerDash();
  } catch (err) { toast(err.message, true); }
});

// ---------- архив: кто что отвёз ----------
function archRange() {
  const t = todayIso();
  if (ARCHF.preset === "7") return [addDaysIso(t, -6), t];
  if (ARCHF.preset === "30") return [addDaysIso(t, -29), t];
  if (ARCHF.preset === "month") return [t.slice(0, 8) + "01", t];
  if (ARCHF.preset === "custom") return [ARCHF.from, ARCHF.to];
  return ["", ""];
}
function archItems() {
  const [from, to] = archRange();
  return archiveRows(Object.values(DELIV || {}), courierList(), {cid: ARCHF.cid, src: ARCHF.src, from, to, q: ARCHF.q});
}
function drawArchive() {
  const box = $("cArch");
  if (!box) return;
  const list = courierList(), seg = (k, v, cur, attr) => `<button type="button" ${attr}="${e(k)}" aria-pressed="${cur === k}">${v}</button>`;
  box.innerHTML = `<section class="m-card c-arch">
  <div class="m-card-h"><h2>Кто что отвёз</h2><button type="button" class="m-btn ghost sm" data-archcsv>${ic("download", "s")}CSV</button></div>
  <div class="c-afil">
    ${list.length > 1 ? `<div class="o-seg c-aseg" role="group" aria-label="Курьер">${seg("", "Все", ARCHF.cid, "data-acid")}${list.map(c => `<button type="button" data-acid="${e(c.id)}" aria-pressed="${ARCHF.cid === c.id}" style="--cc:${e(c.color)}"><i class="m-cdot"></i>${e(c.name)}</button>`).join("")}</div>` : ""}
    <div class="o-seg" role="group" aria-label="Источник">${seg("", "Всё", ARCHF.src, "data-asrc")}${seg("oz", "Ozon", ARCHF.src, "data-asrc")}${seg("dl", "Дилеры", ARCHF.src, "data-asrc")}</div>
    <div class="o-seg" role="group" aria-label="Период">${[["7", "7 дней"], ["30", "30 дней"], ["month", "Месяц"], ["all", "Всё"], ["custom", "Даты"]].map(([k, v]) => seg(k, v, ARCHF.preset, "data-aper")).join("")}</div>
    ${ARCHF.preset === "custom" ? `<div class="c-period"><input type="date" data-afrom value="${e(ARCHF.from)}" aria-label="С"><i>—</i><input type="date" data-ato value="${e(ARCHF.to)}" aria-label="По"></div>` : ""}
    <label class="m-search c-asearch">${ic("search", "s")}<input type="search" data-aq value="${e(ARCHF.q)}" placeholder="ЦБ, адрес, отправление" aria-label="Поиск в архиве"></label>
  </div>
  <div id="cArchList"></div></section>`;
  drawArchList();
}
function drawArchList() {
  const el = $("cArchList");
  if (!el) return;
  const items = archItems(), t = archiveTotals(items), many = manyCouriers();
  const periods = {};
  courierList().forEach(c => { periods[c.id] = paidPeriods(c.id); });
  const paid = x => (periods[x.cid] || []).some(([a, b]) => x.iso && x.iso >= a && x.iso <= b);
  const byDay = {};
  items.forEach(x => (byDay[x.iso || "—"] = byDay[x.iso || "—"] || []).push(x));
  el.innerHTML = `<div class="c-atot"><div><span>Доставок</span><b class="num">${t.n}</b><small>Ozon ${t.oz} · дилеры ${t.dl}</small></div><div><span>Курьерам</span><b class="num">${rub(t.pay)}</b></div><div><span>Наличные</span><b class="num">${rub(t.cash)}</b></div></div>` +
    (items.length ? Object.keys(byDay).sort().reverse().map(day => `<h3 class="c-aday">${day === "—" ? "Без даты" : e(dayTitle(day))}<em>${byDay[day].length}</em></h3><ul class="c-alist">${byDay[day].map((x, n) => {
      const c = cById(x.cid);
      return `<li style="--i:${Math.min(n, 10)}"><button type="button" class="c-arow" data-aopen="${e(x.posting)}">` +
        `<span class="c-atime">${e(x.time || "—")}</span>` +
        `<span class="c-amain"><b>${e(x.cb || x.posting)} · ${e(addrParts(x.address)[0] || "—")}</b><small><span class="src ${x.src}">${x.src === "dl" ? "Дилер" : "Ozon"}</span>${many ? `<span class="c-chip" style="--cc:${e(c ? c.color : "#94A3B8")}"><i></i>${e(x.courier)}</span>` : ""}${x.packs ? e(x.packs) : ""}</small></span>` +
        `<span class="c-asum"><b class="num">${rub(x.pay)}</b>${x.cash ? `<small class="${x.cashDone ? "ok" : "due"}">${ic("cash", "s")}${rub(x.cash)}${x.cashDone ? " сданы" : ""}</small>` : ""}${paid(x) ? '<small class="ok">выплачено</small>' : ""}</span></button></li>`;
    }).join("")}</ul>`).join("") : `<div class="m-empty"><div class="m-empty-ic">${ic("orders")}</div><b>Ничего не нашли</b><p>Выберите другой период, курьера или источник.</p></div>`);
}
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-acid], [data-asrc], [data-aper], [data-archcsv], [data-aopen]");
  if (!b) return;
  if (b.hasAttribute("data-acid")) ARCHF.cid = b.dataset.acid;
  else if (b.hasAttribute("data-asrc")) ARCHF.src = b.dataset.asrc;
  else if (b.hasAttribute("data-aper")) {
    ARCHF.preset = b.dataset.aper;
    if (ARCHF.preset === "custom" && !ARCHF.from) { ARCHF.to = todayIso(); ARCHF.from = addDaysIso(ARCHF.to, -13); }
  } else if (b.hasAttribute("data-aopen")) { openByPosting(b.dataset.aopen); return; }
  else if (b.hasAttribute("data-archcsv")) {
    const items = archItems();
    if (!items.length) { toast("В выбранном периоде доставок нет", true); return; }
    const [from, to] = archRange();
    const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(new Blob([archiveCsv(items)], {type: "text/csv;charset=utf-8"})),
      download: `dostavki-${ARCHF.cid ? courierName0(ARCHF.cid) + "-" : ""}${from || "nachalo"}_${to || todayIso()}.csv`});
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast(`Выгружено ${plural(items.length, "доставка", "доставки", "доставок")} ✓`);
    return;
  }
  drawArchive();
});
document.addEventListener("input", ev => {
  const t = ev.target;
  if (!t || !t.closest || !t.closest("#cArch")) return;
  if (t.hasAttribute("data-aq")) { ARCHF.q = t.value; drawArchList(); }
  if (t.hasAttribute("data-afrom")) { ARCHF.from = t.value; drawArchList(); }
  if (t.hasAttribute("data-ato")) { ARCHF.to = t.value; drawArchList(); }
});

// ---------- команда: курьеры и их ссылки (видит только владелец) ----------
const linkOf = c => c && c.key ? `${COURIER_PAGE}?k=${encodeURIComponent(c.key)}` : "";
function drawTeam() {
  const box = $("cTeam");
  if (!box) return;
  const list = courierList(), act = id => Object.values(DELIV || {}).filter(r => isLiveRow(r) && cidOf(r) === id).length;
  const old = !CADMIN;
  box.innerHTML = `${old ? `<div class="m-banner d-warn">${ic("alert")}<span><b>Скрипт таблицы ещё старый.</b> Добавлять курьеров и выдавать им ссылки можно после установки Couriers.gs. Сейчас все заказы — у ${e(courierGen(mainCourier()))}.</span></div>` : ""}
  ${NEWLINK ? `<section class="m-card c-newlink" style="--cc:${e(NEWLINK.color)}" role="status">${cAva(NEWLINK)}<div class="grow"><b>Ссылка для ${e(courierGen(NEWLINK.name))} готова</b><span>Отправьте её курьеру лично. По ней он откроет программу и увидит только свои заказы.</span></div>
    <button type="button" class="m-btn pri sm" data-ccopy="${e(NEWLINK.id)}">${ic("copy", "s")}Скопировать</button><button type="button" class="m-x" data-cnewx aria-label="Скрыть">${ic("x")}</button></section>` : ""}
  <div class="c-team">${list.map((c, n) => {
    const a = act(c.id), on = isOnline((whereOf(c.id) || {}).latest);
    return `<section class="m-card c-member${c.active === false ? " off" : ""}" style="--cc:${e(c.color)};--i:${n}">
    <div class="c-mh"><span class="m-ava cc ${on ? "on" : ""}">${e(c.name.slice(0, 1))}</span><div class="grow"><b>${e(c.name)}${c.main ? ' <small class="c-main">основной</small>' : ""}${c.active === false ? ' <small class="c-off">отключён</small>' : ""}</b>
      <span>${a ? plural(a, "заказ в работе", "заказа в работе", "заказов в работе") : "нет заказов в работе"}</span></div></div>
    ${CADMIN ? `<div class="c-link"><span>${ic("link", "s")}courier.html?k=••••${e(String(c.key || "").slice(-4))}</span><button type="button" class="m-btn tint sm" data-ccopy="${e(c.id)}">${ic("copy", "s")}Скопировать</button></div>
    <div class="c-colors" role="radiogroup" aria-label="Цвет ${e(courierGen(c.name))}">${COURIER_COLORS.map(col => `<button type="button" role="radio" aria-checked="${col.toLowerCase() === String(c.color).toLowerCase()}" data-ccolor="${e(col)}" data-cid="${e(c.id)}" style="--sw:${col}" aria-label="Цвет ${col}"></button>`).join("")}</div>
    <div class="c-mact"><button type="button" class="m-btn ghost sm" data-crename="${e(c.id)}">${ic("edit", "s")}Имя</button>
      <button type="button" class="m-btn ghost sm" data-crekey="${e(c.id)}">${ic("key", "s")}Новая ссылка</button>
      ${c.main ? "" : `<button type="button" class="m-btn ${c.active === false ? "ok" : "ghost danger"} sm" data-cactive="${e(c.id)}" data-on="${c.active === false ? 1 : ""}">${ic(c.active === false ? "check" : "ban", "s")}${c.active === false ? "Включить" : "Отключить"}</button>`}</div>` : ""}
  </section>`;
  }).join("")}</div>
  ${CADMIN && AA_ON !== null ? `<section class="m-card c-auto"><label class="c-auto-row"><span class="grow"><b>Автораспределение новых заказов</b>
    <span>Новый заказ без курьера (Ozon или дилерский) уходит тому, кому по пути, иначе свободному на дату. Ручной выбор менеджера в программе или таблице дилеров фиксируется и не переназначается.</span></span>
    <input type="checkbox" role="switch" data-aa${AA_ON ? " checked" : ""} aria-label="Автораспределение новых заказов"><i class="c-sw" aria-hidden="true"></i></label></section>` : ""}
  ${CADMIN ? `<form class="m-card c-add" data-cadd><h3>${ic("plus", "s")}Новый курьер</h3><div class="c-addrow"><input name="name" placeholder="Имя, например «Михаил»" maxlength="40" aria-label="Имя курьера" required autocomplete="off"><button class="m-btn pri">${ic("plus", "s")}Добавить</button></div>
    <p class="m-hint">Ссылку курьера видите только вы. «Новая ссылка» отключает старую — прежний телефон перестанет видеть заказы и получать уведомления.</p></form>` : ""}`;
}
async function reloadCouriers() {
  COURIERS = null;
  await loadCouriers();
  drawTeam();
  redrawLists();
  drawCouriersLive();
}
async function courierCall(payload, ok) {
  try { const c = await sheetApi(Object.assign({key: ADMIN()}, payload)); await reloadCouriers(); if (ok) ok(c); return c; }
  catch (err) { toast(isOldScript(err) ? "Скрипт таблицы ещё старый — установите Couriers.gs" : err.message, true); return null; }
}
document.addEventListener("click", async ev => {
  const b = ev.target.closest && ev.target.closest("[data-ccopy], [data-crename], [data-crekey], [data-cactive], [data-ccolor], [data-cnewx]");
  if (!b) return;
  if (b.hasAttribute("data-cnewx")) { NEWLINK = null; drawTeam(); return; }
  if (b.dataset.ccopy) {
    const c = cById(b.dataset.ccopy) || (NEWLINK && NEWLINK.id === b.dataset.ccopy ? NEWLINK : null);
    if (!linkOf(c)) { toast("Ссылки нет — обновите скрипт таблицы", true); return; }
    await copy(linkOf(c)); toast(`Ссылка ${courierGen(c.name)} скопирована ✓`); return;
  }
  if (b.dataset.ccolor) { courierCall({action: "courier_save", data: {id: b.dataset.cid, color: b.dataset.ccolor}}); return; }
  const c = cById(b.dataset.crename || b.dataset.crekey || b.dataset.cactive);
  if (!c) return;
  if (b.dataset.crename) {
    const name = prompt(`Новое имя курьера (сейчас «${c.name}»):`, c.name);
    if (!name || name.trim() === c.name) return;
    courierCall({action: "courier_save", data: {id: c.id, name: name.trim()}}, () => toast("Имя обновлено ✓ В таблице дилеров будет «" + name.trim() + " доставит»"));
  } else if (b.dataset.crekey) {
    if (!confirm(`Выдать ${courierDat(c.name)} новую ссылку?\n\nСтарая ссылка сразу перестанет работать: прежний телефон не увидит заказы и не получит уведомления. Новую ссылку нужно будет отправить курьеру.`)) return;
    courierCall({action: "courier_rekey", id: c.id}, x => { NEWLINK = x; drawTeam(); toast("Новая ссылка готова — скопируйте и отправьте курьеру"); });
  } else if (b.dataset.cactive !== undefined) {
    const on = !!b.dataset.on, a = Object.values(DELIV || {}).filter(r => isLiveRow(r) && cidOf(r) === c.id).length;
    if (!on && !confirm(`Отключить ${courierGen(c.name)}?\n\nОн перестанет видеть заказы и получать уведомления.${a ? `\nУ него ${plural(a, "заказ", "заказа", "заказов")} в работе — переназначьте их другому курьеру.` : ""}`)) return;
    courierCall({action: "courier_save", data: {id: c.id, active: on}}, () => toast(on ? `${c.name} снова в команде ✓` : `${c.name} отключён`));
  }
});
async function loadAutoAssign() {
  if (!ADMIN() || !SCRIPT_URL) return;
  try { AA_ON = !!(await sheetApi({action: "auto_assign", key: ADMIN()})).on; } catch { AA_ON = null; }
  if (document.body.dataset.view === "courier" && CTAB === "team") drawTeam();
}
document.addEventListener("change", async ev => {
  const x = ev.target;
  if (!x || !x.matches || !x.matches("input[data-aa]")) return;
  const want = x.checked;
  x.disabled = true;
  try {
    AA_ON = !!(await sheetApi({action: "auto_assign", key: ADMIN(), data: {on: want}})).on;
    toast(AA_ON ? "Автораспределение включено ✓ Заказы, которые уже ждут курьера, не трогаем" : "Автораспределение выключено — курьера выбираете вы");
  } catch (err) { x.checked = !want; toast(isOldScript(err) ? "Скрипт таблицы ещё старый — обновите Couriers.gs" : err.message, true); }
  x.disabled = false;
});
document.addEventListener("submit", async ev => {
  const f = ev.target.closest && ev.target.closest("form[data-cadd]");
  if (!f) return;
  ev.preventDefault();
  const name = f.elements.name.value.trim();
  if (!name) return;
  const btn = f.querySelector("button");
  btn.disabled = true;
  await courierCall({action: "courier_save", data: {name}}, c => { NEWLINK = c; drawTeam(); toast(`${c.name} добавлен ✓ Скопируйте ссылку и отправьте ему`); });
  btn.disabled = false;
});
