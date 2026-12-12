/**
 * «Дилеры» — заказы из таблицы « Заказы Дилеры» (вкладка «Данные») в общем листе «Доставки».
 *
 * Нужен Couriers.gs (реестр курьеров и распределение) и строка в начале route() Код.gs (см. dealers-install.md).
 * Секретов здесь нет: ключ менеджера по дилерам — в свойстве скрипта DEALER_KEY (≥ 24 символов).
 *
 * Без прав редактора на таблицу дилеров работает «только чтение»: заказы подтягиваются (ID строк хранятся
 * у нас, свойство DL_ROW_KEYS), а отметки «доставил», ID и даты в таблицу дилеров не пишутся — их допишет
 * dealerSetup(), когда аккаунт скрипта получит доступ «Редактор».
 *
 * Строка дилера в «Доставках»: posting = «DL-0001» (стабильный ID строки из колонки «ID строки»),
 * служебные данные — строкой «Дилер: {json}» в комментарии (цена дилера, наличные, отметки «проверь»).
 * Столбцы A–H таблицы дилеров не трогаем, кроме E (выпадающий список статуса) — туда пишем «<Имя> доставит/доставил».
 *
 * Разовые функции в редакторе: dealerSetup() — импорт истории БЕЗ пушей и триггер; при правах редактора ещё копия вкладки,
 * служебные столбцы, ID и значения выпадающего списка.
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

// Подробный состав из 1С имеет приоритет над кратким количеством из столбца H.
// Поддерживаем и старые листы, где перед весом нет отдельного итога.
function DL_hasPackingList(value) {
  return /\d+\s*уп.*\|\s*Вес 1С:\s*\d+(?:[.,]\d+)?\s*кг$/i.test(String(value || "").trim());
}

function DL_parsePacks(h, text) {
  var hs = String(h == null ? "" : h).trim();
  if (DL_hasPackingList(hs)) return hs;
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

/**
 * Подготовка нового заказа дилера, созданного прямо в программе (вместо ручного ввода в Google Таблицу).
 * Возвращает чистые поля для записи и в таблицу «Заказы Дилеры», и в лист «Доставки», с тем же хешем h, что и DL_build.
 */
