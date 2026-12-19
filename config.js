// Общие настройки страниц и service worker. Здесь нет секретов: доступ проверяет скрипт таблицы по ключу.
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzMzytUhF-uTuVUAAgZPrlDDj9pPAzBuyNCytb_gv5Jryb3JGPLlj7uZ4SRgnUXd-jr/exec";  // веб-приложение Apps Script таблицы «Заказы озон»
const VAPID_PUBLIC = "BLohqQumwjQWSNlNIYhhvMdPS-mKh26EDfLtB35KSQfhR6TivHQStDoRbTneMul52AAuOjekm7YuCNbtLNJ-6mA";

// text/plain — чтобы браузер не делал preflight-запрос: Apps Script на OPTIONS не отвечает
async function sheetApi(payload) {
  if (!SCRIPT_URL) throw new Error("Таблица ещё не подключена");
  const quiet = payload && (payload.action === "ping" || payload.action === "notice");
  if (!quiet) loadBar(true);
  try {
    const r = await fetch(SCRIPT_URL, {method: "POST", body: JSON.stringify(payload),
      headers: {"Content-Type": "text/plain;charset=utf-8"}});
    const out = await r.json();
    if (!out.ok) {
      // Яндекс Маркет просит код получения (ЕАС): скрипт присылает «EAC_REQUIRED: …» — помечаем ошибку, текст без метки
      const msg = String(out.error || "Ошибка таблицы"), eac = !!out.eac_required || /^EAC_REQUIRED:\s*/.test(msg);
      const err = new Error(msg.replace(/^EAC_REQUIRED:\s*/, ""));
      if (eac) err.eac_required = true;
      err.server = true;
      throw err;
    }
    return out.result;
  } finally { if (!quiet) loadBar(false); }
}

// Тонкая полоса загрузки сверху (переливается); при «уменьшить движение» — спокойная, без анимации
let LOADBAR_N = 0, LOADBAR_T = 0;
function loadBar(on) {
  if (typeof document === "undefined") return;
  LOADBAR_N = Math.max(0, LOADBAR_N + (on ? 1 : -1));
  let el = document.getElementById("loadbar");
  if (!el) {
    if (!document.body) return;
    el = document.createElement("div");
    el.id = "loadbar"; el.className = "loadbar"; el.setAttribute("aria-hidden", "true"); el.innerHTML = "<i></i>";
    document.body.appendChild(el);
  }
  clearTimeout(LOADBAR_T);
  if (LOADBAR_N > 0) LOADBAR_T = setTimeout(() => el.classList.add("on"), 120);  // быстрые ответы — без мигания
  else LOADBAR_T = setTimeout(() => el.classList.remove("on"), 180);
}

// Подробности хранятся читаемыми строками в существующем комментарии таблицы.
// «Согласовано: прораб · 05.11 14:05 · интервал 12–14» — отметка курьера «Согласовал доставку».
function deliveryDetails(comment) {
  const out = {note: [], time: "", foreman: "", agreed: null, ozon: null, ret: null, dealer: null};
  const lines = String(comment || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("Время доставки: ")) out.time = line.slice("Время доставки: ".length).trim();
    else if (line.startsWith("Телефон прораба: ")) out.foreman = line.slice("Телефон прораба: ".length).trim();
    else if (parseAgreement(line)) out.agreed = parseAgreement(line);
    else if (line.startsWith("Ozon: ")) {
      const got = parsePrefixedJson(lines, i, "Ozon: ");
      if (got.obj) out.ozon = got.obj;
      i = got.end;  // строка Ozon и её обрывки в пометку не попадают, даже если JSON не разобрался
    }
    else if (line.startsWith(DEALER_LINE)) {
      try { out.dealer = JSON.parse(line.slice(DEALER_LINE.length)) || {}; } catch { out.dealer = out.dealer || {}; }
    }
    else if (line.startsWith(RETURN_LINE)) {
      const got = parsePrefixedJson(lines, i, RETURN_LINE);
      out.ret = got.obj || out.ret || {};
      i = got.end;
    }
    else if (isOzonNoiseLine(line)) { /* обрывки JSON Ozon — не пометка */ }
    else out.note.push(line);
  }
  out.note = out.note.join("\n").trim();
  return out;
}

