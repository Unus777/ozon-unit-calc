/**
 * «Дилеры» — заказы из таблицы « Заказы Дилеры» (вкладка «Данные») в общем листе «Доставки».
 *
 * Файл самостоятельный: в Код.gs нужна одна строка в начале route() (см. dealers-install.md).
 * Секретов здесь нет: ключи второго курьера и менеджера по дилерам — в свойствах скрипта
 *   COURIERS   = [{"id":"c2","name":"Курьер 2","key":"…"}]   (ключ ≥ 24 символов)
 *   DEALER_KEY = …                                              (≥ 24 символов)
 *   COURIER_MAIN_NAME = Рашад                                   (необязательно)
 *
 * Строка дилера в «Доставках»: posting = «DL-0001» (стабильный ID строки из колонки «ID строки»),
 * служебные данные — строкой «Дилер: {json}» в комментарии (цена дилера, наличные, отметки «проверь»).
 * Столбцы A–H таблицы дилеров не трогаем, кроме E (выпадающий список статуса) — туда пишем «<Имя> доставит/доставил».
 *
 * Разовые функции в редакторе: dealerSetup() — копия вкладки, служебные столбцы, ID, импорт истории БЕЗ пушей, триггер.
 * dealerSyncTest() — сухой прогон (ничего не пишет). dealerUninstall() — снять триггер.
 */

var DL_SS_ID_DEFAULT = "";  // или свойство DEALER_SHEET_ID
var DL_TAB = "Данные";
var DL_ID_HEAD = "ID строки";
var DL_DATE_HEAD = "Дата доставки";
var DL_PREFIX = "DL-";
var DL_UNASSIGNED = "Не назначен";
var DL_LINE = "Дилер: ";
var DL_TICK_FN = "dealerSyncTick";
var DL_GEO_PER_RUN = 12;
// Заголовки A–H таблицы дилеров (ищем по названию, при неудаче — по позиции)
var DL_HEADS = [["date", "Дата"], ["order", "Заказ"], ["address", "Адрес"], ["price", "Сумма за доставку"],
  ["status", "Статус"], ["phone", "Номер клиента"], ["comment", "Комментари"], ["packs", "Количество упаковок"]];

/* ================= Чистые функции (без Apps Script; проверяются в Node) ================= */

function DL_isDealerPosting(p) { return /^DL-\d+$/.test(String(p || "").trim()); }
function DL_idNum(id) { var m = /^DL-(\d+)$/.exec(String(id || "").trim()); return m ? Number(m[1]) : 0; }
function DL_idOf(n) { var s = String(n); while (s.length < 4) s = "0" + s; return DL_PREFIX + s; }

/** «Рашад доставит» → {name:"Рашад", done:false}; «Михааил доставил» → {name:"Михаил", done:true} */
function DL_parseStatus(s) {
  var m = /^\s*(.+?)\s+(доставил|доставила|доставит)\s*$/i.exec(String(s || ""));
  if (!m) return {name: "", done: false, raw: String(s || "").trim()};
  var name = m[1].trim().replace(/^михааил$/i, "Михаил");
  name = name.charAt(0).toUpperCase() + name.slice(1);
  return {name: name, done: /доставил/i.test(m[2]), raw: String(s).trim()};
}

/** Телефон(ы): первый — в +7XXXXXXXXXX, остальные — в extra; bad — если ничего не разобрали из непустого текста */
function DL_parsePhone(s) {
  var text = String(s || "").trim();
  if (!text) return {phone: "", extra: [], bad: true};
  var found = [], re = /(?:\+?\d[\d\s()\-]{8,}\d)/g, m;
  while ((m = re.exec(text))) {
    var d = m[0].replace(/\D/g, "");
    if (d.length === 11 && /^[78]/.test(d)) found.push("+7" + d.slice(1));
    else if (d.length === 10 && /^9/.test(d)) found.push("+7" + d);
    else if (d.length >= 20 && d.length % 2 === 0) {  // два номера слиплись
      var half = d.length / 2, a = d.slice(0, half), b = d.slice(half);
      [a, b].forEach(function (x) { if (x.length === 11 && /^[78]/.test(x)) found.push("+7" + x.slice(1)); });
    }
  }
  if (!found.length) return {phone: "", extra: [], bad: true};
  return {phone: found[0], extra: found.slice(1), bad: false};
}

function DL_pad(n) { return (n < 10 ? "0" : "") + n; }
/** Date | «26.10.2026» | «2026-10-26» | серийный номер → {y,m,d} или null */
function DL_dateParts(v) {
  if (v == null || v === "") return null;
  if (Object.prototype.toString.call(v) === "[object Date]") {
    if (isNaN(v.getTime())) return null;
    return {y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate()};
  }
  if (typeof v === "number" && isFinite(v) && v > 20000) {  // серийный номер Google Sheets
    var dt = new Date(Math.round((v - 25569) * 864e5));
    return {y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate()};
  }
  var s = String(v).trim(), m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return {y: +m[1], m: +m[2], d: +m[3]};
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(s))) return {y: m[3].length === 2 ? 2000 + +m[3] : +m[3], m: +m[2], d: +m[1]};
  return null;
}
function DL_iso(p) { return p ? p.y + "-" + DL_pad(p.m) + "-" + DL_pad(p.d) : ""; }
function DL_dmy(p) { return p ? DL_pad(p.d) + "." + DL_pad(p.m) + "." + p.y : ""; }
function DL_validParts(p) { return !!p && p.m >= 1 && p.m <= 12 && p.d >= 1 && p.d <= 31 && p.y > 2000; }