function DL_prepareCreate(d, id, todayIso, courierName) {
  d = d || {};
  var addr = String(d.address || "").replace(/\s+/g, " ").trim();
  if (!addr) throw new Error("Укажите адрес доставки");
  var rawOrder = String(d.order != null ? d.order : d.cb || "").trim();
  if (/^\d+$/.test(rawOrder)) rawOrder = "ЦБ-" + rawOrder;
  var cb = DL_cbOf(rawOrder) || rawOrder || id;
  var orderCell = rawOrder || cb;
  var ph = DL_parsePhone(d.phone);
  var phoneClean = ph.phone || String(d.phone || "").trim();
  var rawPacks = String(d.packs || "").trim();
  var packsCell = /^\d+$/.test(rawPacks) ? rawPacks + " уп" : rawPacks;
  var packsNorm = DL_parsePacks(packsCell, "") || packsCell;
  var dp = DL_dateParts(d.date);
  var dateIso = dp && DL_validParts(dp) ? DL_iso(dp) : "";
  var dateDmy = dp && DL_validParts(dp) ? DL_dmy(dp) : "";
  var time = String(d.time || "").trim();
  var unload = String(d.unload || "").trim();
  var foreman = String(d.foreman || "").trim();
  var note = String(d.note || "").trim();
  var priceStr = String(d.price == null ? "" : d.price).replace(/[^\d]/g, "");
  var priceVal = priceStr === "" ? "" : Number(priceStr) || 0;
  var cashVal = Math.max(0, Math.round(Number(String(d.cash == null ? "" : d.cash).replace(/[^\d.]/g, "")) || 0));
  var eVal = courierName ? (courierName + " доставит") : "";
  // Текст комментария в таблице дилеров — читаемый человеком и совместимый с парсерами DL_build
  var sheetBits = [];
  if (note) sheetBits.push(note);
  if (unload && unload !== "Нет") sheetBits.push("Разгрузка: " + unload);
  if (time) sheetBits.push("Время: " + time);
  if (cashVal > 0) sheetBits.push("Взять наличными = " + cashVal + " р");
  if (dateDmy) sheetBits.push("Доставка " + dateDmy);
  var sheetComment = sheetBits.join(" · ");
  var ordParts = DL_dateParts(todayIso);
  var todayDmy = ordParts ? DL_dmy(ordParts) : "";
  var h = DL_hash([todayIso || "", orderCell, addr, priceVal, phoneClean, sheetComment, packsCell].join("|"));
  var check = [];
  if (!dateIso) check.push("date");
  if (ph.bad) check.push("phone");
  if (DL_addressSuspicious(addr)) check.push("address");
  if (priceVal === "" || priceVal === 0) check.push("price");
  if (!courierName) check.push("status");
  if (ph.extra.length) note = (note ? note + "\n" : "") + "Ещё телефон: " + ph.extra.join(", ");
  var meta = {
    id: id, row: 0, price: priceVal, cash: cashVal, check: check, want: "",
    ordered: todayIso || "", jd: dateIso, e: eVal, h: h
  };
  var commentLines = [
    note,
    time && ("Время доставки: " + time),
    foreman && ("Телефон прораба: " + foreman),
    DL_LINE + JSON.stringify(meta)
  ].filter(Boolean).join("\n");
  return {
    id: id, cb: cb, address: addr, phone: ph.phone || phoneClean, packs: packsNorm,
    date: dateDmy, dateIso: dateIso, time: time, unload: unload, foreman: foreman, note: note,
    price: priceVal, cash: cashVal, eVal: eVal, meta: meta, comment: commentLines,
    sheet: {date: todayDmy, order: orderCell, address: addr, price: priceVal, status: eVal, phone: phoneClean, comment: sheetComment, packs: packsCell, id: id, jd: dateIso}
  };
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

/* ================= Apps Script ================= */

function DL_props_() { return PropertiesService.getScriptProperties(); }
function DL_lock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Курьер по имени — из общего реестра (Couriers.gs) */
function DL_courierByName_(name) { return MC_byName(MC_registry_(), name); }

/** Роль по ключу: admin | dealer; курьеров разбирает Couriers.gs (courierRoute) */
function DL_whoami_(key) {
  if (!key) return null;
  try { if (role(key) === "admin") return {role: "admin"}; } catch (e) { /* не админ */ }
  var dk = DL_props_().getProperty("DEALER_KEY");
  if (dk && dk.length >= 24 && key === dk) return {role: "dealer"};
  return null;
}

/** Хук из route() (до Couriers.gs): ответ — или undefined, чтобы дальше разобрали курьеры / route() */
function dealerRoute(req) {
  var me = DL_whoami_(req.key);
  if (!me) return undefined;
  var a = req.action;
  if (me.role === "admin") {
    if (a === "dealer_meta") return DL_meta_();
    if (a === "dealer_create") return DL_lock_(function () { return DL_create_(req.data || {}, me); });
    if (a === "dealer_send") return DL_lock_(function () { return DL_send_(req.posting, req.data || {}, me); });
    if (a === "dealer_sync") return DL_lock_(DL_syncAndAssign_);
    if (a === "cash_done") return DL_lock_(function () { return DL_cashDone_(req.posting, req.done !== false); });
    return undefined;
  }
  // менеджер по дилерам: только строки DL, без выплат и денег магазина
  if (a === "me") return {role: "dealer", name: "Менеджер по дилерам"};
  if (a === "list") {
    var rows = MC_read_().rows.filter(function (r) { return DL_isDealerPosting(r.posting); });
    return (typeof MC_aaRows_ === "function" ? MC_aaRows_(rows) : rows.map(MC_strip_)).map(DL_forDealer);
  }
  if (a === "couriers") return MC_couriers_(false).filter(function (c) { return c.active; });
  if (a === "dealer_meta") return DL_meta_();
  if (a === "dealer_create") { var cr = DL_lock_(function () { return DL_create_(req.data || {}, me); }); cr.row = DL_forDealer(cr.row); return cr; }
  if (a === "dealer_send") { var out = DL_lock_(function () { return DL_send_(req.posting, req.data || {}, me); }); out.row = DL_forDealer(out.row); return out; }
  if (a === "assign") return DL_lock_(function () {
    var o = req.courier_id === "auto" ? MC_assignAuto_(req.postings || [], req.expect || {}, req.data || {}, me)
      : MC_assign_(req.postings || [], req.courier_id, req.expect || {}, req.data || {}, me);
    o.rows = o.rows.map(DL_forDealer);
    return o;
  });
  if (a === "transfer_resolve") {
    var tr = DL_lock_(function () { return MC_resolveTransfer_(req.posting, req.data || {}, me); });
    tr.row = DL_forDealer(tr.row);
    return tr;
  }
  if (a === "dealer_sync") return DL_lock_(DL_syncAndAssign_);
  if (a === "cash_done") return DL_lock_(function () { return DL_forDealer(DL_cashDone_(req.posting, req.done !== false)); });
  if (a === "update") {
    if (!DL_isDealerPosting(req.posting)) throw new Error("Нет доступа");
    return DL_forDealer(DL_lock_(function () { return MC_update_(req.posting, req.data || {}, me); }));
  }
  if (a === "notice") return null;
  if (a === "payments") return [];
  if ((a === "upload_doc" || a === "delete_doc" || a === "get_doc") && typeof MC_docAction_ === "function") return MC_docAction_(a, req, me);  // накладные — только DL-…
  throw new Error("Нет доступа");
}

/* ---------- строки листа «Доставки» (через Couriers.gs: ID курьера и версия строки) ---------- */
function DL_getRow_(posting) {
  var f = MC_find_(posting);
  return f.row ? {n: f.row._n, row: f.row} : null;
}
function DL_putRow_(n, row) {
  row.courier_id = MC_cidOf({courier_id: row.courier_id, courier: row.courier}, MC_registry_());
  row.ver = String((Number(row.ver) || 0) + 1);
  MC_put_(sheet(), n, row);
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
  return {table: "https://docs.google.com/spreadsheets/d/" + DL_ssId_() + "/edit" + (gid ? "#gid=" + gid : ""), last: last, account: DL_me_()};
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
/**
 * Строки с данными. ID: из столбца «ID строки»; если его нет или писать нельзя — по отпечатку (дата A + текст B)
 * из свойства DL_ROW_KEYS, иначе по номеру строки с той же датой, иначе новый. assign — запоминать/писать ID.
 */
function DL_readTab_(sh, cols, assign, ro, floorMax) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var width = Math.max(cols.id, cols.jd, 8);
  var vals = sh.getRange(2, 1, last - 1, width).getValues();
  var disp = sh.getRange(2, 1, last - 1, width).getDisplayValues();
  var map = DL_loadMap_(), maxId = Math.max(map.max || 0, floorMax || 0), out = [], used = {}, changed = false;
  Object.keys(map.ids).forEach(function (fp) { maxId = Math.max(maxId, DL_idNum(map.ids[fp][0])); });
  vals.forEach(function (r) { if (cols.id) maxId = Math.max(maxId, DL_idNum(r[cols.id - 1])); });
  var newIds = [];
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i], dv = disp[i];
    var g = function (k) { return v[cols[k] - 1]; }, gd = function (k) { return dv[cols[k] - 1]; };
    var any = [g("order"), g("address"), g("status"), g("phone"), g("comment")].some(function (x) { return String(x || "").trim() !== ""; });
    if (!any) continue;
    var fp = DL_fp(g("date"), gd("order")), dIso = DL_iso(DL_dateParts(g("date")));
    var id = cols.id ? String(v[cols.id - 1] || "").trim() : "";
    if (!DL_isDealerPosting(id)) {
      id = map.ids[fp] && !used[map.ids[fp][0]] ? map.ids[fp][0] : DL_mapByRow_(map, i + 2, dIso, used);
      if (!id) id = DL_idOf(++maxId);
      if (assign && cols.id && !ro) newIds.push({row: i + 2, id: id});
    }
    used[id] = true;
    var cur = map.ids[fp];
    if (!cur || cur[0] !== id || cur[1] !== i + 2 || cur[2] !== dIso) { map.ids[fp] = [id, i + 2, dIso]; changed = true; }
    out.push({id: id, row: i + 2, date: g("date"), order: gd("order"), address: gd("address"),
      price: g("price"), status: gd("status"), phone: gd("phone"), comment: gd("comment"), packs: gd("packs"),
      jd: cols.jd ? gd("jd") : ""});
  }
  if (maxId !== map.max) { map.max = maxId; changed = true; }
  if (assign && changed) DL_saveMap_(map, used);
  newIds.forEach(function (x) { sh.getRange(x.row, cols.id).setValue(x.id); });
  return out;
}
/** Отпечаток строки дилера для режима «только чтение» */
function DL_fp(date, order) {
  return DL_hash((DL_iso(DL_dateParts(date)) || String(date || "")) + "|" + String(order || "").replace(/\s+/g, " ").trim().toLowerCase());
}
function DL_mapByRow_(map, row, dIso, used) {
  var hit = "";
  Object.keys(map.ids).forEach(function (fp) { var x = map.ids[fp]; if (!hit && x[1] === row && x[2] === dIso && !used[x[0]]) hit = x[0]; });
  return hit;
}
/** Запомнить, что ID до n уже занят (заказ создан в программе) */
function DL_bumpMax_(n) {
  if (!(n > 0)) return;
  var map = DL_loadMap_();
  if (n <= (map.max || 0)) return;
  map.max = n;
  var used = {};
  Object.keys(map.ids).forEach(function (fp) { used[map.ids[fp][0]] = true; });
  DL_saveMap_(map, used);
}
function DL_loadMap_() {
  var p = DL_props_(), n = Number(p.getProperty("DL_ROW_KEYS_N") || 0), txt = "";
  for (var i = 0; i < n; i++) txt += p.getProperty("DL_ROW_KEYS_" + i) || "";
  try { var m = JSON.parse(txt || "{}"); return {ids: m.ids || {}, max: m.max || 0}; } catch (e) { return {ids: {}, max: 0}; }
}
function DL_saveMap_(map, used) {
  var ids = {};
  Object.keys(map.ids).forEach(function (fp) { if (used[map.ids[fp][0]]) ids[fp] = map.ids[fp]; });  // исчезнувшие строки забываем
  var txt = JSON.stringify({ids: ids, max: map.max}), p = DL_props_(), parts = [];
  for (var i = 0; i < txt.length; i += 8000) parts.push(txt.slice(i, i + 8000));
  var old = Number(p.getProperty("DL_ROW_KEYS_N") || 0);
  parts.forEach(function (x, i) { p.setProperty("DL_ROW_KEYS_" + i, x); });
  for (var j = parts.length; j < old; j++) p.deleteProperty("DL_ROW_KEYS_" + j);
  p.setProperty("DL_ROW_KEYS_N", String(parts.length));
}
/** В выпадающий список E добавить значения, которых нет (правило — как было, со строгой проверкой) */
function DL_ensureStatusValues_(sh, col, values) {
  var rule = sh.getRange(2, col).getDataValidation();
  var list = [];
  if (rule && rule.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) list = rule.getCriteriaValues()[0].slice();
  else if (rule) return;  // правило другого типа — не трогаем
  var missing = values.filter(function (v) { return v && list.indexOf(v) < 0; });
  if (!missing.length) return;
  var b = SpreadsheetApp.newDataValidation().requireValueInList(list.concat(missing), true);
  b.setAllowInvalid(rule ? rule.getAllowInvalid() : false);
  sh.getRange(2, col, sh.getMaxRows() - 1, 1).setDataValidation(b.build());
}
/** Запись в таблицу дилеров по ID: e — новый статус E (или undefined), iso — дата (или undefined) */
var DL_RO_NOW = null;  // true — в этом запуске писать в таблицу дилеров нельзя
function DL_isRo_() {
  if (DL_RO_NOW !== null) return DL_RO_NOW;
  try { var last = JSON.parse(DL_props_().getProperty("DL_LAST_SYNC") || "null"); DL_RO_NOW = !!(last && (last.ro || last.error === "edit")); }
  catch (e) { DL_RO_NOW = false; }
  return DL_RO_NOW;
}
function DL_writeBack_(id, e, iso) {
  var res = {};
  if (e === undefined && iso === undefined) return res;
  if (DL_isRo_()) return res;  // нет прав редактора — допишет синхронизация, когда права появятся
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
  } catch (err) {
    if (DL_noEdit_(err)) DL_RO_NOW = true;
    console.error("Дилеры: запись в таблицу дилеров не удалась: " + err);
  }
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
  var tab, cols, src, ro = false;
  try { tab = DL_tab_(); }
  catch (err) {
    var msg = "Нет доступа к таблице дилеров у " + DL_me_() + ": нужен хотя бы просмотр. " + String(err && err.message || err);
    if (!opt.dry) DL_props_().setProperty("DL_LAST_SYNC", JSON.stringify({error: "read", message: msg, at: now()}));
    if (opt.setup) throw new Error(msg);
    console.error("Дилеры: " + msg);
    return {error: "read", message: msg};
  }
  var all = MC_read_(), sh = all.sh, reg = all.reg, idx = {}, rowNo = {};
  // новые строки таблицы не должны получить ID заказов, созданных в программе (DL-0072…): берём максимум и из «Доставок»
  var delivMax = 0;
  all.rows.forEach(function (r) { if (DL_isDealerPosting(r.posting)) delivMax = Math.max(delivMax, DL_idNum(r.posting)); });
  try { cols = DL_cols_(tab, !opt.dry); }
  catch (err) { if (!DL_noEdit_(err)) throw err; ro = true; cols = DL_cols_(tab, false); }
  try { src = DL_readTab_(tab, cols, !opt.dry, ro, delivMax); }
  catch (err) { if (!DL_noEdit_(err)) throw err; ro = true; src = DL_readTab_(tab, cols, !opt.dry, true, delivMax); }
  DL_RO_NOW = ro;
  stats.ro = ro;
  stats.total = src.length;
  all.rows.forEach(function (r) { if (DL_isDealerPosting(r.posting)) { idx[r.posting] = r; rowNo[r.posting] = r._n; } });
  var geoLeft = DL_GEO_PER_RUN, seen = {}, appends = [], jdWrites = [], eWrites = [], sheetReassigns = [], sheetReassignedMap = {};

  src.forEach(function (s) {
    seen[s.id] = true;
    var b = DL_build(s);
    if (b.meta.check.length) stats.check++;
    var cur = idx[s.id];
    if (!cur) {
      var row = {sent: "", cb: b.cb, posting: s.id, status: b.status, courier: b.courier, date: b.date, address: b.address,
        phone: b.phone, ext: "", packs: b.packs, unload: "", delivery: "", lift: "", pay: "0",
        comment: DL_comment(b), courier_comment: "", ver: "1", delivered_at: b.done ? ((b.date || DL_dmy(DL_dateParts(b.meta.ordered)) || now().slice(0, 10)) + " 00:00") : "", lat: "", lon: ""};
      if (!b.done && geoLeft > 0) { var ll = DL_geocode_(b.address); geoLeft--; if (ll) { row.lat = ll.lat; row.lon = ll.lon; stats.geo++; } }
      appends.push(row); stats.added++;
      if (b.iso && !s.jd && !ro && cols.jd) jdWrites.push({row: s.row, iso: b.iso});
      return;
    }
    var meta = DL_meta(cur.comment) || {};
    var next = Object.assign({}, cur), changed = false;
    if (meta.h !== b.meta.h) {  // дилер правил строку
      var keep = {cash_done: meta.cash_done || "", sent: meta.sent || "", e: meta.e, jd: meta.jd};
      if (cur.address !== b.address) { next.address = b.address; next.lat = ""; next.lon = ""; }
      next.cb = b.cb; next.phone = b.phone || cur.phone;
      if (!DL_hasPackingList(cur.packs)) next.packs = b.packs || cur.packs;
      var mergedMeta = Object.assign({}, b.meta, {cash_done: keep.cash_done, sent: keep.sent, jd: keep.jd != null ? keep.jd : b.meta.jd});
      next.comment = DL_comment(b, mergedMeta);
      meta = mergedMeta; changed = true;
    }
    // дата: «Дата доставки» в таблице дилеров ↔ дата у нас
    var jdNow = DL_iso(DL_dateParts(s.jd)), ours = DL_iso(DL_dateParts(cur.date));
    if (jdNow && jdNow !== (meta.jd || "")) {         // дилер поменял дату в таблице
      next.date = DL_dmy(DL_dateParts(jdNow)); meta.jd = jdNow; changed = true;
    } else if (!jdNow && !ours && b.iso) {            // дата нашлась в комментарии
      next.date = DL_dmy(DL_dateParts(b.iso)); changed = true;
      if (!ro && cols.jd) { meta.jd = b.iso; jdWrites.push({row: s.row, iso: b.iso}); }
    } else if (ours && ours !== jdNow && !ro && cols.jd) {  // мы поменяли дату — отдаём дилеру
      jdWrites.push({row: s.row, iso: ours}); meta.jd = ours; changed = true;
    }
    // статус E поменял менеджер / дилер в таблице
    var st = DL_parseStatus(s.status);
    if (st.raw !== (meta.e || "")) {
      if (st.done && cur.status !== "Доставлен") {
        next.status = "Доставлен"; next.delivered_at = now(); stats.delivered++;
        if (!cur.courier || cur.courier === DL_UNASSIGNED) next.courier = st.name;
      } else if (!st.done && st.name) {
        var wantC = MC_byName(reg, st.name);
        if (wantC && wantC.active !== false && (next.sent || (cur.courier_id && cur.courier !== DL_UNASSIGNED))) {
          if (cur.courier_id !== wantC.id && cur.status !== "Доставлен") {
            sheetReassigns.push({id: s.id, cid: wantC.id});
            sheetReassignedMap[s.id] = true;
          }
        } else if (!next.sent) {
          meta.want = st.name;  // желаемый курьер нового заказа — приоритет при назначении
        }
        if (cur.status === "Доставлен" && String(cur.courier).trim() === st.name) { next.status = "Согласован"; next.delivered_at = ""; }
      }
      meta.e = st.raw; changed = true;
    }
    // наша отметка не дошла (не было прав) — дописываем, только если менеджер в таблице сам не поменял курьера
    if (!sheetReassignedMap[s.id] && !ro && !opt.dry && st.raw === (meta.e || "") && cur.courier && cur.courier !== DL_UNASSIGNED && cur.status !== "Отменён" && (cur.sent || cur.status === "Доставлен")) {
      var want = cur.courier + (next.status === "Доставлен" ? " доставил" : " доставит");
      if (want !== st.raw) eWrites.push({id: s.id, e: want});
    }
    if (cur.status === "Отменён" && !st.done && meta.cancelled_missing) { next.status = "Новый"; delete meta.cancelled_missing; changed = true; }
    if (!next.lat && next.status !== "Доставлен" && next.status !== "Отменён" && geoLeft > 0) {
      var ll2 = DL_geocode_(next.address); geoLeft--;
      if (ll2) { next.lat = ll2.lat; next.lon = ll2.lon; stats.geo++; changed = true; }
    }
    if (changed) {
      next.comment = DL_withMeta(next.comment, meta);
      if (!opt.dry && rowNo[s.id]) {
        var fresh = DL_getRow_(s.id);
        if (fresh && fresh.row && String(fresh.row.ver) !== String(cur.ver)) {
          // строку поменяли, пока шла синхронизация (курьер отметил «Доставлено», менеджер сменил курьера или дату):
          // берём свежие значения всего, что синхронизация сама не меняла
          if (next.status === cur.status) { next.status = fresh.row.status; next.delivered_at = fresh.row.delivered_at; }
          if (next.date === cur.date) next.date = fresh.row.date;
          if (fresh.row.packs !== cur.packs) next.packs = fresh.row.packs;
          if (next.address === cur.address) { next.lat = fresh.row.lat; next.lon = fresh.row.lon; }
          next.courier = fresh.row.courier;
          next.courier_id = fresh.row.courier_id;
          next.sent = fresh.row.sent;
          next.delivery = fresh.row.delivery;
          next.lift = fresh.row.lift;
          next.pay = fresh.row.pay;
          next.courier_comment = fresh.row.courier_comment;
          next.ver = fresh.row.ver;
          var fm = DL_meta(fresh.row.comment) || {};
          if (fm.sent) meta.sent = fm.sent;
          if (fm.e && !sheetReassignedMap[s.id]) meta.e = fm.e;
          next.comment = DL_withMeta(next.comment, meta);
        }
        DL_putRow_(fresh ? fresh.n : rowNo[s.id], next);
      }
      stats.updated++;
    }
  });

  // строки, исчезнувшие из таблицы дилеров → «Отменён»
  Object.keys(idx).forEach(function (id) {
    var r = idx[id];
    if (seen[id] || r.status === "Доставлен" || r.status === "Отменён") return;
    var m = DL_meta(r.comment) || {};
    if (m.app_only) return;  // создан в программе, когда таблица дилеров была в режиме «только чтение» — не отменяем!
    m.cancelled_missing = true;
    var next = Object.assign({}, r, {status: "Отменён", comment: DL_withMeta(r.comment, m)});
    if (!opt.dry && rowNo[id]) DL_putRow_(rowNo[id], next);
    stats.cancelled++;
    if (opt.notify && !opt.dry) MC_pushTo_(MC_byId(reg, r.courier_id), {type: "remind", posting: id, cb: r.cb, address: r.address, text: "Дилер отменил заказ " + r.cb});
  });

  // заказы, созданные в программе, когда таблица дилеров была недоступна (meta.app_only), — дописать в таблицу, без дублей
  if (!opt.dry && !ro && cols.id) {
    try { DL_backfill_(tab, cols, src, idx, seen, stats); }
    catch (err) { if (DL_noEdit_(err)) stats.ro = true; else console.error("Дилеры: дозапись заказов из программы: " + err); }
  }

  if (!opt.dry) {
    if (appends.length) {
      var ext = MC_ext_(sh, true), width = Math.max(KEYS.length, ext.cid, ext.ver), start = sh.getLastRow() + 1;
      sh.getRange(start, 1, appends.length, width).setNumberFormat("@").setValues(appends.map(function (row) {
        var v = KEYS.map(function (k) { return cell(k, row[k]); });
        while (v.length < width) v.push("");
        v[ext.cid - 1] = MC_cidOf({courier: row.courier}, reg);
        v[ext.ver - 1] = "1";
        return v;
      }));
    }
    if (!ro) {
      try {
        if (jdWrites.length && cols.jd) jdWrites.forEach(function (w) { tab.getRange(w.row, cols.jd).setNumberFormat("@").setValue(w.iso); stats.dates++; });
        eWrites.forEach(function (w) {
          var res = DL_writeBack_(w.id, w.e);
          if (res.e !== undefined) {
            var g = DL_getRow_(w.id);
            if (g) { var m = DL_meta(g.row.comment) || {}; m.e = res.e; g.row.comment = DL_withMeta(g.row.comment, m); DL_putRow_(g.n, g.row); stats.marks = (stats.marks || 0) + 1; }
          }
        });
      } catch (err) { if (!DL_noEdit_(err)) throw err; stats.ro = true; }
    }
    if (sheetReassigns.length) {
      sheetReassigns.forEach(function (x) {
        try {
          var rr = MC_assign_([x.id], x.cid, {}, {notify: !!opt.notify}, {role: "admin", fromSheet: true});
          if (rr.rows && rr.rows.length) stats.reassigned = (stats.reassigned || 0) + rr.rows.length;
        } catch (err) { console.error("Дилеры: переназначение из таблицы " + x.id + ": " + err); }
      });
    }
  }
  stats.at = now();
  if (!opt.dry) DL_props_().setProperty("DL_LAST_SYNC", JSON.stringify(stats));
  return stats;
}