// Служебный JSON «Ozon: {…}» / «Возврат: {…}» курьеру не показываем. Если в JSON есть
// непустой address_comment — только его, с подписью «Комментарий клиента».
const OZON_JSON_KEYS = "customer|order|created|shipment|delivery|window|address_comment|warehouse|products|related|barcodes";
function isOzonNoiseLine(line) {
  const s = String(line || "").trim();
  if (!s) return false;
  if (/^(Ozon|Возврат|Дилер):\s*\{/.test(s)) return true;
  if (/^\{[\s"{]/.test(s) && new RegExp('"(' + OZON_JSON_KEYS + ')"').test(s)) return true;
  if (/^"(customer|order|created|shipment|delivery|window|address_comment|warehouse|products|related|barcodes|sku|offer|qty|kg|dimensions|weight|name)"\s*:/.test(s)) return true;
  if (/^[\}\]]+[,\s]*$/.test(s)) return true;
  return false;
}
function parsePrefixedJson(lines, i, prefix) {
  let chunk = String(lines[i] || "").slice(prefix.length), end = i;
  try { return {obj: JSON.parse(chunk), end}; } catch {}
  for (let j = i + 1; j < lines.length; j++) {
    if (/^(Время доставки: |Телефон прораба: |Согласовано: |Ozon: |Возврат: |Дилер: )/.test(lines[j])) break;
    if (!isOzonNoiseLine(lines[j]) && !/^\s*[{["]/.test(lines[j])) break;  // человеческую строку не проглатываем
    chunk += "\n" + lines[j];
    try { return {obj: JSON.parse(chunk), end: j}; } catch {}
    end = j;
  }
  return {obj: null, end};  // не разобралось — скрываем только сам JSON-блок
}
function stripOzonBlobs(text) {
  let s = String(text || ""), out = "", last = 0;
  const re = /(?:Ozon|Возврат):\s*\{/g;
  let m;
  while ((m = re.exec(s))) {
    out += s.slice(last, m.index);
    let i = m.index + m[0].length - 1, depth = 0, ended = false;
    for (; i < s.length; i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}") { depth--; if (depth === 0) { i++; ended = true; break; } }
    }
    last = ended ? i : s.length;
    re.lastIndex = last;
  }
  out += s.slice(last);
  return out.split("\n").filter(line => !isOzonNoiseLine(line)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
function peekAddressComment(raw) {
  const m = /"address_comment"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(String(raw || ""));
  if (!m) return "";
  try { return JSON.parse('"' + m[1] + '"'); } catch { return m[1]; }
}
function courierFacingNote(comment) {  // {text, client} — что можно показать курьеру, без JSON и без денег магазина
  const raw = String(comment || "");
  const info = deliveryDetails(raw);
  const text = stripOzonBlobs(info.note).trim();
  const client = String((info.ozon && info.ozon.address_comment) || peekAddressComment(raw) || "").trim();
  if (text && client && text === client) return {text: "", client};
  return {text, client};
}
function formatCourierNote(comment) {
  const n = courierFacingNote(comment);
  return [n.client ? "Комментарий клиента\n" + n.client : "", n.text].filter(Boolean).join("\n\n");
}

// ---------- «Согласовал доставку» ----------
// Скрипт таблицы разрешает курьеру менять только date, status и courier_comment (COURIER_FIELDS в Code.gs),
// поэтому курьер пишет строку согласования в «Комментарий курьера»; его собственный текст сохраняется рядом.
const AGREED = "Согласовано: ";
const AGREED_WHO = ["прораб", "клиент"];
// Интервалы-подсказки для «Время доставки» и «Согласовал доставку»
const DELIVERY_SLOTS = ["10:00–12:00", "12:00–14:00", "14:00–16:00", "16:00–18:00", "18:00–20:00", "в течение дня"];
const slotLabel = x => String(x).replace(/:00/g, "").replace("в течение дня", "Весь день");
function agreementLine(a) {
  if (!a || !a.at) return "";
  return AGREED + [a.who || "прораб", a.at, a.slot ? "интервал " + String(a.slot).trim() : ""].filter(Boolean).join(" · ");
}
function parseAgreement(line) {
  const m = /^Согласовано: (прораб|клиент) · (\d\d)\.(\d\d) (\d\d:\d\d)(?: · интервал (.+))?$/.exec(String(line || "").trim());
  return m ? {who: m[1], day: `${m[2]}.${m[3]}`, time: m[4], at: `${m[2]}.${m[3]} ${m[4]}`, slot: (m[5] || "").trim()} : null;
}
// «В пути: 19.11 10:05» / «На месте: 19.11 10:40» — этап курьера в том же комментарии, что «Принял» и «Согласовано»
function tripLine(kind, at) {
  const label = kind === "onsite" ? "На месте" : kind === "enroute" ? "В пути" : "";
  return label && /^\d\d\.\d\d \d\d:\d\d$/.test(at || "") ? `${label}: ${at}` : "";
}
function parseTrip(line) {
  const m = /^(В пути|На месте): (\d\d)\.(\d\d) (\d\d:\d\d)$/.exec(String(line || "").trim());
  return m ? {kind: m[1] === "На месте" ? "onsite" : "enroute", at: `${m[2]}.${m[3]} ${m[4]}`} : null;
}
// «Дата в Ozon: 05.12.2026» — на какую дату у отправления в Ozon уже перенесена доставка (после «Согласовал доставку»)
const OZDATE = "Дата в Ozon: ";
function parseOzDate(line) {
  const m = /^Дата в Ozon: (\d\d\.\d\d\.\d{4})$/.exec(String(line || "").trim());
  return m ? {date: m[1]} : null;
}
// «Запрос передачи: {"at":"09.12 14:20","reason":"Не устраивает ставка","note":"…"}» — запрос курьера менеджеру
const TRANSFER_LINE = "Запрос передачи: ";
const TRANSFER_REASONS = ["Не устраивает ставка", "Не по пути / далеко", "Не успеваю по времени", "Другая причина"];
function parseTransfer(line) {
  const s = String(line || "").trim();
  if (!s.startsWith(TRANSFER_LINE)) return null;
  try {
    const o = JSON.parse(s.slice(TRANSFER_LINE.length));
    return o && typeof o === "object" && o.reason ? {at: String(o.at || ""), reason: String(o.reason), note: String(o.note || "")} : null;
  } catch { return null; }
}
function transferLine(t) {
  if (!t || !t.reason) return "";
  const o = {at: String(t.at || agreedNow()), reason: String(t.reason).trim()};
  if (t.note && String(t.note).trim()) o.note = String(t.note).trim();
  return TRANSFER_LINE + JSON.stringify(o);
}
const OZON_EARLY_LINE = "Ozon закрыт до вручения: ";
function parseOzonEarly(line) {
  const m = /^Ozon закрыт до вручения:\s*(\d\d\.\d\d \d\d:\d\d)$/.exec(String(line || "").trim());
  return m ? {at: m[1]} : null;
}
function courierNotes(value) {  // «Комментарий курьера» → его текст + отметки, без служебных строк
  const text = [];
  let agreed = null, ack = null, enroute = null, onsite = null, price = "", warned = null, ozdate = null, transfer = null, ozonEarly = null;
  for (const line of String(value || "").split("\n")) {
    const a = parseAgreement(line), k = parseAck(line), t = parseTrip(line), oz = parseOzDate(line), tr = parseTransfer(line), oe = parseOzonEarly(line);
    const pm = /^Цена возврата: (\d+)$/.exec(line.trim()), wm = /^Клиент предупреждён: (\d\d\.\d\d \d\d:\d\d)$/.exec(line.trim());
    if (tr) transfer = tr;
    else if (oe) ozonEarly = oe;
    else if (oz) ozdate = oz;
    else if (pm) price = pm[1];
    else if (wm) warned = {at: wm[1]};
    else if (a) agreed = a;
    else if (k) ack = k;
    else if (t && t.kind === "onsite") onsite = t;
    else if (t) enroute = t;
    else text.push(line);
  }
  return {text: text.join("\n").trim(), agreed, ack, enroute, onsite, price, warned, ozdate, transfer, ozonEarly};
}
function courierComment({text, agreed, ack, enroute, onsite, price, warned, ozdate, transfer, ozonEarly}) {
  return [String(text || "").trim(), agreementLine(agreed), tripLine("enroute", enroute && enroute.at),
    tripLine("onsite", onsite && onsite.at), ackLine(ack),
    ozdate && /^\d\d\.\d\d\.\d{4}$/.test(ozdate.date || "") ? OZDATE + ozdate.date : "",
    /^\d+$/.test(String(price || "")) ? "Цена возврата: " + price : "",
    warned && /^\d\d\.\d\d \d\d:\d\d$/.test(warned.at || "") ? "Клиент предупреждён: " + warned.at : "",
    ozonEarly && /^\d\d\.\d\d \d\d:\d\d$/.test(ozonEarly.at || "") ? OZON_EARLY_LINE + ozonEarly.at : "",
    transferLine(transfer)].filter(Boolean).join("\n");
}
function transferOf(r) {
  return r && (r.status === "Новый" || r.status === "Согласован") && !isReturnRow(r) ? courierNotes(r.courier_comment).transfer : null;
}

// ---------- Возврат: забрать плитку у клиента ----------
// Отдельная строка листа «Доставки»: номер отправления + «-R» (строка доставки и её выплата не меняются),
// в «Комментарии» строка «Возврат: {...}». Цена курьеру — по договорённости: курьер пишет свою цену
// в «Комментарий курьера» («Цена возврата: N»), менеджер принимает её в «Доставка, ₽» — тогда она идёт в выплаты.
// В Ozon возврат ничего не отмечает. Подходит к текущему скрипту таблицы без новых столбцов.
const RETURN_LINE = "Возврат: ";
const RETURN_SUFFIX = "-R";
const RETURN_NOTE = "Перед забором свяжитесь с клиентом и предупредите, что заберёте плитку";
const isReturnPosting = posting => /-R\d*$/.test(String(posting || ""));
function isReturnRow(r) { return !!r && (isReturnPosting(r.posting) || !!deliveryDetails(r.comment).ret); }
function returnOf(r) {  // всё о возврате для экрана; деньги магазина сюда не попадают
  if (!isReturnRow(r)) return null;
  const info = deliveryDetails(r.comment), n = courierNotes(r.courier_comment), ret = info.ret || {};
  const agreed = Number(r.delivery) > 0 ? String(Math.round(Number(r.delivery))) : "";
  const state = r.status === "Отменён" ? "cancel" : r.status === "Доставлен" ? "picked" : n.warned || r.status === "Согласован" ? "warned" : "todo";
  return {of: ret.of || String(r.posting || "").replace(/-R\d*$/, ""), note: ret.note || info.note || "", asked: n.price, agreed,
    warned: n.warned, state, label: {todo: "Нужно забрать", warned: "Клиент предупреждён", picked: "Возврат забран", cancel: "Возврат отменён"}[state]};
}
// Строка возврата из строки доставки: адрес, телефон, груз и точка на карте те же, цена — по договорённости
function returnRowFrom(d, note) {
  if (!d || !d.posting) throw new Error("Нет строки доставки");
  if (isReturnRow(d)) throw new Error("Это уже возврат");
  if (typeof isFbsSheetRow === "function" && isFbsSheetRow(d)) throw new Error("FBS не отправляется Рашаду");
  const info = deliveryDetails(d.comment);
  return {posting: d.posting + RETURN_SUFFIX, cb: d.cb, courier: d.courier || "Рашад", date: "", address: d.address,
    phone: String(d.phone || "").replace(/^'/, ""), ext: d.ext || "", packs: d.packs || "", unload: d.unload || "", delivery: "", lift: "",
    lat: String(d.lat || "").replace(/^'/, ""), lon: String(d.lon || "").replace(/^'/, ""),
    comment: deliveryComment({note: "", ozon: info.ozon, ret: {of: d.posting, note: String(note || RETURN_NOTE).trim(), price: "договорная"}})};
}
// «Принял: 05.11 14:05» — курьер нажал «Принял» на экране тревоги нового заказа
function ackLine(a) {
  const at = typeof a === "string" ? a : a && a.at;
  return /^\d\d\.\d\d \d\d:\d\d$/.test(at || "") ? `Принял: ${at}` : "";
}
function parseAck(line) {
  const m = /^Принял: (\d\d)\.(\d\d) (\d\d:\d\d)$/.exec(String(line || "").trim());
  return m ? {day: `${m[1]}.${m[2]}`, time: m[3], at: `${m[1]}.${m[2]} ${m[3]}`} : null;
}
function ackOf(r) { return r ? courierNotes(r.courier_comment).ack : null; }
// Курьер уже видел заказ: нажал «Принял», согласовал доставку или заказ ушёл дальше «Нового»
function isAccepted(r) {
  return !!r && (r.status !== "Новый" || !!ackOf(r) || !!courierNotes(r.courier_comment).agreed);
}
function ackLabel(a, today = agreedNow()) {
  if (!a) return "Не принят курьером";
  return "Принял · " + (a.day === today.slice(0, 5) ? a.time : a.day);
}
// Отметка по строке листа: из комментария курьера, иначе из комментария владельца
const agreementOf = r => r ? (courierNotes(r.courier_comment).agreed || deliveryDetails(r.comment).agreed) : null;
function agreedNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("ru-RU", {timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false}).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.day}.${p.month} ${p.hour}:${p.minute}`;
}
// «Согласовано · 14:05» (сегодня) или «Согласовано · 04.11»
function agreedLabel(a, today = agreedNow()) {
  if (!a) return "Не согласовано";
  return "Согласовано · " + (a.day === today.slice(0, 5) ? a.time : a.day);
}

// Ночные часы по Москве (не по часовому поясу телефона): 23:00–07:59. Звук экрана тревоги от часа не зависит.
// Вес упаковки по карточкам Ozon: 60×60 — 34–37 кг, 60×120 — 27–28,8 кг. Неизвестный формат считаем как 60×60 (тяжелее — без недогруза).
var PACK_KG = {"60×60": 35, "60×120": 28};
function packKg(fmt) { return /60\s*[xх×]\s*120|612/i.test(String(fmt || "")) ? PACK_KG["60×120"] : PACK_KG["60×60"]; }
var NIGHT_FROM = 23, NIGHT_TO = 8;
function mskHour(d = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Moscow", hour: "2-digit", hour12: false}).format(d)) % 24;
}
function isNight(d = new Date()) {
  const h = mskHour(d);
  return NIGHT_FROM > NIGHT_TO ? h >= NIGHT_FROM || h < NIGHT_TO : h >= NIGHT_FROM && h < NIGHT_TO;
}

function foremanPhone(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (!String(value || "").trim()) return "";
  if (phone.length === 10) phone = "7" + phone;
  if (phone.length === 11 && phone[0] === "8") phone = "7" + phone.slice(1);
  if (!/^\d{11,15}$/.test(phone)) throw new Error("Проверьте телефон прораба: укажите номер с кодом страны");
  return "+" + phone;
}

// src — магазин (ozon_almaly / ozon_remi / ym_remi) и eac_required (ЯМ ждёт код получения) живут внутри «Ozon: {...}»
function deliveryComment({note, time, foreman, agreed, ozon, ret, dealer, src, eac_required}) {
  const oz = ozon || src || eac_required ? Object.assign({}, ozon || {}, src ? {src} : {}, eac_required ? {eac_required: true} : {}) : null;
  return [String(note || "").trim(), time && "Время доставки: " + String(time).trim(),
    foreman && "Телефон прораба: " + foremanPhone(foreman), agreementLine(agreed),
    oz && "Ozon: " + JSON.stringify(oz), ret && RETURN_LINE + JSON.stringify(ret),
    dealer && DEALER_LINE + JSON.stringify(dealer)].filter(Boolean).join("\n");
}

// Один формат поиска для менеджера и курьера. Номера сравниваем внутри поля,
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

// ---------- Источники заказов (магазины): тот же список, что SRC_normSource в Sources.gs ----------
const SOURCES = {
  ozon_almaly: {label: "Алмалы Ozon", short: "Алмалы", cls: "oz"},
  ozon_remi: {label: "Рэми Ozon", short: "Рэми", cls: "remi"},
  ym_remi: {label: "Яндекс Маркет", short: "ЯМ", cls: "ym"},
  dealer: {label: "Дилер", short: "Дилер", cls: "dl"},
};
const SOURCE_FILTERS = ["ozon_almaly", "ozon_remi", "ym_remi"];
const isYmPosting = p => /^YM-\d+(-R)?$/i.test(String(p || "").trim());
function sourceAlias(s) {
  s = String(s || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "";
  if (SOURCES[s]) return s;
  if (/^(ym|yandex|ям|яндекс|market)/.test(s)) return "ym_remi";
  if (/remi|рэми|реми/.test(s)) return "ozon_remi";
  if (/almal|алмал|^ozon$/.test(s)) return "ozon_almaly";
  if (/^(dl|dealer|дилер)/.test(s)) return "dealer";
  return "";
}
function sourceId(source, posting, comment) {
  if (/^DL-\d+$/.test(String(posting || "").trim())) return "dealer";
  if (isYmPosting(posting)) return "ym_remi";
  let s = sourceAlias(source);
  if (!s && comment) { try { s = sourceAlias(((deliveryDetails(comment) || {}).ozon || {}).src); } catch { s = ""; } }
  if (s === "dealer" || s === "ym_remi") s = "";
  return s || "ozon_almaly";
}
// {id, label, short, cls}: строка листа ({source, posting, comment}) или (source, posting, comment)
function sourceMeta(source, posting, comment) {
  if (source && typeof source === "object") return sourceMeta(source.source || source._source, source.posting || source.posting_number, source.comment);
  const id = sourceId(source, posting, comment);
  return Object.assign({id}, SOURCES[id]);
}
function sourceBadge(meta) {
  const m = meta && meta.id ? meta : typeof meta === "string" && SOURCES[meta] ? Object.assign({id: meta}, SOURCES[meta]) : sourceMeta(meta);
  return `<span class="src-b s-${m.cls}" title="Магазин: ${m.label}">${m.label}</span>`;
}

// ---------- Дилеры: строки «DL-0001» в листе «Доставки», служебная строка «Дилер: {…}» в комментарии ----------
const DEALER_LINE = "Дилер: ";
const DL_UNASSIGNED = "Не назначен";
const MAIN_COURIER = "Рашад";
const isDealerPosting = p => /^DL-\d+$/.test(String(p || "").trim());
const isDealerRow = r => !!r && isDealerPosting(r.posting);
function dealerOf(r) {
  if (!isDealerRow(r)) return null;
  const d = deliveryDetails(r.comment).dealer || {};
  return {id: d.id || r.posting, price: d.price === "" || d.price == null ? null : Number(d.price) || 0,
    cash: Number(d.cash) || 0, cashDone: d.cash_done || "", check: Array.isArray(d.check) ? d.check : [],
    want: d.want || "", sent: d.sent || r.sent || "", ordered: d.ordered || "", deadline: !!d.deadline, row: d.row || 0};
}
function dealerCash(r) { const d = dealerOf(r); return d && d.cash > 0 ? {sum: d.cash, done: !!d.cashDone, at: d.cashDone} : null; }
const DL_CHECK = {date: "нет даты", date2: "две даты", phone: "телефон", address: "адрес", cash: "сумма наличных", price: "нет суммы за доставку", status: "статус"};
function courierName(r) {
  const c = String(r && r.courier || "").trim();
  return c || MAIN_COURIER;
}
function isAssigned(r) { const c = String(r && r.courier || "").trim(); return !isDealerRow(r) || (!!c && c !== DL_UNASSIGNED); }

// ---------- несколько курьеров: у каждой строки ровно один courier_id ----------
// list — реестр [{id, name, color, active, main}]. Старый скрипт таблицы courier_id не отдаёт — считаем по имени.
const COURIER_COLORS = ["#3B63F0", "#8B5CF6", "#F97316", "#DB2777", "#0EA5E9", "#65A30D", "#CA8A04", "#0D9488"];
const fixCourierName = s => String(s || "").replace(/\s+/g, " ").trim().replace(/михааил/gi, "Михаил");
function cidOfRow(r, list) {
  list = list || [];
  const raw = String(r && r.courier_id || "").trim();
  if (raw && list.some(c => c.id === raw)) return raw;
  const name = fixCourierName(r && r.courier);
  if (name === DL_UNASSIGNED) return "";
  const byName = list.find(c => c.name.toLowerCase() === name.toLowerCase());
  if (byName) return byName.id;
  if (raw) return raw;
  if (isDealerRow(r) && !name) return "";
  return (list.find(c => c.main) || {id: "rashad"}).id;
}
function courierOfRow(r, list) { const id = cidOfRow(r, list); return (list || []).find(c => c.id === id) || null; }
function rowsOfCid(rows, cid, list) { return (rows || []).filter(r => !isFbsSheetRowSafe(r) && cidOfRow(r, list) === cid); }
function paysOfCid(pays, cid, list) {
  if (!Array.isArray(pays)) return pays;
  const main = ((list || []).find(c => c.main) || {id: "rashad"}).id;
  return pays.filter(p => {
    const raw = String(p.courier_id || "").trim();
    if (raw) return raw === cid;
    const m = /^\[([^\]]+)\]\s*/.exec(String(p.comment || ""));
    if (m) { const c = (list || []).find(x => x.name === fixCourierName(m[1])); return c ? c.id === cid : false; }
    return cid === main;
  });
}
// Строки одного курьера по имени (старый вызов): основной получает Ozon без курьера/«Рашад» и свои дилерские
function rowsOfCourier(rows, name, main, others) {
  const other = others || [];
  return (rows || []).filter(r => {
    const c = String(r.courier || "").trim();
    if (isDealerRow(r)) return c === name;
    if (main) return other.indexOf(c) < 0 && !isFbsSheetRowSafe(r);
    return c === name && !isFbsSheetRowSafe(r);
  });
}
function isFbsSheetRowSafe(r) {  // как MC_isFbs в Couriers.gs: «ППЗ» или склад FBS 1020005035230080 — никогда не курьеру
  if (!r) return false;
  if (typeof isFbsSheetRow === "function" ? isFbsSheetRow(r) : /ППЗ/i.test(String(r.address || "") + String(r.unload || ""))) return true;
  const blob = [r.comment, r.address, r.unload, r.posting, r.warehouse, r.warehouse_id].join(" ");
  return blob.indexOf("1020005035230080") >= 0 || /FBS Алмалы/i.test(blob);
}
function paysOfCourier(pays, name, main, others) {
  if (!Array.isArray(pays)) return pays;
  return pays.filter(p => {
    const m = /^\[([^\]]+)\]\s*/.exec(String(p.comment || ""));
    if (!m) return main;
    return main ? (others || []).indexOf(m[1]) < 0 : m[1] === name;
  });
}
function payCommentText(p) { return String(p && p.comment || "").replace(/^\[[^\]]+\]\s*/, ""); }
const loadKey = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || "")); return m ? `${m[3]}.${m[2]}.${m[1]}` : String(s || ""); };
// Загрузка курьера на дату (дд.мм.гггг или гггг-мм-дд): точки и упаковки
function courierLoadOn(c, day) {
  const l = c && c.load, k = loadKey(day);
  if (!l) return null;
  const x = k ? (l.dates || {})[k] : l.nodate;
  return {stops: x ? x.stops : 0, packs: x ? x.packs : 0, active: l.active || 0};
}
function packsCount(text) { let n = 0; String(text || "").replace(/(\d+)\s*уп/gi, (_, d) => { n += +d; return ""; }); return n; }
// Загрузка по датам из строк (когда сервер её не прислал — старый скрипт или менеджер видит все строки)
function courierLoadFrom(rows, list) {
  const out = {};
  (list || []).forEach(c => { out[c.id] = {dates: {}, nodate: {stops: 0, packs: 0}, active: 0}; });
  (rows || []).forEach(r => {
    if (!(r.status === "Новый" || r.status === "Согласован") || isFbsSheetRowSafe(r)) return;
    const o = out[cidOfRow(r, list)];
    if (!o) return;
    const x = r.date ? (o.dates[r.date] = o.dates[r.date] || {stops: 0, packs: 0}) : o.nodate;
    x.stops++; x.packs += packsCount(r.packs); o.active++;
  });
  return out;
}
// «Архив: кто что отвёз» — доставленные строки с курьером, источником и деньгами курьеру
function deliveredAt(r) {
  const m = /(\d\d)\.(\d\d)\.(\d{4})(?:,?\s+(\d\d:\d\d))?/.exec(String(r.delivered_at || "")) || /(\d\d)\.(\d\d)\.(\d{4})/.exec(String(r.date || ""));
  return m ? {iso: `${m[3]}-${m[2]}-${m[1]}`, time: m[4] || "", dmy: `${m[1]}.${m[2]}.${m[3]}`} : {iso: "", time: "", dmy: ""};
}
function archiveRows(rows, list, f) {
  f = f || {};
  const q = String(f.q || "").trim().toLowerCase();
  return (rows || []).filter(r => r.status === "Доставлен" && !isFbsSheetRowSafe(r)).map(r => {
    const at = deliveredAt(r), c = courierOfRow(r, list), cash = typeof dealerCash === "function" ? dealerCash(r) : null;
    return {r, posting: r.posting, cb: r.cb || r.posting, iso: at.iso, dmy: at.dmy, time: at.time, cid: c ? c.id : cidOfRow(r, list),
      courier: c ? c.name : fixCourierName(r.courier) || "—", src: isDealerRow(r) ? "dl" : "oz", address: r.address || "",
      pay: num(r.pay), cash: cash ? cash.sum : 0, cashDone: cash ? cash.done : false, packs: r.packs || ""};
  }).filter(x => (!f.cid || x.cid === f.cid) && (!f.src || x.src === f.src) && (!f.from || (x.iso && x.iso >= f.from)) && (!f.to || (x.iso && x.iso <= f.to))
    && (!q || [x.cb, x.posting, x.address, x.courier, x.packs].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => (b.iso + b.time).localeCompare(a.iso + a.time) || String(b.posting).localeCompare(String(a.posting)));
}
function archiveTotals(items) {
  return items.reduce((t, x) => { t.n++; t.pay += x.pay; t.cash += x.cash; t[x.src]++; return t; }, {n: 0, pay: 0, cash: 0, oz: 0, dl: 0});
}
function archiveCsv(items) {
  const q = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const head = ["Дата", "Время", "Курьер", "Источник", "ЦБ", "Отправление", "Адрес", "Упаковки", "Курьеру, ₽", "Наличные, ₽", "Наличные сданы"];
  return "\ufeff" + [head].concat(items.map(x => [x.dmy, x.time, x.courier, x.src === "dl" ? "Дилер" : "Ozon", x.cb, x.posting, x.address, x.packs,
    Math.round(x.pay), x.cash ? Math.round(x.cash) : "", x.cash ? (x.cashDone ? "да" : "нет") : ""])).map(r => r.map(q).join(";")).join("\r\n");
}

// Свой склад отгрузки. Координаты — опубликованная точка квартала Щитниково, вл. 3 (Балашиха).
const DEPOT = {name: "квартал Щитниково, 3Ж", lat: 55.816013, lon: 37.844068};
function warehouseName(value) {
  const name = String(value || "").trim();
  return name || DEPOT.name;
}
function mskStamp(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ru-RU", {timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"});
}

// Пульс курьера: только точка и время. Чужие поля (статус, деньги, комментарий) отбрасываются.
const GEO_KEEP = 50;
function normalizeHeartbeat(data, now) {
  const src = data || {};
  const ts = Number(src.ts) || now || Date.now();
  const point = {ts};
  const lat = Number(src.lat), lng = Number(src.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    point.lat = Math.round(lat * 1e6) / 1e6;
    point.lng = Math.round(lng * 1e6) / 1e6;
    const acc = Number(src.acc);
    if (Number.isFinite(acc) && acc >= 0) point.acc = Math.round(acc);
  }
  const battery = Number(src.battery);
  if (src.battery != null && src.battery !== "" && Number.isFinite(battery)) point.battery = Math.max(0, Math.min(1, battery));
  return point;
}
function appendGeo(rows, point) {
  return (rows || []).concat([point]).slice(-GEO_KEEP);
}
function mskDay(ts) {
  return new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(ts));
}
function todayTrack(rows, now) {
  const day = mskDay(now || Date.now());
  return (rows || []).filter(p => p && p.lat != null && p.lng != null && mskDay(p.ts) === day);
}
function deliveryUnloadText(value) {
  const raw = String(value || "").trim();
  const [code, ...details] = raw.split(/,\s*/);
  const label = {delivery_default: "Стандартная доставка", lift: "Лифт", stairs: "Лестница", none: "Без разгрузки"}[code];
  return label ? [label, ...details].join(" · ") : raw || "—";
}

function geoSeenText(point, now) {
  if (!point || !point.ts) return "Нет данных о местоположении";
  const ts = Number(point.ts), age = Math.max(0, (now || Date.now()) - ts);
  const clock = new Date(ts).toLocaleTimeString("ru-RU", {timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit"});
  const acc = point.acc != null ? " · ±" + point.acc + " м" : "";
  const label = age < 3 * 60 * 1000 ? "В сети"
    : age < 60 * 60 * 1000 ? "Был в сети " + Math.max(1, Math.round(age / 60000)) + " мин назад"
    : "Был в сети " + Math.floor(age / 3600000) + " ч" + (Math.round(age % 3600000 / 60000) ? " " + Math.round(age % 3600000 / 60000) + " мин" : "") + " назад";
  return label + " · " + clock + acc;
}

// ---------- геопозиция курьера для менеджера: коротко «N мин назад» и свежесть ----------
// fresh ≤ 10 мин (зелёная точка), stale 10–60 мин (янтарная), old > 60 мин (серая), none — данных нет
const GEO_FRESH_MS = 10 * 60 * 1000, GEO_STALE_MS = 60 * 60 * 1000;
function geoAgeText(ageMs) {
  const m = Math.floor(Math.max(0, ageMs) / 60000);
  if (m < 1) return "только что";
  if (m < 60) return m + " мин назад";
  const h = Math.floor(m / 60), rest = m % 60;
  if (h < 24) return h + " ч" + (rest ? " " + rest + " мин" : "") + " назад";
  return Math.floor(h / 24) + " дн назад";
}
function geoFresh(point, now) {
  if (!point || !point.ts) return {level: "none", clock: "", age: "", stamp: "нет GPS", short: "нет GPS"};
  const ts = Number(point.ts), age = Math.max(0, (now || Date.now()) - ts);
  const clock = new Date(ts).toLocaleTimeString("ru-RU", {timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit"});
  const level = age <= GEO_FRESH_MS ? "fresh" : age <= GEO_STALE_MS ? "stale" : "old";
  const ago = geoAgeText(age);
  return {level, clock, age: ago, stamp: ago, short: ago};
}
function geoDotHtml(level) { return '<i class="gf-dot gf-' + level + '" aria-hidden="true"></i>'; }
// Что курьер делает сейчас — по его активным заказам (Новый / Согласован): «На месте у …», «В пути к …» или счётчик остановок
function courierActivity(rows, cid, list, today) {
  const mine = (rows || []).filter(r => r && !isFbsSheetRowSafe(r) && !isReturnRow(r) && (r.status === "Новый" || r.status === "Согласован") && cidOfRow(r, list) === cid);
  const addr = r => {
    const parts = String(r.address || "").split(",").map(x => x.trim()).filter(x => x && !/^\d{6}$/.test(x) && !/^Россия$/i.test(x));
    const s = (parts.length > 2 ? parts.slice(-2) : parts).join(", ");
    return s.length > 42 ? s.slice(0, 41) + "…" : s || r.cb || "точке";
  };
  const withNote = mine.map(r => ({r, n: courierNotes(r.courier_comment)}));
  const here = withNote.find(x => x.n.onsite), way = withNote.find(x => x.n.enroute && !x.n.onsite);
  const todayN = mine.filter(r => r.date === today).length, undatedN = mine.filter(r => !r.date).length;
  const counts = mine.length ? "Остановки: сегодня " + todayN + " · без даты " + undatedN + " · всего " + mine.length : "Нет активных заказов";
  if (here) return {kind: "onsite", short: "на месте", text: "На месте у " + addr(here.r), counts, total: mine.length, todayN, undatedN};
  if (way) return {kind: "enroute", short: "в пути", text: "В пути к " + addr(way.r), counts, total: mine.length, todayN, undatedN};
  return {kind: mine.length ? "stops" : "idle", short: "", text: counts, counts, total: mine.length, todayN, undatedN};
}

function ozonInfoHtml(info) {
  if (!info) return "";
  const esc = x => String(x ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const rows = [["Получатель", info.customer], ["Заказ Ozon", info.order], ["Создан", info.created],
    ["Отгрузка до", info.shipment], ["Окно доставки", info.window], ["Служба", info.delivery],
    ["Связанные отправления", info.related], ["Штрихкоды", info.barcodes], ["Склад", warehouseName(info.warehouse)]]
    .filter(([, value]) => value).map(([label, value]) => `<div class="sitem"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join("");
  return `<div class="sgroup">Данные Ozon</div>${rows || '<p class="mut">Дополнительные данные появятся после обновления заказа.</p>'}`;
}

// Расчёт с курьером по строкам листа «Доставки»: доставленные — к выплате, «Новый»/«Согласован» — в работе.
const num = x => Number(String(x ?? "").replace(/[^\d.-]/g, "")) || 0;
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

function deliveryReport(rows, payments) {
  const sum = list => ({n: list.length, delivery: list.reduce((a, r) => a + num(r.delivery), 0),
    lift: list.reduce((a, r) => a + num(r.lift), 0), pay: list.reduce((a, r) => a + num(r.pay), 0)});
  const done = rows.filter(r => r.status === "Доставлен");
  const byMonth = {};
  for (const r of done) {
    const m = /(\d\d)\.(\d{4})/.exec(r.delivered_at || r.sent);  // месяц доставки, у старых — месяц заказа
    const key = m ? `${m[2]}-${m[1]}` : "—";
    (byMonth[key] = byMonth[key] || []).push(r);
  }
  const paid = (payments || []).reduce((acc, p) => acc + num(p.amount), 0);
  const cashRows = done.filter(r => typeof dealerCash === "function" && dealerCash(r));
  const cashDue = cashRows.filter(r => !dealerCash(r).done);
  return {
    paid, left: sum(done).pay - paid, payments: payments || [], hasPayments: Array.isArray(payments),
    done: sum(done),
    ozon: sum(done.filter(r => !isDealerPosting(r.posting))), dealers: sum(done.filter(r => isDealerPosting(r.posting))),
    cash: {due: cashDue.reduce((a, r) => a + dealerCash(r).sum, 0), n: cashDue.length, rows: cashDue,
      handed: cashRows.length - cashDue.length},
    active: sum(rows.filter(r => r.status === "Новый" || r.status === "Согласован")),
    months: Object.keys(byMonth).sort().reverse().map(k => ({
      label: k === "—" ? "без даты" : `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`, ...sum(byMonth[k])})),
  };
}

const plural = (n, one, few, many) =>
  `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;

// opts: {title, leftLabel, admin} — admin показывает форму записи выплаты и кнопки удаления
function reportHtml(rep, opts) {
  const rub = x => Math.round(x).toLocaleString("ru-RU").replace(/\u00a0/g, " ") + " ₽";
  const esc = x => String(x ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  if (opts.paysError) return `<div class="card report"><p>${esc(opts.paysError)}</p><button type="button" data-pay-retry>Повторить</button></div>`;
  const months = rep.months.map(m => `<tr><td>${m.label}<div class="mut">${plural(m.n, "доставка", "доставки", "доставок")} · доставка ${rub(m.delivery)} · разгрузка ${rub(m.lift)}</div></td><td>${rub(m.pay)}</td></tr>`).join("");
  const pays = [...rep.payments].reverse().map(p => `<tr><td>${esc(p.date)}${p.comment ? `<div class="mut">${esc(p.comment)}</div>` : ""}</td>` +
    `<td>${rub(num(p.amount))}${opts.admin && p.id ? ` <button class="text" data-unpay="${esc(p.id)}" aria-label="Удалить выплату">✕</button>` : ""}</td></tr>`).join("");
  const today = new Date().toISOString().slice(0, 10);
  const form = opts.admin && rep.hasPayments ? `<form class="payform" data-pay>
<input name="amount" inputmode="numeric" placeholder="Сумма, ₽" aria-label="Сумма выплаты" required>
<input name="date" type="date" value="${today}" aria-label="Дата выплаты">
<input name="comment" placeholder="Комментарий (необязательно)" aria-label="Комментарий">
<button>Записать выплату</button></form>` : "";
  const big = rep.hasPayments ? rep.left : rep.done.pay;
  // свёрнуто — одна строка: сколько осталось + «Расчёт ›»; всё остальное — по нажатию
  return `<details class="card report"><summary><span class="rsum"><span class="mut">${opts.title}</span>
<span class="v num ${rep.hasPayments && big === 0 ? "green" : ""}">${big < 0 ? rub(-big) + ' <small class="mut">переплата</small>' : rub(big)}</span></span><span class="more">Расчёт ›</span></summary>
<div class="mut rdet">${rep.hasPayments ? `Начислено ${rub(rep.done.pay)} · выплачено ${rub(rep.paid)}<br>` : ""}` +
`${plural(rep.done.n, "доставка", "доставки", "доставок")}: доставка ${rub(rep.done.delivery)} · разгрузка ${rub(rep.done.lift)}` +
`${rep.dealers && rep.dealers.n ? `<br>Ozon ${rub(rep.ozon.pay)} · Дилеры ${rub(rep.dealers.pay)}` : ""}` +
`${rep.active.n ? `<br>В работе: ${plural(rep.active.n, "заказ", "заказа", "заказов")} на ${rub(rep.active.pay)}` : ""}</div>
${rep.hasPayments ? `<h3>Выплаты</h3>${form}${pays ? `<table>${pays}</table>` : '<p class="mut">Выплат пока не записано</p>'}`
    : opts.admin ? '<p class="mut">Чтобы учитывать выплаты, обновите скрипт таблицы.</p>' : ""}
${rep.cash && rep.cash.n ? `<div class="cashdue"><span>Наличные к сдаче</span><b class="num">${rub(rep.cash.due)}</b><small>${plural(rep.cash.n, "заказ", "заказа", "заказов")} · отдать владельцу</small></div>` : ""}
<h3>По месяцам</h3><table>${months}</table></details>`;
}

// ---------- нижнее меню и всплывающие подсказки (общие для обеих страниц) ----------
// Меню выезжает снизу; закрывается фоном, «Закрыть» или свайпом вниз
function sheetShow() {
  const s = document.getElementById("sheet");
  if (s.classList.contains("show")) return;  // уже открыто — только обновили содержимое
  s.hidden = false;
  document.body.classList.add("noscroll");
  const panel = s.querySelector(".sheet-panel");
  if (panel && !panel.hasAttribute("tabindex")) panel.tabIndex = -1;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    s.classList.add("show");
    if (panel && !panel.contains(document.activeElement)) panel.focus({preventScroll: true});
  }));
  buzz();
}
function sheetHide() {
  const s = document.getElementById("sheet");
  if (!s || s.hidden) return;
  s.classList.remove("show");
  s.querySelector(".sheet-panel").style.transform = "";
  document.body.classList.remove("noscroll");
  setTimeout(() => { if (!s.classList.contains("show")) s.hidden = true; }, 300);
}
(() => {
  // config.js подключает и sw.js: там нет страницы, и ошибка здесь сломала бы пуши
  if (typeof document === "undefined") return;
  const p = document.querySelector("#sheet .sheet-panel");
  if (!p) return;
  let y0 = null, dy = 0;
  p.addEventListener("touchstart", ev => { y0 = p.scrollTop > 0 ? null : ev.touches[0].clientY; dy = 0; }, {passive: true});
  p.addEventListener("touchmove", ev => {
    if (y0 === null) return;
    dy = Math.max(0, ev.touches[0].clientY - y0);
    p.style.transition = "none"; p.style.transform = `translateY(${dy}px)`;
  }, {passive: true});
  p.addEventListener("touchend", () => {
    if (y0 === null) return;
    y0 = null; p.style.transition = "";
    if (dy > 90) sheetHide(); else p.style.transform = "";
  });
  addEventListener("keydown", ev => {
    if (ev.key !== "Escape" || ev.defaultPrevented) return;
    const modal = document.querySelector(".modal-bg:not([hidden])");
    if (modal) { (modal.querySelector("[id$='-cancel'], [id$='-close']") || {}).click?.(); return; }
    const s = document.getElementById("sheet");
    if (s && !s.hidden) sheetHide();
  });
})();
// ---------- загрузка: заставка, скелетоны, крутящаяся кнопка «Обновить» ----------
// Заставка (#splash) уже в разметке страницы; убираем плавно после первой отрисовки данных, но не раньше ~0,7 с — без мигания
function splashHide() {
  const s = typeof document !== "undefined" && document.getElementById("splash");
  if (!s || s.classList.contains("out")) return;
  const wait = Math.max(0, 700 - performance.now());
  setTimeout(() => { s.classList.add("done"); setTimeout(() => { s.classList.add("out"); setTimeout(() => s.remove(), 500); }, 260); }, wait);
}
// Подпись под логотипом во время загрузки: «Загружаем заказы…» → «Сверяем с Ozon…»
function splashStep(text) {
  const t = typeof document !== "undefined" && document.querySelector("#splash .sp-sub");
  if (t && text) t.textContent = text;
}
// Скелетоны повторяют настоящие карточки: hero (сумма + 3 показателя) и карточка заказа (бейдж, адрес, факты, кнопки)
function skelHero() {
  return `<div class="hero sk-hero" aria-hidden="true"><div class="r"><i class="skl w30"></i><i class="skl pill ml"></i></div>
<i class="skl big"></i><i class="skl w45 sm"></i>
<div class="hstats">${'<div><i class="skl w60 xs"></i><i class="skl w80"></i></div>'.repeat(3)}</div></div>`;
}
function skelCards(n = 3, opts = {}) {
  const card = i => `<div class="card sk-card" style="--d:${i * .12}s" aria-hidden="true">
<div class="r"><i class="skl pill w40"></i><i class="skl w20 ml"></i></div>
<i class="skl ttl w80"></i>${opts.compact ? "" : '<i class="skl ttl w55"></i>'}<i class="skl w45 sm"></i>
<div class="sk-facts">${'<div><i class="skl w50 xs"></i><i class="skl w70"></i></div>'.repeat(3)}</div>
<div class="sk-btns"><i class="skl btn"></i><i class="skl btn"></i></div></div>`;
  return `<div class="sk-wrap" role="status" aria-label="Загрузка">${Array.from({length: n}, (_, i) => card(i)).join("")}</div>`;
}
// «Обновить»: значок крутится, пока идёт загрузка (фоновая сверка кнопку не трогает)
function busyBtn(btn, run) {
  if (!btn || btn.classList.contains("busy")) return Promise.resolve(run && run());
  btn.classList.add("busy");
  btn.setAttribute("aria-busy", "true");
  const started = Date.now();
  return Promise.resolve().then(run).finally(() => setTimeout(() => { btn.classList.remove("busy"); btn.removeAttribute("aria-busy"); },
    Math.max(0, 600 - (Date.now() - started))));  // хотя бы один оборот, чтобы было видно
}

// Линия маршрута дорисовывается по точкам. При prefers-reduced-motion сразу целиком.
function paintRoute(map, sourceId, coords) {
  const src = map && map.getSource(sourceId);
  if (!src) return;
  const feature = line => ({type: "Feature", properties: {road: true}, geometry: {type: "LineString", coordinates: line}});
  if (!coords || coords.length < 2) { src.setData({type: "FeatureCollection", features: []}); return; }
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || coords.length < 8 || typeof requestAnimationFrame !== "function") { src.setData(feature(coords)); return; }
  let i = 2;
  const step = () => {
    if (!map.getSource(sourceId)) return;
    map.getSource(sourceId).setData(feature(coords.slice(0, i)));
    i += Math.max(1, Math.ceil(coords.length / 28));
    if (i < coords.length) requestAnimationFrame(step);
    else map.getSource(sourceId).setData(feature(coords));
  };
  step();
}
function tickCount(root) {
  if (!root || typeof requestAnimationFrame !== "function") return;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  root.querySelectorAll("[data-count]").forEach(el => {
    const target = Number(el.dataset.count) || 0, node = el.querySelector("span") || el, t0 = performance.now();
    const run = now => {
      const k = Math.min(1, (now - t0) / 520);
      node.textContent = Math.round(target * (1 - (1 - k) ** 3)).toLocaleString("ru-RU").replace(/\u00a0/g, " ");
      if (k < 1) requestAnimationFrame(run);
    };
    requestAnimationFrame(run);
  });
}

function toast(msg, bad) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("aria-live", "polite"); document.body.append(t); }
  t.textContent = msg;
  t.className = "toast show" + (bad ? " bad" : "");
  buzz(bad ? [30, 60, 30] : 15);
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.classList.remove("show"), bad ? 5000 : 2500);
}

// Короткая вибрация на Android (iPhone вибрацию с сайтов не поддерживает — там просто ничего не произойдёт)
function buzz(ms = 10) { try { if (!navigator.userActivation || navigator.userActivation.hasBeenActive) navigator.vibrate?.(ms); } catch {} }

// «Потянуть вниз» в самом верху страницы — обновить список
function pullToRefresh(onRefresh) {
  const ind = document.createElement("div");
  ind.className = "ptr";
  ind.setAttribute("aria-hidden", "true");
  ind.innerHTML = "<span>↓</span>";
  document.body.prepend(ind);
  const READY = 70;
  let y0 = null, h = 0, busy = false;
  const set = v => {
    h = v;
    ind.style.transform = `translateY(${v - 48}px)`;
    ind.style.opacity = Math.min(1, v / READY);
    ind.classList.toggle("ready", v >= READY);
  };
  addEventListener("touchstart", ev => {
    const sheet = document.getElementById("sheet");
    y0 = !busy && scrollY <= 0 && (!sheet || sheet.hidden) && !ev.target.closest("#mapbox") ? ev.touches[0].clientY : null;
  }, {passive: true});
  addEventListener("touchmove", ev => {
    if (y0 === null) return;
    const v = Math.min(110, Math.max(0, ev.touches[0].clientY - y0) * 0.5);
    if (v >= READY && h < READY) buzz();
    ind.style.transition = "none";
    set(v);
  }, {passive: true});
  addEventListener("touchend", () => {
    if (y0 === null) return;
    y0 = null;
    ind.style.transition = "";
    if (h < READY) { set(0); return; }
    busy = true;
    ind.classList.add("spin");
    set(READY);
    Promise.resolve(onRefresh()).finally(() => { busy = false; ind.classList.remove("spin"); set(0); });
  });
}

// ---------- единые линейные иконки (вместо эмодзи: одинаково выглядят на iPhone и Android) ----------
const ICONS = {
  cash: "M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6.5 10v4M17.5 10v4",
  store: "M4 10v10h16V10M3 10l2-6h14l2 6zM3 10h18M10 20v-5h4v5",
  phone: "M20.5 16.4v2.7a1.8 1.8 0 0 1-2 1.8 17.8 17.8 0 0 1-7.8-2.8 17.5 17.5 0 0 1-5.4-5.4A17.8 17.8 0 0 1 2.5 4.9a1.8 1.8 0 0 1 1.8-2h2.7a1.8 1.8 0 0 1 1.8 1.6c.1.9.3 1.7.6 2.5a1.8 1.8 0 0 1-.4 1.9L7.9 10a14.4 14.4 0 0 0 5.4 5.4l1.1-1.1a1.8 1.8 0 0 1 1.9-.4c.8.3 1.6.5 2.5.6a1.8 1.8 0 0 1 1.6 1.9z",
  bell: "M6.5 9a5.5 5.5 0 0 1 11 0c0 6 2.5 7.5 2.5 7.5H4s2.5-1.5 2.5-7.5M10.2 20a2 2 0 0 0 3.6 0",
  edit: "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3zM14 8l2 2",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  calc: "M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 7h7v3h-7zM8.5 14h.01M12 14h.01M15.5 14h.01M8.5 17.5h.01M12 17.5h.01M15.5 17.5h.01",
  orders: "M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v15.5l-2.2-1.5-2.1 1.5-2.2-1.5-2.2 1.5-2.1-1.5-2.2 1.5V5A1.5 1.5 0 0 1 7 3.5zM9 8.5h6M9 12.5h4",
  copy: "M9 9h9.5A1.5 1.5 0 0 1 20 10.5V19a1.5 1.5 0 0 1-1.5 1.5H10A1.5 1.5 0 0 1 8.5 19V9.5M15.5 9V5.5A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3",
  nav: "M4 11.2l16-7.2-7.2 16-1.9-6.9z",
  map: "M9 4.5l-5 2v13l5-2 6 2 5-2v-13l-5 2zM9 4.5v13M15 6.5v13",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  user: "M18.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H9a3.5 3.5 0 0 0-3.5 3.5V20M12 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  pin: "M19 10c0 5.5-7 11-7 11s-7-5.5-7-11a7 7 0 0 1 14 0zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  truck: "M3 6.5A1.5 1.5 0 0 1 4.5 5h8A1.5 1.5 0 0 1 14 6.5V16H3zM14 9h3.6a1 1 0 0 1 .8.4l2.4 3.1a1 1 0 0 1 .2.6V16h-7M7.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  theme: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4",
  moon: "M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  checkc: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.3 12.3l2.6 2.6 5-5.2",
  cal: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8.5 3v4M15.5 3v4",
  calcheck: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8.5 3v4M15.5 3v4M9 15l2 2 4-4",
  today: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8.5 3v4M15.5 3v4M8 14h3v3H8z",
  box: "M20 7.5l-8-4.5-8 4.5 8 4.5 8-4.5zM4 7.5v9l8 4.5 8-4.5v-9M12 12v9",
  lift: "M6 3.5h12A1.5 1.5 0 0 1 19.5 5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5zM9 9.5l3-3 3 3M9 14.5l3 3 3-3",
  note: "M6 3.5h8.5l4 4V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5zM14 3.5V8h4.5M8 12.5h8M8 16h5",
  send: "M20.5 3.5L10 14M20.5 3.5l-6.5 17-4-6.5-6.5-4z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  key: "M15 13.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM11.8 12.2L4 20M6.5 17.5l2 2M9 15l1.5 1.5",
  x: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  locate: "M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  fit: "M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15",
  back: "M14.5 18l-6-6 6-6",
  ret: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  chev: "M9.5 6l6 6-6 6",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
  wait: "M6 3h12M6 21h12M7 3v3.5a5 5 0 0 0 10 0V3M7 21v-3.5a5 5 0 0 1 10 0V21",
  alert: "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
  team: "M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.3M15.5 4.6a3.5 3.5 0 0 1 0 6.8",
  plus: "M12 5v14M5 12h14",
  download: "M12 4v11M7 10.5l5 5 5-5M5 20h14",
  swap: "M7 4L3.5 7.5 7 11M3.5 7.5H16M17 13l3.5 3.5L17 20M20.5 16.5H8",
  undo: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8",
  select: "M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4zM8.5 12l2.5 2.5 4.5-5",
  lock: "M7.5 11V8a4.5 4.5 0 0 1 9 0v3M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 17.5 21h-11A1.5 1.5 0 0 1 5 19.5v-7A1.5 1.5 0 0 1 6.5 11z",
};
const ic = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ""}"/></svg>`;

// ---------- Подсказка «кому удобнее по маршруту» и быстрый разбор текста дилера ----------
function areaToken(address) {
  const parts = String(address || "").split(",").map(x => x.trim()).filter(Boolean);
  const skip = /^(россия|russia|рф|\d{5,6}|московская\s+обл(асть|\.)?|мо)$/i;
  for (const p of parts) if (!skip.test(p)) {
    return p.toLowerCase().replace(/ё/g, "е").replace(/^(г\.?\s*|город\s+|гор\.\s*|го\s+|городской округ\s+)/, "").replace(/\s+г\.?$/, "").trim();
  }
  return "";
}
function llPoint(r) {
  const lat = Number(String(r && r.lat || "").replace(",", ".").trim());
  const lon = Number(String(r && r.lon || "").replace(",", ".").trim());
  return lat > 40 && lat < 70 && lon > 20 && lon < 60 ? {lat, lon} : null;
}
function kmDist(a, b) {
  const R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Возвращает {cid, label, why} — какому активному курьеру удобнее отдать заказ target. Те же правила, что MC_choose в Couriers.gs:
// 1) курьер из столбца E таблицы дилеров; 2) «по пути» (Ozon + дилеры того же дня; ≤ 10 км, в ту же сторону от склада ≤ 18 км,
// тот же город МО), без перегруза (> 6 точек или > 60 уп, если у другого есть место); 3) свободен в этот день;
// 4) меньше точек → меньше упаковок → ближе → меньше заказов → основной. Без даты: «по пути» к точкам без даты и на сегодня,
// иначе меньше заказов → меньше упаковок → основной.
const AA = {routeKm: 10, sectorKm: 18, sectorDeg: 34, tieKm: 2, nearKm: 0.5, areaKm: 8, capPacks: 60, capStops: 6};
const COURIER_ALIASES = {"миша": "михаил", "рашик": "рашад"};
function courierByName(list, name) {
  const n = fixCourierName(name).toLowerCase();
  if (!n) return null;
  return (list || []).find(c => c.name.toLowerCase() === n) || (COURIER_ALIASES[n] && (list || []).find(c => c.name.toLowerCase() === COURIER_ALIASES[n])) || null;
}
function courierGenSafe(name) { return typeof courierGen === "function" ? courierGen(name) : name; }
function recommendCourier(target, rows, list, opt = {}) {
  const active = (list || []).filter(c => c && c.active !== false);
  if (active.length < 2 || !target) return null;
  const wantName = target.want || (isDealerRow(target) && (dealerOf(target) || {}).want) || "";
  const w0 = wantName ? courierByName(active, wantName) : null;
  if (w0) return {cid: w0.id, why: "dealer", label: "выбран в таблице дилеров"};
  const date = loadKey(target.date || "").trim();
  const today = opt.today || (typeof todayStr === "function" ? todayStr() : "");
  const add = packsCount(target.packs);
  const open = (rows || []).filter(o => o && String(o.posting || "").trim() !== String(target.posting || "").trim() && (o.status === "Новый" || o.status === "Согласован") && !isFbsSheetRowSafe(o) && isAssigned(o));
  const me = llPoint(target), area0 = areaToken(target.address), area = area0 && area0 !== "москва" ? area0 : "";
  const bearing = p => Math.atan2(p.lat - DEPOT.lat, (p.lon - DEPOT.lon) * Math.cos(DEPOT.lat * Math.PI / 180)) * 180 / Math.PI;
  const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  const meAng = me && kmDist(me, DEPOT) > 2 ? bearing(me) : null;
  const hitOf = o => {
    const p = llPoint(o), oa = areaToken(o.address);
    if (me && p) {
      const km = kmDist(me, p);
      if (km <= AA.routeKm) return {km};
      if (km <= AA.sectorKm && meAng !== null && kmDist(p, DEPOT) > 2 && angDiff(meAng, bearing(p)) <= AA.sectorDeg) return {km};
      if (km <= AA.sectorKm && area && oa === area) return {km, area};
      return null;
    }
    return area && oa === area ? {km: AA.areaKm, area} : null;
  };
  const sum = arr => arr.reduce((s, o) => s + packsCount(o.packs), 0);
  const cand = active.map(c => {
    const mine = open.filter(o => cidOfRow(o, active) === c.id);
    const day = mine.filter(o => { const d = loadKey(o.date || "").trim(); return date ? d === date : (!d || (today && d === today)); });
    const x = {c, mine, day, stops: day.length, packs: sum(day), total: mine.length, totalPacks: sum(mine), hit: null, hitO: null};
    day.forEach(o => { const h = hitOf(o); if (h && (!x.hit || h.km < x.hit.km)) { x.hit = h; x.hitO = o; } });
    x.over = x.stops + 1 > AA.capStops || x.packs + add > AA.capPacks;
    return x;
  });
  const keepMin = (arr, f) => { const m = Math.min(...arr.map(f)); return arr.filter(x => f(x) === m); };
  const nearer = (arr, stops) => {  // как MC_nearer_: координаты (допуск 0,5 км), иначе город / район
    if (arr.length < 2) return arr;
    if (me) {
      arr.forEach(x => { x.km = Infinity; stops(x).forEach(o => { const p = llPoint(o); if (p) x.km = Math.min(x.km, kmDist(me, p)); }); });
      if (arr.every(x => isFinite(x.km))) { const b = Math.min(...arr.map(x => x.km)); return arr.filter(x => x.km - b <= AA.nearKm); }
    }
    const hits = area0 ? arr.filter(x => stops(x).some(o => areaToken(o.address) === area0)) : [];
    return hits.length ? hits : arr;
  };
  const room = cand.filter(x => !x.over), pool = room.length ? room : cand;
  const skipped = room.length ? cand.filter(x => x.over && x.hit) : [];
  const note = skipped.length ? " (" + skipped.map(x => "у " + courierGenSafe(x.c.name) + " уже " + x.stops + " т. · " + x.packs + " уп").join(", ") + ")" : "";
  const mainOf = arr => arr.find(x => x.c.main) || arr[0];
  const fmtKm = km => km < 10 ? (Math.round(km * 10) / 10).toFixed(1).replace(".", ",") : String(Math.round(km));
  const titled = s => String(s || "").replace(/(^|[\s-])([а-яёa-z])/g, (m, p, ch) => p + ch.toUpperCase());
  const way = pool.filter(x => x.hit);
  if (way.length) {
    const best = Math.min(...way.map(x => x.hit.km));
    let w = way.filter(x => x.hit.km - best <= AA.tieKm);
    if (w.length > 1) w = keepMin(w, x => x.stops);
    if (w.length > 1) w = keepMin(w, x => x.packs);
    if (w.length > 1) w = keepMin(w, x => Math.round(x.hit.km * 10));
    const x = mainOf(w), lbl = String(x.hitO.cb || "").trim() || String(x.hitO.posting || "").trim();
    return {cid: x.c.id, why: "route", label: "по пути с " + lbl + " (" + (x.hit.area ? titled(x.hit.area) : fmtKm(x.hit.km) + " км") + ")"};
  }
  const LBL = {stops: "меньше точек в этот день", packs: "меньше упаковок в этот день", packs_all: "меньше упаковок", near: "ближе к его точкам", orders: "меньше заказов", main: "основной курьер"};
  let steps;
  if (date) {
    let idle = pool.filter(x => x.stops === 0);
    if (idle.length) {
      if (idle.length > 1) idle = keepMin(idle, x => x.total);
      if (idle.length > 1) idle = nearer(idle, x => x.mine);
      return {cid: mainOf(idle).c.id, why: "idle", label: "свободен в этот день" + note};
    }
    steps = [["stops", x => x.stops], ["packs", x => x.packs], ["near", null], ["orders", x => x.total]];
  } else steps = [["orders", x => x.total], ["packs_all", x => x.totalPacks]];
  let c2 = pool;
  for (const [why, f] of steps) {
    if (c2.length < 2) break;
    const before = c2.length;
    c2 = f ? keepMin(c2, f) : nearer(c2, x => x.day);
    if (c2.length === 1 && before > 1) return {cid: c2[0].c.id, why, label: LBL[why] + note};
  }
  return {cid: mainOf(c2).c.id, why: "main", label: LBL.main + note};
}

// Быстрый разбор сообщения дилера из WhatsApp / Telegram для формы «Новый заказ дилера»
function parseDealerChatText(raw) {
  const s = String(raw || "").trim();
  if (!s) return {};
  const out = {};
  const cbM = /(?:ууцб|цб)\s*[-–—]?\s*\d+/gi.exec(s);
  if (cbM) out.cb = cbM[0].toUpperCase().replace(/\s+/g, "").replace(/[–—]/g, "-").replace(/^(УУЦБ|ЦБ)(\d)/, "$1-$2");
  const phs = [];
  s.replace(/(?:\+?\d[\d\s()\-]{8,}\d)/g, m => {
    const d = m.replace(/\D/g, "");
    if (d.length === 11 && /^[78]/.test(d)) phs.push("+7" + d.slice(1));
    else if (d.length === 10 && /^9/.test(d)) phs.push("+7" + d);
    return "";
  });
  if (phs.length) out.phone = phs[0];
  if (phs.length > 1) out.foreman = phs[1];
  const pkM = /(\d+)\s*(?:уп|кор|пач)/i.exec(s);
  if (pkM) out.packs = pkM[1] + " уп";
  const dtM = /(?:доставк[а-яё]*\s*(?:до|на)?\s*)?\b(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?!\d)/i.exec(s);
  if (dtM) {
    const now = new Date(), d = +dtM[1], mo = +dtM[2];
    let y = dtM[3] ? (dtM[3].length === 2 ? 2000 + +dtM[3] : +dtM[3]) : now.getFullYear();
    if (!dtM[3] && mo < now.getMonth() + 1 - 6) y++;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const tmM = /(?:с\s*)?(\d{1,2})(?::(\d{2}))?\s*(?:[-–—]|до)\s*(\d{1,2})(?::(\d{2}))?/i.exec(s);
  if (tmM && +tmM[1] <= 23 && +tmM[3] <= 23) out.time = `${String(tmM[1]).padStart(2, "0")}:${tmM[2] || "00"}–${String(tmM[3]).padStart(2, "0")}:${tmM[4] || "00"}`;
  else if (/до\s+обеда/i.test(s)) out.time = "до обеда";
  else if (/после\s+обеда/i.test(s)) out.time = "после обеда";
  if (/нал|забрать\s+деньги|взять\s+деньги|оплат[а-яё]*\s+на\s+месте/i.test(s)) {
    const clean = s.replace(/(?:\+7|8)[\s(]*9\d\d[\s)\-]*\d{3}[\s\-]*\d\d[\s\-]*\d\d/g, " ").replace(/\b\d{1,2}\.\d{1,2}(\.\d{2,4})?\b/g, " ");
    const cm = /(?:нал[а-яё]*|забрать|сумм[а-яё]*|=)\s*:?\s*(\d{1,3}(?:[ \u00a0]\d{3})+|\d{3,7})/i.exec(clean);
    if (cm) out.cash = String(Number(cm[1].replace(/\s/g, "")) || "");
  }
  const addrLines = s.split(/\n|;/).map(l => l.trim()).filter(l => /(?:москва|обл|г\.|город|ул\.|улица|пр-?т|проспект|ш\.|шоссе|д\.|дом|кв\.|мкр|химки|балашиха|мытищи|подольск|люберцы|одинцово|красногорск|королев|видное|домодедово|пушкино|щелково)/i.test(l));
  if (addrLines.length) out.address = addrLines[0];
  return out;
}

// История заказа: этапы по порядку; первый незавершённый подсвечен как текущий
const shortDate = s => String(s || "").replace(/\.20\d\d/, "");
function timelineHtml(steps) {
  const esc = x => String(x ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const cur = steps.findIndex(x => !x.done);
  return `<ol class="tl" aria-label="История заказа">${steps.map((x, i) =>
    `<li class="${x.done ? "done" : i === cur ? "now" : ""}${x.warn ? " warn" : ""}"><b>${esc(x.label)}</b>` +
    `${x.when ? `<span class="mut num">${esc(shortDate(x.when))}</span>` : ""}</li>`).join("")}</ol>`;
}


// ---------- накладные ЦБ / УУЦБ (PDF или фото к заказу): общие помощники менеджера, дилеров и курьера ----------
// Файл хранит скрипт таблицы (Google Диск); страница получает его только по своему ключу (get_doc) — ссылок на Диск нет.
const DOC_MAX = 8 * 1024 * 1024;
const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
function docMimeOf(type, name) {
  let m = String(type || "").toLowerCase().split(";")[0].trim();
  if (m === "image/jpg" || m === "image/pjpeg") m = "image/jpeg";
  if (!m || m === "application/octet-stream") {
    const ext = ((/\.([a-z0-9]+)$/i.exec(String(name || "")) || [])[1] || "").toLowerCase();
    m = {pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp"}[ext] || "";
  }
  return DOC_TYPES.includes(m) ? m : "";
}
// Понятная ошибка выбора файла или "" (размер проверяется после сжатия фото)
function docFileError(file, skipSize) {
  if (!file) return "Файл не выбран";
  if (/hei[cf]/i.test(String(file.type || "") + " " + String(file.name || ""))) return "Фото в формате HEIC не подходит — выберите JPG или PNG, либо сфотографируйте камерой";
  if (!docMimeOf(file.type, file.name)) return "Неподходящий формат — нужен PDF или фото (JPG, PNG, WebP)";
  if (!file.size) return "Файл пустой — выберите другой";
  if (!skipSize && file.size > DOC_MAX) return "Файл больше 8 МБ — сожмите его или сфотографируйте заново";
  return "";
}
const docIsPdf = d => !!d && String(d.mime || "") === "application/pdf";
// «2026-12-12 14:05» → «12.12 14:05»
function docAtText(at) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(String(at || ""));
  return m ? m[3] + "." + m[2] + (m[4] ? " " + m[4] + ":" + m[5] : "") : String(at || "");
}
function docErrText(err) {
  const m = String(err && err.message || err || "");
  if (/Неизвестное действие/.test(m)) return "Скрипт таблицы ещё не обновлён — накладные заработают после обновления";
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) return "Нет связи с таблицей — проверьте интернет и попробуйте ещё раз";
  return m || "Не получилось — попробуйте ещё раз";
}
function docBlobToB64(blob) {
  return new Promise((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result || "").replace(/^data:[^,]*?;base64,/i, ""));
    fr.onerror = () => bad(new Error("Не удалось прочитать файл"));
    fr.readAsDataURL(blob);
  });
}
// Большое фото — уменьшаем до 2400 px (JPEG): накладная читается, загрузка быстрее
async function docShrinkImage(file) {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  return await new Promise(res => c.toBlob(res, "image/jpeg", .85));
}
// Файл → {name, mime, data (base64), size}; ошибки — по-русски
async function docPrepare(file) {
  const err = docFileError(file, true);
  if (err) throw new Error(err);
  let mime = docMimeOf(file.type, file.name), name = String(file.name || "").trim() || "Накладная", blob = file;
  if (mime !== "application/pdf" && file.size > 2.5 * 1024 * 1024) {
    try {
      const small = await docShrinkImage(file);
      if (small && small.size && small.size < file.size) { blob = small; mime = "image/jpeg"; name = name.replace(/\.[a-z0-9]+$/i, "") + ".jpg"; }
    } catch { /* не вышло — отправим как есть */ }
  }
  if (blob.size > DOC_MAX) throw new Error("Файл больше 8 МБ — сожмите его или сфотографируйте заново");
  return {name, mime, data: await docBlobToB64(blob), size: blob.size};
}
function docB64ToBlob(b64, mime) {
  const bin = atob(String(b64 || "").replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], {type: mime || "application/octet-stream"});
}
const docEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
// Просмотр: фото — во весь экран; PDF — на компьютере прямо в окне, на телефоне кнопки «Открыть PDF» / «Скачать» / «Поделиться»
// (ссылка по нажатию — iOS / PWA не блокирует её, в отличие от window.open после загрузки)
function docShow(doc) {
  if (typeof document === "undefined" || !doc || !doc.data) return;
  const old = document.getElementById("docv");
  if (old && old._close) old._close();
  const mime = docMimeOf(doc.mime, doc.name) || doc.mime || "application/pdf";
  const name = String(doc.name || "Накладная");
  const blob = docB64ToBlob(doc.data, mime), url = URL.createObjectURL(blob);
  const pdf = mime === "application/pdf";
  const wide = typeof matchMedia === "function" && matchMedia("(min-width: 760px) and (pointer: fine)").matches;
  let file = null;
  try { file = new File([blob], name, {type: mime}); } catch { file = null; }
  const canShare = !!(file && navigator.canShare && navigator.share && navigator.canShare({files: [file]}));
  const el = document.createElement("div");
  el.id = "docv"; el.className = "docv" + (pdf ? " pdf" : " img");
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Накладная " + name);
  el.innerHTML = '<div class="docv-bar"><span class="docv-t"><b>' + docEsc(name) + '</b><small>' + (pdf ? "PDF" : "Фото") + ' · накладная</small></span>' +
    '<a class="docv-btn" href="' + url + '" download="' + docEsc(name) + '">Скачать</a>' +
    '<button type="button" class="docv-x" data-docv-close aria-label="Закрыть">✕</button></div>' +
    '<div class="docv-body">' + (pdf
      ? (wide ? '<iframe class="docv-frame" src="' + url + '" title="' + docEsc(name) + '"></iframe>' : "") +
        '<div class="docv-pdf"><div class="docv-ic">PDF</div><b>' + docEsc(name) + '</b><small>' + (wide ? "Если документ не виден выше — откройте его в новой вкладке" : "Накладная загружена — откройте или сохраните её") + '</small>' +
        '<a class="docv-open" href="' + url + '" target="_blank" rel="noopener">Открыть PDF</a>' +
        '<a class="docv-dl" href="' + url + '" download="' + docEsc(name) + '">Скачать</a>' +
        (canShare ? '<button type="button" class="docv-dl" data-docv-share>Поделиться / сохранить</button>' : "") + '</div>'
      : '<img class="docv-img" src="' + url + '" alt="' + docEsc(name) + '">') + '</div>';
  const close = () => {
    document.removeEventListener("keydown", onKey);
    el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const onKey = ev => { if (ev.key === "Escape") close(); };
  el._close = close;
  el.addEventListener("click", ev => {
    if (ev.target.closest("[data-docv-close]") || ev.target === el || ev.target.classList.contains("docv-body")) { close(); return; }
    if (ev.target.closest("[data-docv-share]")) navigator.share({files: [file], title: name}).catch(() => {});
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(el);
  const x = el.querySelector(".docv-x");
  if (x) x.focus({preventScroll: true});
}
// Загрузить и показать накладную заказа (ключ — свой: владелец, дилеры или курьер)
async function docOpenFor(key, posting, btn) {
  const label = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.classList.add("busy"); if (!btn.classList.contains("crow-btn")) btn.textContent = "Открываю…"; }
  try {
    const d = await sheetApi({action: "get_doc", key, posting});
    docShow(d);
  } catch (err) {
    if (typeof toast === "function") toast(docErrText(err), true);
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove("busy"); btn.innerHTML = label; }
  }
}

// Вес упаковочного листа хранится вместе с позициями в существующем поле «Груз».
function packingWeight(packs) {
  const match = /\| Вес 1С: (\d+(?:[.,]\d+)?) кг$/.exec(String(packs || ""));
  return match ? Number(match[1].replace(",", ".")) : 0;
}

// Представление груза для карточек. Исходный текст нужен для синхронизации и редактирования.
function cargoView(packs) {
  const raw = String(packs || "").trim();
  const kg = packingWeight(raw);
  const body = kg ? raw.slice(0, raw.lastIndexOf("| Вес 1С:")).trim() : raw;
  const total = body.match(/\| Всего упаковок: (\d+)$/);
  const lines = (total ? body.slice(0, total.index) : body).trim().split(/;\s*/).filter(Boolean);
  const count = total ? Number(total[1]) : packsCount(body);
  const amount = count ? count + " уп." : body || "—";
  const weight = kg ? kg.toLocaleString("ru-RU", {maximumFractionDigits: 6}) + " кг" : "";
  // Сохраняем свободное описание в старых заказах, в том числе когда количество не указано.
  const expand = kg || total || (count && !/^\d+\s*уп\.?$/i.test(body));
  const summary = [amount, weight && weight + " по 1С", lines.length > 1 && plural(lines.length, "позиция", "позиции", "позиций")].filter(Boolean).join(" · ");
  return {amount, weight, summary, lines: expand ? lines : [], check: /количество уточнить/i.test(body)};
}
function cargoDetails(cargo) {
  if (!cargo.lines.length) return "";
  const rows = cargo.lines.map(line => {
    const part = line.match(/^(\d+)\s*уп\.?\s*·\s*(.+)$/i);
    return `<li><span>${e(part ? part[2] : line)}</span>${part ? `<b>${e(part[1])} уп.</b>` : ""}</li>`;
  }).join("");
  return `<details class="cargo"><summary>${ic("box", "s")}Состав заказа · ${plural(cargo.lines.length, "позиция", "позиции", "позиций")}${ic("chev", "s")}</summary><ul>${rows}</ul></details>`;
}