/** Дата доставки из комментария: «Доставка 26.10 ( пн)», «ДОСТАВКА ДО 7.12», «доставка на 04.12.», «02.11 ( пн) или 03.11 (вт)» */
function DL_parseDate(text, base) {
  var s = String(text || "");
  var re = /(?:доставк[а-яё]*\s*(до|на)?\s*)?\b(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?!\d)/i, m = re.exec(s);
  if (!m) return {iso: "", deadline: false, ambiguous: false, text: ""};
  var b = DL_dateParts(base) || null, y;
  var d = +m[2], mo = +m[3];
  if (m[4]) y = m[4].length === 2 ? 2000 + +m[4] : +m[4];
  else if (b) {
    y = b.y;
    if (mo < b.m - 6) y++;       // заказ в декабре, доставка в январе
    else if (mo > b.m + 6) y--;
  } else y = new Date().getFullYear();
  var p = {y: y, m: mo, d: d};
  if (!DL_validParts(p)) return {iso: "", deadline: false, ambiguous: false, text: m[0]};
  var rest = s.slice(m.index + m[0].length);
  return {iso: DL_iso(p), deadline: /^до$/i.test(m[1] || ""), ambiguous: /^\s*(\([^)]*\))?\s*или\s+\d/i.test(rest), text: m[0]};
}

function DL_num(s) { return Number(String(s).replace(/[\s\u00a0]/g, "")) || 0; }
/** Наличные от получателя: {cash, unsure}. cash=0 — денег брать не нужно */
function DL_parseCash(text) {
  var s = String(text || "");
  if (!/нал|забрать\s+(деньги|у\s+(получател|покупател|клиент))|взять\s+(деньги|у\s+(получател|покупател|клиент))|отдаст|оплат[а-яё]*\s+на\s+месте|за\s+товар/i.test(s)) return {cash: 0, unsure: false};
  var clean = s.replace(/\b\d{1,2}\.\d{1,2}(\.\d{2,4})?\b/g, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ")
    .replace(/(\+7|8)[\s(]*9\d\d[\s)\-]*\d{3}[\s\-]*\d\d[\s\-]*\d\d/g, " ")
    .replace(/\d+([.,]\d+)?\s*[*xх×]\s*\d+([.,]\d+)?/gi, " ").replace(/\d+\s*(уп|шт|кв|м2|м²|мм|см)/gi, " ");
  var m = /(?:=|сумм[а-яё]*)\s*(\d{1,3}(?:[ \u00a0]\d{3})+|\d+)/i.exec(clean);
  if (m && DL_num(m[1]) >= 100) return {cash: DL_num(m[1]), unsure: false};
  var nums = [], re = /\d{1,3}(?:[ \u00a0]\d{3})+(?![\d])|\d+/g, x;
  while ((x = re.exec(clean))) { var v = DL_num(x[0]); if (v >= 100) nums.push(v); }
  if (!nums.length) return {cash: 0, unsure: true};
  if (nums.length === 1) return {cash: nums[0], unsure: false};
  if (/\+/.test(clean)) return {cash: nums.reduce(function (a, b) { return a + b; }, 0), unsure: true};
  return {cash: Math.max.apply(null, nums), unsure: true};
}

/** Время/интервал: «до обеда», «с 10 до 14», «после 15» */
function DL_parseTime(text) {
  var s = String(text || ""), m;
  if (/до\s+обеда/i.test(s)) return "до обеда";
  if (/после\s+обеда/i.test(s)) return "после обеда";
  if ((m = /(?:^|[^а-яё])с\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:ч[а-яё]*)?\s*до\s*(\d{1,2})(?:[:.](\d{2}))?/i.exec(s)) && +m[1] <= 23 && +m[3] <= 23)
    return DL_pad(+m[1]) + ":" + (m[2] || "00") + "–" + DL_pad(+m[3]) + ":" + (m[4] || "00");
  if ((m = /(?:^|[^а-яё])после\s*(\d{1,2})(?:[:.](\d{2}))?(?!\d)/i.exec(s)) && +m[1] <= 23) return "после " + DL_pad(+m[1]) + ":" + (m[2] || "00");
  return "";
}

function DL_parsePacks(h, text) {
  var hs = String(h == null ? "" : h).trim();
  if (/^\d+([.,]\d+)?$/.test(hs) && Number(hs.replace(",", ".")) > 0) return hs.replace(",", ".") + " уп";
  var m = /(\d+)\s*(уп\b|упак[а-яё]*|короб[а-яё]*|шт\b)/i.exec(hs + " " + String(text || ""));
  return m ? m[1] + " уп" : "";
}

/** «ЦБ - 1119, ЦБ - 1124» / «ЦБ-1306 И ЦБ-1295» / «УУЦБ-77» → «ЦБ-1119, ЦБ-1124» */
function DL_cbOf(order) {
  var s = String(order || ""), out = [], re = /(УУ)?ЦБ\s*[-–—]?\s*(\d+)/gi, m;
  while ((m = re.exec(s))) out.push((m[1] ? "УУЦБ-" : "ЦБ-") + m[2]);
  return out.length ? out.join(", ") : s.trim();
}

function DL_addressSuspicious(addr) {
  var s = String(addr || "").trim();
  if (!s) return true;
  if (/уточн|\?|образц/i.test(s)) return true;
  return !/\d/.test(s) && s.length < 30;
}

/** Комментарий дилера без даты доставки и лишних запятых — курьеру как пометка */
function DL_cleanNote(text, dateText) {
  var s = String(text || "");
  if (dateText) s = s.replace(dateText, "").replace(/^\s*\(\s*[а-я]{2}\s*\)\s*/i, "");
  s = s.replace(/^\s*\(\s*[а-я]{2}\s*\)/i, "").replace(/^[\s,.;:–—-]+/, "").replace(/\s{2,}/g, " ").trim();
  return s;
}

function DL_hash(s) {
  var h = 5381;
  s = String(s);
  for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Служебная строка «Дилер: {json}» ↔ объект */
function DL_meta(comment) {
  var lines = String(comment || "").split("\n");
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf(DL_LINE) === 0) {
    try { return JSON.parse(lines[i].slice(DL_LINE.length)) || {}; } catch (e) { return {}; }
  }
  return null;
}
function DL_withMeta(comment, meta) {
  var lines = String(comment || "").split("\n").filter(function (l) { return l.indexOf(DL_LINE) !== 0; });
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (meta) lines.push(DL_LINE + JSON.stringify(meta));
  return lines.join("\n");
}
function DL_noteOf(comment) {  // человеческая часть комментария (без служебной строки и «Время доставки»)
  return String(comment || "").split("\n").filter(function (l) {
    return l.indexOf(DL_LINE) !== 0 && l.indexOf("Время доставки: ") !== 0;
  }).join("\n").trim();
}