/**
 * Строка для таблицы дилеров из заказа, созданного в программе (как DL_prepareCreate) и её хеш h — тот же, что посчитает
 * DL_build при следующей синхронизации (поэтому синхронизация не примет её за правку дилера).
 */
function DL_sheetRowOf(row) {
  var meta = DL_meta(row.comment) || {};
  var lines = String(row.comment || "").split("\n").filter(function (l) { return l.indexOf(DL_LINE) !== 0; });
  var time = "", note = [];
  lines.forEach(function (l) {
    var t = l.trim();
    if (!t) return;
    if (t.indexOf("Время доставки: ") === 0) time = t.slice(16).trim();
    else note.push(t);
  });
  var bits = note.slice();
  if (row.unload && row.unload !== "Нет") bits.push("Разгрузка: " + row.unload);
  if (time) bits.push("Время: " + time);
  if (Number(meta.cash) > 0) bits.push("Взять наличными = " + Math.round(Number(meta.cash)) + " р");
  var dp = DL_dateParts(row.date);
  if (dp && DL_validParts(dp)) bits.push("Доставка " + DL_dmy(dp));
  var op = DL_dateParts(meta.ordered);
  var name = String(row.courier || "").trim(), assigned = name && name !== DL_UNASSIGNED && row.status !== "Отменён";
  var price = meta.price === "" || meta.price == null ? "" : String(meta.price);
  var out = {date: op ? DL_dmy(op) : "", order: String(row.cb || meta.id || row.posting), address: String(row.address || ""), price: price,
    status: assigned ? name + (row.status === "Доставлен" ? " доставил" : " доставит") : "", phone: String(row.phone || ""),
    comment: bits.join(" · "), packs: String(row.packs || ""), id: row.posting, jd: dp && DL_validParts(dp) ? DL_iso(dp) : ""};
  out.h = DL_hash([op ? DL_iso(op) : "", out.order, out.address, out.price, out.phone, out.comment, out.packs].join("|"));
  return out;
}
/** Дописать в таблицу дилеров заказы meta.app_only, которых там нет (по ID); тот же ЦБ уже есть в таблице — не дублируем */
function DL_backfill_(tab, cols, src, idx, seen, stats) {
  var cbs = {};
  src.forEach(function (s) { DL_cbOf(s.order).split(",").forEach(function (x) { x = x.trim().toUpperCase(); if (/ЦБ-\d+/.test(x)) cbs[x] = s.id; }); });
  Object.keys(idx).sort().forEach(function (id) {
    var r = idx[id], meta = DL_meta(r.comment) || {};
    if (!meta.app_only || seen[id] || r.status === "Отменён") return;
    var dup = String(r.cb || "").split(",").map(function (x) { return x.trim().toUpperCase(); }).filter(function (x) { return cbs[x]; })[0];
    if (dup) { stats.backfill_dup = (stats.backfill_dup || []).concat([id + "=" + cbs[dup]]); console.log("Дилеры: " + id + " не дописан — " + dup + " уже есть в таблице (" + cbs[dup] + ")"); return; }
    var w = DL_sheetRowOf(r);
    if (w.status) DL_ensureStatusValues_(tab, cols.status, [w.status]);
    var width = Math.max(cols.id || 0, cols.jd || 0, 8), vals = [];
    for (var i = 0; i < width; i++) vals.push("");
    vals[cols.date - 1] = w.date; vals[cols.order - 1] = w.order; vals[cols.address - 1] = w.address; vals[cols.price - 1] = w.price;
    vals[cols.status - 1] = w.status; vals[cols.phone - 1] = w.phone; vals[cols.comment - 1] = w.comment; vals[cols.packs - 1] = w.packs;
    vals[cols.id - 1] = id;
    if (cols.jd) vals[cols.jd - 1] = w.jd;
    var rowNo = tab.getLastRow() + 1;
    tab.getRange(rowNo, 1, 1, width).setNumberFormat("@").setValues([vals]);
    var g = DL_getRow_(id);
    if (g) {
      var m = DL_meta(g.row.comment) || {};
      delete m.app_only; m.row = rowNo; m.h = w.h; m.e = w.status; if (cols.jd) m.jd = w.jd;
      g.row.comment = DL_withMeta(g.row.comment, m);
      DL_putRow_(g.n, g.row);
    }
    stats.backfilled = (stats.backfilled || 0) + 1;
  });
}