/**
 * Строка таблицы дилеров → поля строки «Доставок».
 * src: {id, row, date, order, address, price, status, phone, comment, packs, jd}
 */
function DL_build(src) {
  var st = DL_parseStatus(src.status);
  var text = [src.comment, /^\d+([.,]\d+)?$/.test(String(src.packs || "").trim()) ? "" : src.packs].filter(Boolean).join(" · ");
  var base = DL_dateParts(src.date);
  var pd = DL_parseDate(text, base);
  var jdParts = DL_dateParts(src.jd);
  var iso = jdParts && DL_validParts(jdParts) ? DL_iso(jdParts) : pd.iso;
  var ph = DL_parsePhone(src.phone);
  var cash = DL_parseCash(text);
  var price = String(src.price == null ? "" : src.price).trim() === "" ? "" : DL_num(String(src.price).replace(/[^\d,.\s]/g, "").replace(",", "."));
  var check = [];
  if (!iso && !st.done) check.push("date");
  if (pd.ambiguous && !jdParts) check.push("date2");
  if (ph.bad) check.push("phone");
  if (DL_addressSuspicious(src.address)) check.push("address");
  if (cash.unsure) check.push("cash");
  if (price === "" || price === 0) check.push("price");
  if (!st.name) check.push("status");
  var note = DL_cleanNote(text, pd.text);
  if (ph.extra.length) note = (note ? note + "\n" : "") + "Ещё телефон: " + ph.extra.join(", ");
  var time = DL_parseTime(text);
  var h = DL_hash([src.date && DL_iso(base), src.order, src.address, src.price, src.phone, src.comment, src.packs].join("|"));  // E — отдельно (meta.e)
  var p = iso ? DL_dateParts(iso) : null;
  return {
    posting: src.id, cb: DL_cbOf(src.order) || src.id,
    status: st.done ? "Доставлен" : "Новый",
    courier: st.done ? (st.name || "") : DL_UNASSIGNED,
    date: p ? DL_dmy(p) : "", iso: iso,
    address: String(src.address || "").trim(), phone: ph.phone, ext: "", packs: DL_parsePacks(src.packs, text) || "",
    unload: "", note: note, time: time,
    meta: {id: src.id, row: src.row, price: price, cash: cash.cash, check: check, want: st.done ? "" : st.name,
      ordered: base ? DL_iso(base) : "", jd: iso, e: st.raw, h: h, deadline: pd.deadline || undefined},
    done: st.done, name: st.name,
  };
}

/** Комментарий строки «Доставок» для дилерского заказа */
function DL_comment(b, keepMeta) {
  var meta = Object.assign({}, b.meta, keepMeta || {});
  return [b.note, b.time && "Время доставки: " + b.time, DL_LINE + JSON.stringify(meta)].filter(Boolean).join("\n");
}

/** Кто какие строки видит. names — имена всех настроенных курьеров */
function DL_visibleFor(row, me, extraNames) {
  var c = String(row.courier || "").trim();
  if (DL_isDealerPosting(row.posting)) return c === me.name;
  if (me.main) return extraNames.indexOf(c) < 0;
  return c === me.name;
}
/** Курьеру — без цены дилера; менеджеру по дилерам — без выплат курьеру */
function DL_forCourier(row) {
  var r = Object.assign({}, row), m = DL_meta(r.comment);
  if (m) { delete m.price; delete m.h; delete m.check; delete m.e; r.comment = DL_withMeta(r.comment, m); }
  return r;
}
function DL_forDealer(row) {
  var r = Object.assign({}, row);
  r.delivery = ""; r.lift = ""; r.pay = "";
  return r;
}
/** Выплаты: у доп. курьеров комментарий начинается с «[Имя] » */
function DL_paysFilter(list, me, extraNames) {
  return (list || []).filter(function (p) {
    var m = /^\[([^\]]+)\]\s*/.exec(String(p.comment || ""));
    if (!m) return me.main;
    if (me.main) return extraNames.indexOf(m[1]) < 0;
    return m[1] === me.name;
  });
}

/* ================= Apps Script ================= */

function DL_props_() { return PropertiesService.getScriptProperties(); }
function DL_lock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Настроенные курьеры: основной (COURIER_KEY из CONFIG) + COURIERS из свойств */
function DL_couriers_() {
  var p = DL_props_();
  var list = [{cid: "main", name: String(p.getProperty("COURIER_MAIN_NAME") || "Рашад").trim() || "Рашад", key: CONFIG.COURIER_KEY, main: true}];
  var extra = [];
  try { extra = JSON.parse(p.getProperty("COURIERS") || "[]"); } catch (e) { console.error("COURIERS: не JSON"); }
  (Array.isArray(extra) ? extra : []).forEach(function (c, i) {
    if (!c || !c.name || !c.key || String(c.key).length < 24) return;
    var cid = String(c.id || "c" + (i + 2)).replace(/[^\w-]/g, "").slice(0, 20) || "c" + (i + 2);
    list.push({cid: cid, name: String(c.name).trim(), key: String(c.key), main: false});
  });
  return list;
}
function DL_extraNames_() { return DL_couriers_().filter(function (c) { return !c.main; }).map(function (c) { return c.name; }); }
function DL_courierByName_(name) {
  name = String(name || "").trim();
  return DL_couriers_().filter(function (c) { return c.name === name; })[0] || null;
}

/** Роль по ключу: admin | courier (основной или доп.) | dealer; null — пусть route() ответит «Нет доступа» */
function DL_whoami_(key) {
  if (!key) return null;
  try {
    var r = role(key);
    if (r === "admin") return {role: "admin"};
    if (r === "courier") return Object.assign({role: "courier"}, DL_couriers_()[0]);
  } catch (e) { /* не основной ключ */ }
  var dk = DL_props_().getProperty("DEALER_KEY");
  if (dk && dk.length >= 24 && key === dk) return {role: "dealer"};
  var c = DL_couriers_().filter(function (x) { return !x.main && x.key === key; })[0];
  return c ? Object.assign({role: "courier"}, c) : null;
}

/** Хук из route(): ответ — или undefined, чтобы route() продолжил как раньше */
function dealerRoute(req) {
  var me = DL_whoami_(req.key);
  if (!me) return undefined;
  var a = req.action, extra = DL_extraNames_();

  if (me.role === "admin") {
    if (a === "couriers") return DL_couriersPublic_();
    if (a === "dealer_meta") return DL_meta_();
    if (a === "dealer_send") return DL_lock_(function () { return DL_send_(req.posting, req.data || {}, true); });
    if (a === "dealer_sync") return DL_lock_(function () { return DL_sync_({notify: true}); });
    if (a === "cash_done") return DL_lock_(function () { return DL_cashDone_(req.posting, req.done !== false); });
    if (a === "where_all") return DL_whereAll_();
    if (a === "update" && DL_needsOwnUpdate_(req.posting)) return DL_lock_(function () { return DL_update_(req.posting, req.data || {}, "admin", me); });
    if (a === "remind") { var rr = DL_remindExtra_(req.posting, req.text); if (rr !== undefined) return rr; }
    if (a === "pay" && req.data && req.data.courier) {  // выплата доп. курьеру — с префиксом «[Имя] »
      var who = DL_courierByName_(req.data.courier);
      if (who && !who.main) req.data.comment = ("[" + who.name + "] " + String(req.data.comment || "")).trim();
    }
    return undefined;
  }

  if (me.role === "dealer") {
    if (a === "me") return {role: "dealer", name: "Менеджер по дилерам"};
    if (a === "list") return listRows().filter(function (r) { return DL_isDealerPosting(r.posting); }).map(DL_forDealer);
    if (a === "couriers") return DL_couriersPublic_();
    if (a === "dealer_meta") return DL_meta_();
    if (a === "dealer_send") return DL_forDealer(DL_lock_(function () { return DL_send_(req.posting, req.data || {}, false); }).row);
    if (a === "dealer_sync") return DL_lock_(function () { return DL_sync_({notify: true}); });
    if (a === "cash_done") return DL_lock_(function () { return DL_cashDone_(req.posting, req.done !== false); });
    if (a === "update") {
      if (!DL_isDealerPosting(req.posting)) throw new Error("Нет доступа");
      return DL_forDealer(DL_lock_(function () { return DL_update_(req.posting, req.data || {}, "dealer", me); }));
    }
    if (a === "notice" || a === "payments") return a === "payments" ? [] : null;
    throw new Error("Нет доступа");
  }

  // курьер
  if (a === "me") return {role: "courier", name: me.name, main: !!me.main};
  if (a === "list") return listRows().filter(function (r) { return DL_visibleFor(r, me, extra); }).map(DL_forCourier);
  if (a === "payments") return DL_paysFilter(listPayments(), me, extra);
  if (a === "update") {
    var own = DL_getRow_(req.posting);
    if (!own || !DL_visibleFor(own.row, me, extra)) throw new Error("Заказ передан другому курьеру");
    if (me.main && !DL_isDealerPosting(req.posting)) return undefined;  // Ozon у Рашада — как раньше
    return DL_lock_(function () { return DL_forCourier(DL_update_(req.posting, req.data || {}, "courier", me)); });
  }
  if (me.main) return undefined;  // subscribe / notice / ping основного курьера — как раньше
  if (a === "subscribe") return subscribe(req.endpoint, "SUBS_" + me.cid);
  if (a === "notice") return JSON.parse(DL_props_().getProperty("NOTICE_" + me.cid) || "null");
  if (a === "ping") return DL_lock_(function () { return DL_ping_(me, req.data || {}); });
  if (a === "ozon_slots") return [];
  throw new Error("Неизвестное действие");
}

function DL_couriersPublic_() {
  return DL_couriers_().map(function (c) { return {id: c.cid, name: c.name, main: !!c.main}; });
}

/* ---------- строки листа «Доставки» ---------- */
function DL_getRow_(posting) {
  var sh = sheet(), n = findRow(sh, posting);
  if (!n) return null;
  var vals = sh.getRange(n, 1, 1, KEYS.length).getDisplayValues()[0];
  return {n: n, row: Object.fromEntries(KEYS.map(function (k, i) { return [k, vals[i]]; }))};
}
function DL_putRow_(n, row) {
  row.pay = String((Number(row.delivery) || 0) + (Number(row.lift) || 0));
  sheet().getRange(n, 1, 1, KEYS.length).setValues([KEYS.map(function (k) { return cell(k, row[k]); })]);
}
function DL_needsOwnUpdate_(posting) {
  if (DL_isDealerPosting(posting)) return true;
  var g = DL_getRow_(posting);  // Ozon-заказ, переданный доп. курьеру: обычный updateRow, но пуш владельцу с его именем
  return !!(g && DL_extraNames_().indexOf(String(g.row.courier).trim()) >= 0);
}

/** Изменение строки: admin / dealer / courier. Пишет обратно в таблицу дилеров. */
function DL_update_(posting, d, who, me) {
  var g = DL_getRow_(posting);
  if (!g) throw new Error("Заказ " + posting + " не найден");
  var cur = g.row, data = Object.assign({}, d);
  var isDl = DL_isDealerPosting(posting);
  if (who === "dealer") {
    var allowed = ["courier", "date", "address", "phone", "packs", "unload", "comment", "status", "cb"], f = {};
    allowed.forEach(function (k) { if (data[k] !== undefined) f[k] = data[k]; });
    data = f;
  }
  if (isDl && data.comment !== undefined) {  // служебную строку берём с сервера, цену с клиента не принимаем
    var oldMeta = DL_meta(cur.comment) || {};
    data.comment = DL_withMeta(data.comment, oldMeta);
  }
  if (data.courier !== undefined) {
    var cn = String(data.courier || "").trim();
    if (cn && cn !== DL_UNASSIGNED && !DL_courierByName_(cn) && isDl) throw new Error("Неизвестный курьер: " + cn);
  }
  if (who === "courier" && cur.status === "Отменён" && data.status && data.status !== "Отменён") throw new Error("Заказ отменён");
  var next = updateRow(posting, data, who === "courier" ? (me.main ? "courier" : "courier2") : "admin");
  if (who === "courier" && !me.main) DL_notifyOwner_(cur, next, me.name);
  if (isDl) next = DL_afterChange_(cur, next);
  return next;
}