/* ---------- действия ---------- */
/**
 * Создание нового заказа дилера прямо в программе:
 *  1) геокодирует адрес и подбирает курьера (по маршруту при «Авто» или выбранного менеджером с замком manual);
 *  2) дописывает строку в Google Таблицу «Заказы Дилеры» (если есть права редактора), чтобы таблица оставалась полным архивом;
 *  3) записывает заказ в лист «Доставки» и сразу отправляет push-уведомление выбранному курьеру.
 */
function DL_create_(d, me) {
  d = d || {};
  var all = MC_read_(), reg = all.reg, sh = all.sh;
  var map = DL_loadMap_(), maxId = map.max || 0;
  all.rows.forEach(function (r) { if (DL_isDealerPosting(r.posting)) maxId = Math.max(maxId, DL_idNum(r.posting)); });
  Object.keys(map.ids).forEach(function (fp) { maxId = Math.max(maxId, DL_idNum(map.ids[fp][0])); });

  var tab = null, cols = null, ro = DL_isRo_();
  try {
    tab = DL_tab_();
    cols = DL_cols_(tab, !ro);
    if (cols.id && tab.getLastRow() >= 2) {
      tab.getRange(2, cols.id, tab.getLastRow() - 1, 1).getDisplayValues().forEach(function (x) { maxId = Math.max(maxId, DL_idNum(x[0])); });
    }
  } catch (err) {
    if (DL_noEdit_(err)) {
      ro = true; DL_RO_NOW = true;
      try { tab = DL_tab_(); cols = DL_cols_(tab, false); } catch (e2) { tab = null; }
    }
  }

  var id = DL_idOf(maxId + 1);
  var todayIso = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  var prep0 = DL_prepareCreate(d, id, todayIso, "");
  var ll = DL_geocode_(prep0.address);

  // Выбор курьера: "" (явно «Без курьера») | "auto" | конкретный ID / имя
  var explicitNone = d.courier_id === "" && !String(d.courier || "").trim();
  var explicitAuto = d.courier_id === "auto";
  var wantAuto = !explicitNone && (explicitAuto || (!MC_cleanId(d.courier_id) && !MC_fixName(d.courier) && MC_aaOn_()));
  var c = null, autoChoice = null;
  if (!explicitNone) {
    if (wantAuto) {
      var probe = {posting: id, status: "Новый", date: prep0.date, address: prep0.address, packs: prep0.packs,
        lat: ll ? ll.lat : "", lon: ll ? ll.lon : "", comment: prep0.comment};
      var others = all.rows.filter(function (r) { return !MC_aaKind(r, r._raw); });
      if (typeof MC_geoPrep_ === "function") MC_geoPrep_([probe], others);  // точки того же дня без координат (в памяти)
      autoChoice = MC_choose(probe, others, reg, {today: typeof MC_today_ === "function" ? MC_today_() : ""});
      if (!autoChoice) throw new Error("Нет включённых курьеров");
      c = MC_byId(reg, autoChoice.cid);
    } else {
      c = d.courier_id ? MC_byId(reg, MC_cleanId(d.courier_id)) : MC_byName(reg, d.courier);
      if (!c) throw new Error("Выберите курьера");
      if (c.active === false) throw new Error("Курьер " + c.name + " отключён");
    }
  }

  var prep = DL_prepareCreate(d, id, todayIso, c ? c.name : "");
  var sheetWritten = false, sheetRowNo = 0;
  if (tab && cols && !ro) {
    try {
      if (prep.eVal) DL_ensureStatusValues_(tab, cols.status, [prep.eVal]);
      var width = Math.max(cols.id || 0, cols.jd || 0, 8), vals = [];
      for (var i = 0; i < width; i++) vals.push("");
      vals[cols.date - 1] = prep.sheet.date;
      vals[cols.order - 1] = prep.sheet.order;
      vals[cols.address - 1] = prep.sheet.address;
      vals[cols.price - 1] = prep.sheet.price;
      vals[cols.status - 1] = prep.sheet.status;
      vals[cols.phone - 1] = prep.sheet.phone;
      vals[cols.comment - 1] = prep.sheet.comment;
      vals[cols.packs - 1] = prep.sheet.packs;
      if (cols.id) vals[cols.id - 1] = id;
      if (cols.jd) vals[cols.jd - 1] = prep.sheet.jd;
      sheetRowNo = tab.getLastRow() + 1;
      tab.getRange(sheetRowNo, 1, 1, width).setNumberFormat("@").setValues([vals]);
      sheetWritten = true;
    } catch (err) {
      if (DL_noEdit_(err)) { ro = true; DL_RO_NOW = true; }
      else console.error("Дилеры: запись нового заказа в таблицу дилеров: " + err);
    }
  }

  var sentAt = c ? now() : "";
  prep.meta.row = sheetRowNo || 0;
  prep.meta.sent = c ? sentAt : "manual_none";
  if (!sheetWritten) prep.meta.app_only = true;
  var finalComment = DL_withMeta(prep.comment, prep.meta);

  var delivPay = me && me.role === "admin" && d.delivery !== undefined && String(d.delivery).trim() !== ""
    ? String(Math.max(0, Math.round(Number(String(d.delivery).replace(/[^\d.]/g, "")) || 0))) : "";
  var liftPay = me && me.role === "admin" && d.lift !== undefined && String(d.lift).trim() !== ""
    ? String(Math.max(0, Math.round(Number(String(d.lift).replace(/[^\d.]/g, "")) || 0))) : "";

  var row = {
    sent: sentAt, cb: prep.cb, posting: id, status: "Новый",
    courier: c ? c.name : DL_UNASSIGNED, courier_id: c ? c.id : "",
    date: prep.date, address: prep.address, phone: prep.phone, ext: "",
    packs: prep.packs, unload: prep.unload,
    delivery: delivPay, lift: liftPay, pay: String((Number(delivPay) || 0) + (Number(liftPay) || 0)),
    comment: finalComment, courier_comment: "", ver: "1", delivered_at: "",
    lat: ll ? ll.lat : "", lon: ll ? ll.lon : ""
  };

  MC_ext_(sh, true);
  var n = sh.getLastRow() + 1;
  MC_put_(sh, n, row);

  DL_bumpMax_(DL_idNum(id));  // следующая строка таблицы дилеров не получит этот же ID

  // журнал: «Авто» — причина; выбранный курьер — замок «вручную»; «Без курьера» — ни того, ни другого
  var log = MC_aaLog_(), man = MC_manual_(), rowsNow = all.rows.concat([row]);
  if (autoChoice) { log[id] = MC_aaEntry(c.id, autoChoice, MC_aaStamp_()); MC_aaSaveLog_(log, rowsNow); }
  else if (c) { man[id] = {c: c.id, w: "manual", t: MC_aaStamp_()}; MC_manualSave_(man, rowsNow, log); }
  var outRow = MC_aaTag(MC_strip_(row), log, man);
  var pushed = c && d.notify !== false ? MC_pushTo_(c, MC_noticeOf_(row, "new")) : 0;
  return {row: outRow, pushed: pushed, sheet_written: sheetWritten};
}

/** «Отправить курьеру»: назначение через Couriers.gs (проверка версии, пуш новому и снятие у старого), E = «<Имя> доставит» */
function DL_send_(posting, d, me) {
  if (!DL_isDealerPosting(posting)) throw new Error("Это не заказ дилера");
  if (d.courier_id === "auto") {  // «Авто»: по маршруту и загрузке (MC_choose), с проверкой версии
    var ex0 = {};
    if (d.ver != null) ex0[posting] = {ver: d.ver, cid: d.expect_cid};
    var data0 = {notify: d.notify};
    if (d.date !== undefined) data0.date = d.date;
    if (d.delivery !== undefined) data0.delivery = d.delivery;
    if (d.lift !== undefined) data0.lift = d.lift;
    var ra = MC_assignAuto_([posting], ex0, data0, me);
    if (ra.errors.length) throw new Error(ra.errors[0].error);
    return {row: ra.rows[0], pushed: ra.pushed};
  }
  var reg = MC_registry_();
  var c = d.courier_id ? MC_byId(reg, MC_cleanId(d.courier_id)) : MC_byName(reg, d.courier);
  if (!c) throw new Error("Выберите курьера");
  var exp = {};
  if (d.ver != null) exp[posting] = {ver: d.ver, cid: d.expect_cid};
  var data = {notify: d.notify};
  if (d.date !== undefined) data.date = d.date;
  if (d.delivery !== undefined) data.delivery = d.delivery;
  if (d.lift !== undefined) data.lift = d.lift;
  var res = MC_assign_([posting], c.id, exp, data, me);
  if (res.errors.length) throw new Error(res.errors[0].error);
  return {row: res.rows[0], pushed: res.pushed};
}