/** Пуш владельцу о действии доп. курьера (как notifyOwner, но с его именем) */
function DL_notifyOwner_(cur, next, name) {
  var base = {role: "owner", posting: next.posting, cb: next.cb, packs: next.packs, address: next.address}, n = null;
  if (next.status === "Доставлен" && cur.status !== "Доставлен")
    n = Object.assign(base, {type: "delivered", title: "✅ " + name + " доставил " + next.cb, text: next.packs + " · курьеру " + Math.round(Number(next.pay) || 0) + " ₽"});
  else if (next.status === "Согласован" && cur.status !== "Согласован")
    n = Object.assign(base, {type: "agreed", title: "🤝 " + name + ": " + next.cb + " согласовано" + (next.date ? " на " + next.date : ""), text: next.address});
  else if (next.date !== cur.date)
    n = Object.assign(base, {type: "date", title: "🗓 " + name + ": " + next.cb + " — " + (next.date || "без даты"), text: next.address});
  else if (next.courier_comment !== cur.courier_comment && next.courier_comment)
    n = Object.assign(base, {type: "comment", title: "💬 " + name + ": " + next.cb, text: next.courier_comment});
  if (!n) return;
  setNotice(n, "OWNER_NOTICE");
  push({}, "OWNER_SUBS", []);
}

/** После изменения дилерской строки: статус/курьер/дата → столбцы E и «Дата доставки» таблицы дилеров */
function DL_afterChange_(cur, next) {
  var meta = DL_meta(next.comment) || {};
  var name = String(next.courier || "").trim();
  var assigned = name && name !== DL_UNASSIGNED;
  var nowDone = next.status === "Доставлен", wasDone = cur.status === "Доставлен";
  var e;
  if (assigned && nowDone) e = name + " доставил";
  else if (assigned && (wasDone || name !== String(cur.courier || "").trim() || next.status !== cur.status) && next.status !== "Отменён") e = name + " доставит";
  var iso = DL_iso(DL_dateParts(next.date));
  var res = DL_writeBack_(meta.id || next.posting, e, iso !== (meta.jd || "") ? iso : undefined);
  if (res.e !== undefined) meta.e = res.e;
  if (res.jd !== undefined) meta.jd = res.jd;
  if (!nowDone && wasDone && meta.cash_done) meta.cash_done = "";
  next.comment = DL_withMeta(next.comment, meta);
  var g = DL_getRow_(next.posting);
  if (g) DL_putRow_(g.n, Object.assign(g.row, {comment: next.comment}));
  return next;
}