function DL_cashDone_(posting, done) {
  var g = DL_getRow_(posting);
  if (!g || !DL_isDealerPosting(posting)) throw new Error("Заказ не найден");
  var meta = DL_meta(g.row.comment) || {};
  meta.cash_done = done ? now() : "";
  g.row.comment = DL_withMeta(g.row.comment, meta);
  DL_putRow_(g.n, g.row);
  return MC_strip_(g.row);
}

/** Значения «<Имя> доставит/доставил» всех курьеров — в выпадающий список E (нужны права редактора) */
function DL_ensureCourierValues_() {
  var tab = DL_tab_(), cols = DL_cols_(tab, false), vals = [];
  MC_registry_().forEach(function (c) { vals.push(c.name + " доставит", c.name + " доставил"); });
  DL_ensureStatusValues_(tab, cols.status, vals);
}

/* ================= Запуск из редактора ================= */

function DL_me_() { try { return Session.getEffectiveUser().getEmail() || "аккаунт скрипта"; } catch (e) { return "аккаунт скрипта"; } }
function DL_noEdit_(err) { return /permission|доступ|прав|not have|denied|access/i.test(String(err && err.message || err)); }
function DL_accessError_() {
  return new Error("Нет прав на редактирование таблицы дилеров у " + DL_me_() +
    ". Владелец таблицы должен открыть «Настройки доступа» и дать этому аккаунту роль «Редактор». Ничего не изменено.");
}