/* ---------- таблица дилеров ---------- */
function DL_ssId_() { return String(DL_props_().getProperty("DEALER_SHEET_ID") || DL_SS_ID_DEFAULT || "").trim(); }
function DL_book_() {
  var id = DL_ssId_();
  if (!id) throw new Error("Не задан ID таблицы дилеров (свойство DEALER_SHEET_ID)");
  return SpreadsheetApp.openById(id);
}
/** Ссылка на таблицу дилеров — только владельцу и менеджеру по дилерам (в публичном коде страницы её нет) */
function DL_meta_() {
  var last = null;
  try { last = JSON.parse(DL_props_().getProperty("DL_LAST_SYNC") || "null"); } catch (e) {}
  var gid = "";
  try { gid = String(DL_tab_().getSheetId()); } catch (e) {}
  return {table: "https://docs.google.com/spreadsheets/d/" + DL_ssId_() + "/edit" + (gid ? "#gid=" + gid : ""), last: last};
}
function DL_tab_() {
  var sh = DL_book_().getSheetByName(DL_TAB);
  if (!sh) throw new Error("В таблице дилеров нет вкладки «" + DL_TAB + "»");
  return sh;
}
/** Номера столбцов (1-based) по заголовкам; служебные создаются справа, если их нет */
function DL_cols_(sh, create) {
  var lastCol = Math.max(sh.getLastColumn(), 8);
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var cols = {};
  DL_HEADS.forEach(function (pair, i) {
    var j = head.findIndex(function (h) { return h.toLowerCase().indexOf(pair[1].toLowerCase()) === 0; });
    cols[pair[0]] = (j >= 0 && j < 12 ? j : i) + 1;
  });
  var idc = head.indexOf(DL_ID_HEAD), dc = head.indexOf(DL_DATE_HEAD);
  if ((idc < 0 || dc < 0) && create) {
    var right = head.length;
    while (right > 0 && !head[right - 1]) right--;
    right = Math.max(right, 8);
    if (idc < 0) { right++; sh.getRange(1, right).setValue(DL_ID_HEAD).setFontWeight("bold"); idc = right - 1; }
    if (dc < 0) { right++; sh.getRange(1, right).setValue(DL_DATE_HEAD).setFontWeight("bold"); dc = right - 1; }
    sh.getRange(1, idc + 1, sh.getMaxRows(), 1).setNumberFormat("@");
    sh.getRange(1, dc + 1, sh.getMaxRows(), 1).setNumberFormat("@");
  }
  cols.id = idc >= 0 ? idc + 1 : 0;
  cols.jd = dc >= 0 ? dc + 1 : 0;
  return cols;
}
/** Строки с данными; ID проставляются строкам без ID (если assign) */
function DL_readTab_(sh, cols, assign) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var width = Math.max(cols.id, cols.jd, 8);
  var vals = sh.getRange(2, 1, last - 1, width).getValues();
  var disp = sh.getRange(2, 1, last - 1, width).getDisplayValues();
  var maxId = 0, out = [];
  vals.forEach(function (r) { if (cols.id) maxId = Math.max(maxId, DL_idNum(r[cols.id - 1])); });
  var newIds = [];
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i], dv = disp[i];
    var g = function (k) { return v[cols[k] - 1]; }, gd = function (k) { return dv[cols[k] - 1]; };
    var any = [g("order"), g("address"), g("status"), g("phone"), g("comment")].some(function (x) { return String(x || "").trim() !== ""; });
    if (!any) continue;
    var id = cols.id ? String(v[cols.id - 1] || "").trim() : "";
    if (!DL_isDealerPosting(id)) {
      if (!assign || !cols.id) continue;
      id = DL_idOf(++maxId);
      newIds.push({row: i + 2, id: id});
    }
    out.push({id: id, row: i + 2, date: g("date"), order: gd("order"), address: gd("address"),
      price: g("price"), status: gd("status"), phone: gd("phone"), comment: gd("comment"), packs: gd("packs"),
      jd: cols.jd ? gd("jd") : ""});
  }
  newIds.forEach(function (x) { sh.getRange(x.row, cols.id).setValue(x.id); });
  return out;
}
/** В выпадающий список E добавить значения, которых нет (правило — как было, со строгой проверкой) */
function DL_ensureStatusValues_(sh, col, values) {
  var rule = sh.getRange(2, col).getDataValidation();
  var list = [];
  if (rule && rule.getCriteriaType() === SpreadsheetApp.DataValidationCriteriaType.VALUE_IN_LIST) list = rule.getCriteriaValues()[0].slice();
  else if (rule) return;  // правило другого типа — не трогаем
  var missing = values.filter(function (v) { return v && list.indexOf(v) < 0; });
  if (!missing.length) return;
  var b = SpreadsheetApp.newDataValidation().requireValueInList(list.concat(missing), true);
  b.setAllowInvalid(rule ? rule.getAllowInvalid() : false);
  sh.getRange(2, col, sh.getMaxRows() - 1, 1).setDataValidation(b.build());
}
/** Запись в таблицу дилеров по ID: e — новый статус E (или undefined), iso — дата (или undefined) */
function DL_writeBack_(id, e, iso) {
  var res = {};
  if (e === undefined && iso === undefined) return res;
  try {
    var sh = DL_tab_(), cols = DL_cols_(sh, true);
    var ids = sh.getRange(1, cols.id, sh.getLastRow(), 1).getDisplayValues();
    var r = ids.findIndex(function (x) { return String(x[0]).trim() === id; });
    if (r < 1) return res;
    if (e !== undefined) {
      var curE = String(sh.getRange(r + 1, cols.status).getDisplayValue()).trim();
      if (curE !== e) {
        DL_ensureStatusValues_(sh, cols.status, [e]);
        sh.getRange(r + 1, cols.status).setValue(e);
      }
      res.e = e;
    }
    if (iso !== undefined && cols.jd) { sh.getRange(r + 1, cols.jd).setNumberFormat("@").setValue(iso); res.jd = iso; }
  } catch (err) { console.error("Дилеры: запись в таблицу дилеров не удалась: " + err); }
  return res;
}

/* ---------- геокодер ---------- */
function DL_geocode_(address) {
  var a = String(address || "").trim();
  if (!a || DL_addressSuspicious(a)) return null;
  try {
    var res = Maps.newGeocoder().setRegion("ru").setLanguage("ru").geocode(a + ", Россия");
    var r = res && res.results && res.results[0];
    if (!r) return null;
    var ll = r.geometry.location;
    if (ll.lat < 54 || ll.lat > 57.5 || ll.lng < 35 || ll.lng > 40.5) return null;  // только Москва и область
    return {lat: String(Math.round(ll.lat * 1e6) / 1e6), lon: String(Math.round(ll.lng * 1e6) / 1e6)};
  } catch (e) { console.error("Дилеры: геокодер: " + e); return null; }
}