/**
 * Один раз. Без прав редактора — «только чтение»: импорт истории без пушей и триггер 5 мин.
 * С правами редактора — ещё копия вкладки, служебные столбцы и ID, значения выпадающего списка, отметки «доставил».
 * После того как владелец таблицы дилеров даст доступ «Редактор» — запустить ещё раз.
 */
function dealerSetup() {
  var book = DL_book_(), tab = DL_tab_(), canEdit = true;
  var stamp = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  var hasBackup = book.getSheets().some(function (s) { return s.getName().indexOf(DL_TAB + "_backup_") === 0; });
  try { if (!hasBackup) tab.copyTo(book).setName(DL_TAB + "_backup_" + stamp); }
  catch (err) { canEdit = false; console.log("Дилеры: копию вкладки сделать не удалось — запись выключена: " + (err && err.message || err || "без текста")); }
  if (canEdit) {
    try { DL_cols_(tab, true); DL_ensureCourierValues_(); }
    catch (err) { canEdit = false; console.log("Дилеры: служебные столбцы не добавлены — запись выключена: " + (err && err.message || err || "без текста")); }
  }
  var stats = DL_lock_(function () { return DL_sync_({notify: false, setup: true}); });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === DL_TICK_FN) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(DL_TICK_FN).timeBased().everyMinutes(5).create();
  stats.mode = canEdit && !stats.ro ? "запись" : "только чтение";
  if (stats.mode !== "запись") console.log("Дилеры: прав редактора у " + DL_me_() + " нет — режим «только чтение»: заказы подтягиваются каждые 5 минут, " +
    "но отметки «доставил», ID и даты в таблицу дилеров не пишутся. Когда владелец таблицы дилеров даст этому аккаунту доступ «Редактор», запустите dealerSetup() ещё раз.");
  console.log("Дилеры: готово " + JSON.stringify(stats));
  return stats;
}

/** Триггер каждые 5 минут */
function dealerSyncTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) { console.log("Дилеры: занято, пропуск"); return; }
  var stats;
  try { stats = DL_sync_({notify: true}); }
  catch (e) { console.error("Дилеры: синхронизация: " + e); }
  try { DL_autoAssign_(stats); }  // новые заказы без курьера → курьерам (Couriers.gs), под той же блокировкой
  catch (e) { console.error("Автораспределение: " + e); }
  finally {
    if (typeof MC_docCleanupTry_ === "function") MC_docCleanupTry_();  // раз в сутки: старые накладные доставленных / отменённых
    lock.releaseLock();
  }
  return stats;
}
/** Автораспределение после синхронизации (блокировка уже взята) */
function DL_autoAssign_(stats) {
  if (typeof MC_autoAssign_ !== "function") return null;
  var res = MC_autoAssign_({});
  if (stats && res) stats.auto = res.assigned || 0;
  return res;
}
function DL_syncAndAssign_() {
  var stats = DL_sync_({notify: true});
  try { DL_autoAssign_(stats); } catch (e) { console.error("Автораспределение: " + e); }
  return stats;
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
  DL_prepareCreate: DL_prepareCreate, DL_sheetRowOf: DL_sheetRowOf, DL_hash: DL_hash,
  DL_comment: DL_comment, DL_meta: DL_meta, DL_withMeta: DL_withMeta, DL_forCourier: DL_forCourier,
  DL_forDealer: DL_forDealer, DL_idOf: DL_idOf, DL_isDealerPosting: DL_isDealerPosting, DL_fp: DL_fp,
  DL_addressSuspicious: DL_addressSuspicious, DL_dateParts: DL_dateParts, DL_UNASSIGNED: DL_UNASSIGNED};