/* ---------- синхронизация ---------- */
/** opt: {notify, dry, setup}. Импорт без пушей курьеру: курьеру уходит только «Отправить курьеру». */
function DL_sync_(opt) {
  opt = opt || {};
  var stats = {added: 0, updated: 0, delivered: 0, cancelled: 0, ids: 0, dates: 0, geo: 0, check: 0, total: 0};
  var tab = DL_tab_(), cols, src;
  try {
    cols = DL_cols_(tab, !opt.dry);
    src = DL_readTab_(tab, cols, !opt.dry);
  } catch (err) {
    if (!DL_noEdit_(err)) throw err;
    var e2 = DL_accessError_();
    if (!opt.dry) DL_props_().setProperty("DL_LAST_SYNC", JSON.stringify({error: "edit", message: e2.message, at: now()}));
    if (opt.setup) throw e2;
    console.error("Дилеры: " + e2.message);
    return {error: "edit", message: e2.message};
  }
  stats.total = src.length;
  var sh = sheet();
  var rows = listRows(), idx = {};
  rows.forEach(function (r, i) { if (DL_isDealerPosting(r.posting)) idx[r.posting] = r; });
  var postCol = sheet().getRange(1, KEYS.indexOf("posting") + 1, Math.max(sh.getLastRow(), 1), 1).getDisplayValues();
  var rowNo = {};
  postCol.forEach(function (r, i) { if (DL_isDealerPosting(r[0])) rowNo[String(r[0]).trim()] = i + 1; });
  var geoLeft = DL_GEO_PER_RUN, seen = {}, appends = [], jdWrites = [];

  src.forEach(function (s) {
    seen[s.id] = true;
    var b = DL_build(s);
    if (b.meta.check.length) stats.check++;
    var cur = idx[s.id];
    if (!cur) {
      var row = {sent: "", cb: b.cb, posting: s.id, status: b.status, courier: b.courier, date: b.date, address: b.address,
        phone: b.phone, ext: "", packs: b.packs, unload: "", delivery: "", lift: "", pay: "0",
        comment: DL_comment(b), courier_comment: "", delivered_at: b.done ? ((b.date || DL_dmy(DL_dateParts(b.meta.ordered)) || now().slice(0, 10)) + " 00:00") : "", lat: "", lon: ""};
      if (!b.done && geoLeft > 0) { var ll = DL_geocode_(b.address); geoLeft--; if (ll) { row.lat = ll.lat; row.lon = ll.lon; stats.geo++; } }
      appends.push(row); stats.added++;
      if (b.iso && !s.jd) jdWrites.push({row: s.row, iso: b.iso});
      return;
    }
    var meta = DL_meta(cur.comment) || {};
    var next = Object.assign({}, cur), changed = false;
    if (meta.h !== b.meta.h) {  // дилер правил строку
      var keep = {cash_done: meta.cash_done || "", sent: meta.sent || "", e: meta.e, jd: meta.jd};
      if (cur.address !== b.address) { next.address = b.address; next.lat = ""; next.lon = ""; }
      next.cb = b.cb; next.phone = b.phone || cur.phone; next.packs = b.packs || cur.packs;
      var mergedMeta = Object.assign({}, b.meta, {cash_done: keep.cash_done, sent: keep.sent, jd: keep.jd != null ? keep.jd : b.meta.jd});
      next.comment = DL_comment(b, mergedMeta);
      meta = mergedMeta; changed = true;
    }
    // дата: «Дата доставки» в таблице дилеров ↔ дата у нас
    var jdNow = DL_iso(DL_dateParts(s.jd)), ours = DL_iso(DL_dateParts(cur.date));
    if (jdNow && jdNow !== (meta.jd || "")) {         // дилер поменял дату в таблице
      next.date = DL_dmy(DL_dateParts(jdNow)); meta.jd = jdNow; changed = true;
    } else if (!jdNow && !ours && b.iso) {            // дата нашлась в комментарии
      next.date = DL_dmy(DL_dateParts(b.iso)); meta.jd = b.iso; jdWrites.push({row: s.row, iso: b.iso}); changed = true;
    } else if (ours && ours !== jdNow) {              // мы поменяли дату — отдаём дилеру
      jdWrites.push({row: s.row, iso: ours}); meta.jd = ours; changed = true;
    }
    // статус E поменял дилер
    var st = DL_parseStatus(s.status);
    if (st.raw !== (meta.e || "")) {
      if (st.done && cur.status !== "Доставлен") {
        next.status = "Доставлен"; next.delivered_at = now(); stats.delivered++;
        if (!cur.courier || cur.courier === DL_UNASSIGNED) next.courier = st.name;
      } else if (!st.done && st.name) {
        if (!next.sent) meta.want = st.name;  // желаемый курьер — подсказка в «Отправить курьеру»
        if (cur.status === "Доставлен" && String(cur.courier).trim() === st.name) { next.status = "Согласован"; next.delivered_at = ""; }
      }
      meta.e = st.raw; changed = true;
    }
    if (cur.status === "Отменён" && !st.done && meta.cancelled_missing) { next.status = "Новый"; delete meta.cancelled_missing; changed = true; }
    if (!next.lat && next.status !== "Доставлен" && next.status !== "Отменён" && geoLeft > 0) {
      var ll2 = DL_geocode_(next.address); geoLeft--;
      if (ll2) { next.lat = ll2.lat; next.lon = ll2.lon; stats.geo++; changed = true; }
    }
    if (changed) {
      next.comment = DL_withMeta(next.comment, meta);
      if (!opt.dry && rowNo[s.id]) DL_putRow_(rowNo[s.id], next);
      stats.updated++;
    }
  });

  // строки, исчезнувшие из таблицы дилеров → «Отменён»
  Object.keys(idx).forEach(function (id) {
    var r = idx[id];
    if (seen[id] || r.status === "Доставлен" || r.status === "Отменён") return;
    var m = DL_meta(r.comment) || {};
    m.cancelled_missing = true;
    var next = Object.assign({}, r, {status: "Отменён", comment: DL_withMeta(r.comment, m)});
    if (!opt.dry && rowNo[id]) DL_putRow_(rowNo[id], next);
    stats.cancelled++;
    if (opt.notify && !opt.dry) DL_pushCourier_(r.courier, {type: "remind", posting: id, cb: r.cb, text: "Дилер отменил заказ " + r.cb});
  });

  if (!opt.dry) {
    if (appends.length) {
      var start = sh.getLastRow() + 1;
      sh.getRange(start, 1, appends.length, KEYS.length).setNumberFormat("@")
        .setValues(appends.map(function (row) { return KEYS.map(function (k) { return cell(k, row[k]); }); }));
    }
    if (jdWrites.length && cols.jd) jdWrites.forEach(function (w) { tab.getRange(w.row, cols.jd).setNumberFormat("@").setValue(w.iso); stats.dates++; });
  }
  stats.at = now();
  if (!opt.dry) DL_props_().setProperty("DL_LAST_SYNC", JSON.stringify(stats));
  return stats;
}

/* ---------- действия ---------- */
function DL_pushCourier_(name, notice) {
  var c = DL_courierByName_(name);
  if (!c) return 0;
  setNotice(notice, c.main ? "NOTICE" : "NOTICE_" + c.cid);
  return push({}, c.main ? "SUBS" : "SUBS_" + c.cid);
}

/** «Отправить курьеру»: курьер, цена курьеру (только админ), пуш выбранному курьеру, E = «<Имя> доставит» */
function DL_send_(posting, d, isAdmin) {
  if (!DL_isDealerPosting(posting)) throw new Error("Это не заказ дилера");
  var c = DL_courierByName_(d.courier);
  if (!c) throw new Error("Выберите курьера");
  var g = DL_getRow_(posting);
  if (!g) throw new Error("Заказ " + posting + " не найден");
  var cur = g.row, next = Object.assign({}, cur);
  if (cur.status === "Доставлен") throw new Error("Заказ уже доставлен");
  next.courier = c.name;
  if (cur.status === "Отменён") next.status = "Новый";
  if (d.date !== undefined) next.date = unq(d.date);
  if (isAdmin) {
    if (d.delivery !== undefined) next.delivery = String(Math.max(0, Math.round(Number(d.delivery) || 0)));
    if (d.lift !== undefined) next.lift = String(Math.max(0, Math.round(Number(d.lift) || 0)));
  }
  next.sent = now();
  var meta = DL_meta(next.comment) || {};
  meta.sent = next.sent;
  next.comment = DL_withMeta(next.comment, meta);
  DL_putRow_(g.n, next);
  next = DL_afterChange_(cur, next);
  var pushed = d.notify === false ? 0 : DL_pushCourier_(c.name, {type: "new", posting: next.posting, cb: next.cb, packs: next.packs, address: next.address, unload: next.unload});
  return {row: next, pushed: pushed};
}

function DL_cashDone_(posting, done) {
  var g = DL_getRow_(posting);
  if (!g || !DL_isDealerPosting(posting)) throw new Error("Заказ не найден");
  var meta = DL_meta(g.row.comment) || {};
  meta.cash_done = done ? now() : "";
  g.row.comment = DL_withMeta(g.row.comment, meta);
  DL_putRow_(g.n, g.row);
  return g.row;
}

/** Напоминание по заказу доп. курьера — ему, а не Рашаду */
function DL_remindExtra_(posting, text) {
  var g = DL_getRow_(posting);
  if (!g) return undefined;
  var c = DL_courierByName_(g.row.courier);
  if (!c || c.main) return undefined;
  var r = g.row;
  setNotice({type: "remind", posting: r.posting, cb: r.cb, packs: r.packs, address: r.address, text: String(text || "").slice(0, 300)}, "NOTICE_" + c.cid);
  return {pushed: push({}, "SUBS_" + c.cid)};
}

/** Геопозиция доп. курьера: последние 50 точек в свойстве GEO_<id> */
function DL_ping_(me, data) {
  var key = "GEO_" + me.cid, rows = [];
  try { rows = JSON.parse(DL_props_().getProperty(key) || "[]"); } catch (e) {}
  rows = rows.concat([normalizeHeartbeat(data, Date.now())]).slice(-50);
  DL_props_().setProperty(key, JSON.stringify(rows));
  return rows[rows.length - 1];
}
function DL_whereAll_() {
  var out = {};
  DL_couriers_().forEach(function (c) {
    if (c.main) { out[c.name] = actionWhere(); return; }
    var rows = [];
    try { rows = JSON.parse(DL_props_().getProperty("GEO_" + c.cid) || "[]"); } catch (e) {}
    out[c.name] = {latest: rows.length ? rows[rows.length - 1] : null, track: rows.filter(function (p) { return p.lat != null; })};
  });
  return out;
}

/* ================= Запуск из редактора ================= */

function DL_me_() { try { return Session.getEffectiveUser().getEmail() || "аккаунт скрипта"; } catch (e) { return "аккаунт скрипта"; } }
function DL_noEdit_(err) { return /permission|доступ|прав|not have|denied|access/i.test(String(err && err.message || err)); }
function DL_accessError_() {
  return new Error("Нет прав на редактирование таблицы дилеров у " + DL_me_() +
    ". Владелец таблицы должен открыть «Настройки доступа» и дать этому аккаунту роль «Редактор». Ничего не изменено.");
}

/** Один раз: копия вкладки, служебные столбцы и ID, значения выпадающего списка, импорт истории без пушей, триггер 5 мин */
function dealerSetup() {
  var book = DL_book_(), tab = DL_tab_();
  var stamp = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  var hasBackup = book.getSheets().some(function (s) { return s.getName().indexOf(DL_TAB + "_backup_") === 0; });
  try { if (!hasBackup) tab.copyTo(book).setName(DL_TAB + "_backup_" + stamp); }
  catch (err) { if (DL_noEdit_(err)) throw DL_accessError_(); throw err; }
  var cols = DL_cols_(tab, true);
  var names = DL_couriers_().map(function (c) { return c.name; });
  var vals = [];
  names.forEach(function (n) { vals.push(n + " доставит", n + " доставил"); });
  DL_ensureStatusValues_(tab, cols.status, vals);
  var stats = DL_lock_(function () { return DL_sync_({notify: false, setup: true}); });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === DL_TICK_FN) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(DL_TICK_FN).timeBased().everyMinutes(5).create();
  console.log("Дилеры: готово " + JSON.stringify(stats));
  return stats;
}

/** Триггер каждые 5 минут */
function dealerSyncTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) { console.log("Дилеры: занято, пропуск"); return; }
  try { return DL_sync_({notify: true}); }
  catch (e) { console.error("Дилеры: синхронизация: " + e); }
  finally { lock.releaseLock(); }
}

/** Сухой прогон — ничего не пишет; смотреть «Журнал выполнения» */
function dealerSyncTest() {
  var stats = DL_sync_({dry: true});
  console.log(JSON.stringify(stats));
  return stats;
}

function dealerUninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === DL_TICK_FN) ScriptApp.deleteTrigger(t); });
}

if (typeof module !== "undefined") module.exports = {DL_parseStatus: DL_parseStatus, DL_parsePhone: DL_parsePhone, DL_parseDate: DL_parseDate,
  DL_parseCash: DL_parseCash, DL_parseTime: DL_parseTime, DL_parsePacks: DL_parsePacks, DL_cbOf: DL_cbOf, DL_build: DL_build,
  DL_comment: DL_comment, DL_meta: DL_meta, DL_withMeta: DL_withMeta, DL_visibleFor: DL_visibleFor, DL_forCourier: DL_forCourier,
  DL_forDealer: DL_forDealer, DL_paysFilter: DL_paysFilter, DL_idOf: DL_idOf, DL_isDealerPosting: DL_isDealerPosting,
  DL_addressSuspicious: DL_addressSuspicious, DL_dateParts: DL_dateParts, DL_UNASSIGNED: DL_UNASSIGNED};
