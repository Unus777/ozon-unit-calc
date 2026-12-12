/**
 * Couriers.gs — несколько курьеров: реестр, распределение заказов без конфликтов,
 * пуши / напоминания / геопозиция / выплаты по courier_id.
 *
 * Отдельный файл проекта Apps Script таблицы «Заказы озон». Секретов в файле нет.
 * Реестр — свойство скрипта COURIERS (JSON-массив):
 *   [{"id":"rashad","name":"Рашад","main":true,"color":"#3B63F0","active":true},
 *    {"id":"c2","name":"Михаил","key":"<ключ ≥24 символов>","color":"#8B5CF6","active":true}]
 * У основного курьера (Рашад) ключ по умолчанию — CONFIG.COURIER_KEY из Код.gs: его ссылка не меняется.
 * Если владелец перевыпустит ключ Рашада в приложении, новый ключ запишется в реестр, старый перестанет работать.
 *
 * Лист «Доставки»: справа от «Долгота» служебные столбцы — «ID курьера», «Версия» и «Источник» (создаются сами).
 * «Источник» — магазин заказа (ozon_almaly / ozon_remi / ym_remi / dealer, см. Sources.gs); пусто — по номеру и «Ozon: {src}».
 * Строки без «ID курьера» считаются заказами Рашада (кроме дилерских «Не назначен»).
 *
 * В route() Код.gs (после строки Дилеров):
 *   const mcOut = typeof courierRoute === "function" ? courierRoute(req) : undefined;  // несколько курьеров — Couriers.gs
 *   if (mcOut !== undefined) return mcOut;
 *
 * Разовые функции в редакторе: couriersSetup() — столбцы и миграция (строки и выплаты без ID → Рашад),
 * couriersTest() — сухой прогон (ничего не пишет).
 *
 * Автораспределение новых заказов (свойство AUTO_ASSIGN, по умолчанию "on"; переключатель — «Курьеры» → «Команда»).
 * Новый заказ без курьера (Ozon «Новый» с пустым «ID курьера», дилерский «Не назначен»; FBS 1020005035230080 — никогда):
 *   1) «Рашад доставит» / «Миша доставит» в столбце E таблицы дилеров → этому курьеру (маршрут не важен — кто дешевле, решаете вы);
 *   2) «по пути» — у курьера в этот день уже есть точка (Ozon или дилер) ≤ 10 км, в ту же сторону от склада ≤ 18 км или в том же
 *      городе МО; если с этим заказом у него > 6 точек или > 60 уп, а у другого есть место — пропускаем;
 *   3) свободен в этот день (меньше заказов за неделю → ближе → основной);
 *   4) меньше точек в этот день → меньше упаковок → ближе → меньше заказов → основной. Без даты — «по пути» к точкам без даты
 *      и на сегодня, иначе меньше заказов → меньше упаковок → основной.
 * Адреса без координат (бот Макса, дилерские из программы) — геокодер с кешем (MC_geocode_), только в памяти; не нашёл — город.
 * Причина по-русски — в журнале AUTO_ASSIGN_LOG и метке «авто» («по пути с ЦБ-1445 (4,2 км)», «свободен в этот день»…).
 * Выбор менеджера или столбца E — замок «вручную» в отдельном свойстве AUTO_ASSIGN_MANUAL (журнал его не вытесняет);
 * «Без курьера» замок снимает; правка даты / адреса / цены замок не ставит. Ставку по запросу курьера меняет только владелец.
 * Запуск: триггер дилеров (5 мин), загрузка списка менеджером, «Авто» в окнах отправки/назначения, создание Ozon-заказа без
 * курьера (action create и createRow() из Code.gs — так создаёт бот Макса). Заказы, которые уже ждали курьера до включения, не
 * трогаются. autoAssignTest() — сухой прогон, autoAssignSetup() — необязательное включение.
 */

var MC_MAIN_ID = "rashad";
var MC_COLORS = ["#3B63F0", "#8B5CF6", "#F97316", "#DB2777", "#0EA5E9", "#65A30D", "#CA8A04", "#0D9488"];
var MC_FBS_WH = "1020005035230080";
var MC_CID_HEAD = "ID курьера";
var MC_VER_HEAD = "Версия";
var MC_SRC_HEAD = "Источник";  // ozon_almaly | ozon_remi | ym_remi | dealer — Sources.gs (19 столбцов COLS не трогаем)
var MC_PAY_EXT = [["courier_id", "ID курьера"], ["from", "Период с"], ["to", "Период по"]];
var MC_UNASSIGNED = "Не назначен";
var MC_GEO_KEEP = 50;

/* ================= Чистые функции (проверяются в Node) ================= */

function MC_fixName(s) {
  var t = String(s || "").replace(/\s+/g, " ").trim().replace(/михааил/gi, "Михаил").slice(0, 30);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}
function MC_cleanId(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20); }
function MC_isColor(s) { return /^#[0-9a-f]{6}$/i.test(String(s || "")); }

/** Реестр из свойства COURIERS (новый или старый формат) + основной курьер с ключом из CONFIG */
function MC_normalize(raw, mainKey, mainName) {
  var list = Array.isArray(raw) ? raw.filter(function (c) { return c && typeof c === "object"; }) : [];
  var hasMain = list.some(function (c) { return c.main === true || MC_cleanId(c.id) === MC_MAIN_ID; });
  if (!hasMain) list = [{id: MC_MAIN_ID, name: mainName || "Рашад", main: true}].concat(list);
  var out = [], ids = {}, names = {}, mainSeen = false;
  list.forEach(function (c, i) {
    var main = !mainSeen && (c.main === true || MC_cleanId(c.id) === MC_MAIN_ID);
    var id = MC_cleanId(c.id) || (main ? MC_MAIN_ID : "c" + (i + 1));
    if (ids[id]) return;
    var name = MC_fixName(c.name) || (main ? MC_fixName(mainName) || "Рашад" : "Курьер " + (out.length + 1));
    if (names[name.toLowerCase()]) return;
    var key = String(c.key || "");
    var ownKey = key.length >= 24;
    if (main && !ownKey) key = String(mainKey || "");
    if (!main && !ownKey) return;  // курьер без ключа не сможет войти — пропускаем
    ids[id] = 1; names[name.toLowerCase()] = 1;
    if (main) mainSeen = true;
    out.push({id: id, name: name, key: key, ownKey: main ? ownKey : true,
      color: MC_isColor(c.color) ? c.color : MC_COLORS[out.length % MC_COLORS.length],
      active: c.active !== false, main: main});
  });
  return out;
}
/** Для свойства: у основного курьера без перевыпуска ключ не храним (он в CONFIG) */
function MC_serialize(reg) {
  return JSON.stringify(reg.map(function (c) {
    var o = {id: c.id, name: c.name, color: c.color, active: c.active !== false};
    if (c.main) o.main = true;
    if (!c.main || c.ownKey) o.key = c.key;
    return o;
  }));
}
function MC_byId(reg, id) { return (reg || []).filter(function (c) { return c.id === id; })[0] || null; }
function MC_byName(reg, name) {
  var n = MC_fixName(name).toLowerCase();
  if (!n) return null;
  var by = function (x) { return (reg || []).filter(function (c) { return c.name.toLowerCase() === x; })[0] || null; };
  return by(n) || (MC_ALIASES[n] ? by(MC_ALIASES[n]) : null);
}
function MC_main(reg) { return (reg || []).filter(function (c) { return c.main; })[0] || null; }

/** «у Михаила», «у Рашада» */
function MC_gen(name) {
  var n = String(name || "");
  if (/[бвгджзклмнпрстфхцчшщ]$/i.test(n)) return n + "а";
  if (/[йь]$/i.test(n)) return n.slice(0, -1) + "я";
  if (/[гкхжшщч]а$/i.test(n)) return n.slice(0, -1) + "и";
  if (/а$/i.test(n)) return n.slice(0, -1) + "ы";
  if (/я$/i.test(n)) return n.slice(0, -1) + "и";
  return n;
}

/** Чей заказ: «ID курьера» → имя в «Курьер» → Рашад; дилерские «Не назначен» — ничьи */
function MC_cidOf(row, reg) {
  var raw = MC_cleanId(row && row.courier_id);
  if (raw && MC_byId(reg, raw)) return raw;
  var name = MC_fixName(row && row.courier);
  if (name === MC_UNASSIGNED) return "";
  var c = MC_byName(reg, name);
  if (c) return c.id;
  if (raw) return raw;  // курьера удалили из реестра — заказ остаётся за его ID (в архиве)
  var m = MC_main(reg);
  return m ? m.id : "";
}

/** Склад FBS 1020005035230080 и «ППЗ» — никогда не курьеру */
function MC_isFbs(r) {
  if (!r) return false;
  if (/ППЗ/i.test(String(r.address || "")) || /ППЗ/i.test(String(r.unload || ""))) return true;
  var blob = [r.comment, r.address, r.unload, r.posting, r.warehouse, r.warehouse_id].join(" ");
  return blob.indexOf(MC_FBS_WH) >= 0 || /FBS Алмалы/i.test(blob);
}

function MC_packsOf(text) {
  var s = String(text || ""), re = /(\d+)\s*уп/gi, m, n = 0;
  while ((m = re.exec(s))) n += Number(m[1]) || 0;
  return n;
}
var MC_isActive = function (r) { return r && (r.status === "Новый" || r.status === "Согласован"); };

/** Загрузка курьеров по датам: {cid: {dates: {"дд.мм.гггг": {stops, packs}}, nodate: {...}, active}} */
function MC_load(rows, reg) {
  var out = {};
  (reg || []).forEach(function (c) { out[c.id] = {dates: {}, nodate: {stops: 0, packs: 0}, active: 0}; });
  (rows || []).forEach(function (r) {
    if (!MC_isActive(r) || MC_isFbs(r)) return;
    var cid = r.courier_id;
    if (!cid || !out[cid]) return;
    var slot = r.date ? (out[cid].dates[r.date] = out[cid].dates[r.date] || {stops: 0, packs: 0}) : out[cid].nodate;
    slot.stops++; slot.packs += MC_packsOf(r.packs);
    out[cid].active++;
  });
  return out;
}

/** Проверка версии строки при назначении: "" — можно; иначе понятная ошибка */
function MC_verError(cur, exp, reg) {
  if (!exp || exp.ver == null) return "";  // "" — строка ещё без версии (= 0)
  if ((Number(cur.ver) || 0) === (Number(exp.ver) || 0)) return "";
  if (exp.cid !== undefined && String(exp.cid || "") !== String(cur.courier_id || "")) {
    var c = MC_byId(reg, cur.courier_id);
    return c ? "Заказ " + (cur.cb || cur.posting) + " уже у " + MC_gen(c.name) + " — обновите список"
      : "Заказ " + (cur.cb || cur.posting) + " уже сняли с курьера — обновите список";
  }
  return "Заказ " + (cur.cb || cur.posting) + " уже изменили — обновите список";
}

/** Выплата → чья: столбец «ID курьера», старый префикс «[Имя] », иначе Рашад */
function MC_payCid(p, reg) {
  var raw = MC_cleanId(p && p.courier_id);
  if (raw) return raw;
  var m = /^\[([^\]]+)\]\s*/.exec(String(p && p.comment || ""));
  if (m) { var c = MC_byName(reg, m[1]); if (c) return c.id; }
  var main = MC_main(reg);
  return main ? main.id : "";
}
function MC_payClean(p, reg) {
  var o = {};
  for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) o[k] = p[k];
  o.courier_id = MC_payCid(p, reg);
  o.comment = String(p.comment || "").replace(/^\[[^\]]+\]\s*/, "");
  return o;
}

function MC_public(c, withKey) {
  var o = {id: c.id, name: c.name, color: c.color, active: c.active !== false, main: !!c.main};
  if (withKey) o.key = c.key;
  return o;
}

/* ---------- автораспределение новых заказов (чистые функции) ---------- */
var MC_AA_PROP = "AUTO_ASSIGN";        // "on" (по умолчанию) | "off"
var MC_AA_BASE = "AUTO_ASSIGN_BASE";   // заказы без курьера, которые уже были до включения, — их не трогаем
var MC_AA_LOG = "AUTO_ASSIGN_LOG";     // {posting: {c, w, t, p}} — кому и почему отдали автоматически (p — подпись причины)
var MC_MANUAL = "AUTO_ASSIGN_MANUAL";  // {posting: {c, w: "manual"|"sheet", t}} — выбор менеджера / таблицы дилеров (замок)
var MC_AA_KEEP = 90;
var MC_AA_NEAR_KM = 0.5;               // ближе этого — «одинаково близко»
var MC_ROUTE_KM = 10;                  // радиус «по пути» до точки курьера на ту же дату (важнее, чем «свободен»)
var MC_SECTOR_KM = 18;                 // радиус в одном секторе от склада Щитниково, 3Ж
var MC_SECTOR_DEG = 34;                // полуширина коридора направления от склада (градусы)
var MC_DEPOT = {lat: 55.816013, lon: 37.844068};
var MC_TRANSFER_PREFIX = "Запрос передачи: ";

/** Разбор и очистка строки «Запрос передачи: {json}» в комментарии курьера */
function MC_parseTransfer(cc) {
  var lines = String(cc || "").split("\n");
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf(MC_TRANSFER_PREFIX) === 0) {
    try {
      var o = JSON.parse(lines[i].slice(MC_TRANSFER_PREFIX.length));
      if (o && typeof o === "object" && o.reason) return o;
    } catch (e) {}
  }
  return null;
}
function MC_stripTransfer(cc) {
  return String(cc || "").split("\n").filter(function (l) { return l.indexOf(MC_TRANSFER_PREFIX) !== 0; }).join("\n").trim();
}

function MC_isDl(p) { return /^DL-\d+$/.test(String(p || "").trim()); }
function MC_isYm(p) { return /^YM-\d+$/i.test(String(p || "").trim()); }  // заказ Яндекс Маркета (не возврат YM-…-R)
/** Источник строки: Sources.gs (SRC_normSource), без него — по номеру (DL- / YM-), иначе ozon_almaly */
function MC_srcOf(source, posting, comment) {
  if (typeof SRC_normSource === "function") return SRC_normSource(source, posting, comment);
  if (MC_isDl(posting)) return "dealer";
  if (/^YM-\d+(-R)?$/i.test(String(posting || "").trim())) return "ym_remi";
  var s = String(source || "").trim();
  return s === "ozon_remi" ? s : "ozon_almaly";
}
/** eac_required из «Ozon: {...}» комментария */
function MC_eacOf(comment) {
  var lines = String(comment || "").split("\n");
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf("Ozon: ") === 0) {
    try { return !!(JSON.parse(lines[i].slice(6)) || {}).eac_required; } catch (e) { return false; }
  }
  return false;
}
/** Служебная строка «Дилер: {json}» из комментария (как DL_meta, но без Dealers.gs) */
function MC_dlMeta(comment) {
  var lines = String(comment || "").split("\n");
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf("Дилер: ") === 0) {
    try { return JSON.parse(lines[i].slice(7)) || {}; } catch (e) { return {}; }
  }
  return {};
}
/**
 * Новый заказ без курьера? "ozon" | "dealer" | "".
 * raw — значение столбца «ID курьера» в листе (у строки с явным курьером он не пустой).
 * Не трогаем: доставленные, отменённые, согласованные, FBS / ППЗ, уже назначенные (в том числе снятые менеджером дилерские).
 */
function MC_aaKind(r, raw) {
  if (!r || !String(r.posting || "").trim() || r.status !== "Новый" || MC_isFbs(r)) return "";
  if (String(raw || "").trim()) return "";
  var name = MC_fixName(r.courier);
  if (name && name !== MC_UNASSIGNED) return "";
  if (MC_isDl(r.posting)) {
    if (String(r.sent || "").trim() || MC_dlMeta(r.comment).sent) return "";  // менеджер уже отправлял или снимал — решает он
    return "dealer";
  }
  return "ozon";
}
function MC_num(v) { var n = Number(String(v == null ? "" : v).replace(",", ".").trim()); return isFinite(n) ? n : NaN; }
function MC_ll(r) {
  var lat = MC_num(r && r.lat), lon = MC_num(r && r.lon);
  if (!(lat > 40 && lat < 70 && lon > 20 && lon < 60)) return null;  // пусто, 0 или мусор
  return {lat: lat, lon: lon};
}
function MC_km(a, b) {
  var R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Город / район из адреса: первая часть, кроме «Россия», индекса и «Московская область» */
function MC_area(address) {
  var parts = String(address || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  var skip = /^(россия|russia|рф|\d{5,6}|московская\s+обл(асть|\.)?|мо)$/i;
  for (var i = 0; i < parts.length; i++) if (!skip.test(parts[i])) {
    return parts[i].toLowerCase().replace(/ё/g, "е").replace(/^(г\.?\s*|город\s+|гор\.\s*|го\s+|городской округ\s+)/, "").replace(/\s+г\.?$/, "").trim();
  }
  return "";
}

/** Азимут от склада Щитниково (в градусах -180..180) и разница углов 0..180 */
function MC_bearing_(p) {
  var c = Math.cos(MC_DEPOT.lat * Math.PI / 180);
  return Math.atan2(p.lat - MC_DEPOT.lat, (p.lon - MC_DEPOT.lon) * c) * 180 / Math.PI;
}
function MC_angleDiff_(a, b) {
  var d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
/* ---------- правила автораспределения (одни и те же в Couriers.gs и config.js → recommendCourier) ---------- */
var MC_CAP_PACKS = 60;                 // в день на курьера (с новым заказом) — больше не «по пути», если у другого есть место
var MC_CAP_STOPS = 6;                  // точек в день на курьера (с новым заказом)
var MC_TIE_KM = 2;                     // оба «по пути» и ближайшие точки отличаются меньше — решает загрузка
var MC_AREA_KM = 8;                    // нет координат, но тот же город области — считаем как 8 км
var MC_ALIASES = {"миша": "михаил", "рашик": "рашад"};  // «Миша доставит» в таблице дилеров = Михаил

/** Подпись заказа в причине: ЦБ-номер, иначе номер отправления / DL-ID */
function MC_label_(o) { return String(o && o.cb || "").trim() || String(o && o.posting || "").trim(); }
function MC_fmtKm_(km) { return km < 10 ? (Math.round(km * 10) / 10).toFixed(1).replace(".", ",") : String(Math.round(km)); }
function MC_title_(s) { return String(s || "").replace(/(^|[\s-])([а-яёa-z])/g, function (m, p, c) { return p + c.toUpperCase(); }); }

/**
 * Насколько точка o «по пути» к новому заказу r → {km, area} или null.
 *  - координаты у обоих: ≤ MC_ROUTE_KM (10 км) по прямой; или в одну сторону от склада Щитниково (азимут ≤ MC_SECTOR_DEG,
 *    обе точки дальше 2 км от склада) и между ними ≤ MC_SECTOR_KM (18 км); или тот же город МО и ≤ 18 км;
 *  - координат нет хотя бы у одного: тот же конкретный город / район области (общее «москва» не считается).
 */
function MC_wayHit_(ctx, o) {
  var p = MC_ll(o), oArea = MC_area(o && o.address);
  if (ctx.me && p) {
    var km = MC_km(ctx.me, p);
    if (km <= MC_ROUTE_KM) return {km: km};
    if (km <= MC_SECTOR_KM && ctx.ang !== null && MC_km(p, MC_DEPOT) > 2 && MC_angleDiff_(ctx.ang, MC_bearing_(p)) <= MC_SECTOR_DEG) return {km: km};
    if (km <= MC_SECTOR_KM && ctx.area && oArea === ctx.area) return {km: km, area: ctx.area};
    return null;
  }
  if (ctx.area && oArea === ctx.area) return {km: MC_AREA_KM, area: ctx.area};
  return null;
}
function MC_wayCtx_(r) {
  var me = MC_ll(r), area = MC_area(r && r.address);
  return {me: me, ang: me && MC_km(me, MC_DEPOT) > 2 ? MC_bearing_(me) : null, area: area && area !== "москва" ? area : ""};
}

/**
 * Кому отдать новый заказ r (Ozon или дилерский). rows — остальные заказы с вычисленным courier_id (сам r и другие ожидающие
 * без курьера не считаются). Считаются активные («Новый», «Согласован») заказы, Ozon и дилерские вместе, FBS — никогда.
 * opt.today — «дд.мм.гггг» (для заказов без даты: их «день» — точки без даты и на сегодня).
 *
 * 1) Явный курьер: «Рашад доставит» / «Миша доставит» в столбце E таблицы дилеров (meta.want) → ему, маршрут не важен.
 * 2) «По пути»: у курьера в этот день уже есть точка (Ozon или дилер) ≤ 10 км, в ту же сторону от склада ≤ 18 км или в том же
 *    городе МО. Перегруз (с этим заказом > MC_CAP_STOPS точек или > MC_CAP_PACKS упаковок) — пропускаем, если у другого есть место
 *    (если перегружены все — ограничение не действует). Оба по пути → ближе; ближе чем на MC_TIE_KM друг к другу → меньше точек
 *    → меньше упаковок → ближе → основной.
 * 3) Дата есть, никому не по пути → свободный в этот день (0 точек); несколько → меньше открытых заказов всего → ближе к его
 *    точкам на другие дни → основной.
 * 4) Все заняты → меньше точек в этот день → меньше упаковок → ближе к его точкам в этот день → меньше заказов всего → основной.
 *    Без даты → меньше открытых заказов → меньше упаковок → основной.
 * Ответ {cid, why, label} (label — причина по-русски для журнала и менеджера) или null — включённых курьеров нет.
 */
function MC_choose(r, rows, reg, opt) {
  opt = opt || {};
  var active = (reg || []).filter(function (c) { return c.active !== false; });
  if (!active.length) return null;
  if (MC_isDl(r.posting)) {
    var want = MC_byName(active, MC_dlMeta(r.comment).want);
    if (want) return {cid: want.id, why: "dealer", label: MC_aaWhy("dealer")};
  }
  if (active.length === 1) return {cid: active[0].id, why: "main", label: "единственный курьер"};
  var date = String(r.date || "").trim(), today = String(opt.today || "").trim(), add = MC_packsOf(r.packs);
  var open = (rows || []).filter(function (o) {
    return o && o !== r && MC_isActive(o) && !MC_isFbs(o) && String(o.posting).trim() !== String(r.posting).trim();
  });
  var sumPacks = function (list) { return list.reduce(function (s, o) { return s + MC_packsOf(o.packs); }, 0); };
  var ctx = MC_wayCtx_(r);
  var cand = active.map(function (c) {
    var mine = open.filter(function (o) { return o.courier_id === c.id; });
    var day = mine.filter(function (o) {
      var d = String(o.date || "").trim();
      return date ? d === date : (!d || (today && d === today));
    });
    var x = {c: c, mine: mine, day: day, stops: day.length, packs: sumPacks(day), total: mine.length, totalPacks: sumPacks(mine), hit: null, hitO: null};
    day.forEach(function (o) { var h = MC_wayHit_(ctx, o); if (h && (!x.hit || h.km < x.hit.km)) { x.hit = h; x.hitO = o; } });
    x.over = x.stops + 1 > MC_CAP_STOPS || x.packs + add > MC_CAP_PACKS;
    return x;
  });
  var room = cand.filter(function (x) { return !x.over; });
  var pool = room.length ? room : cand;  // перегружены все — ограничение не действует
  var skipped = room.length ? cand.filter(function (x) { return x.over && x.hit; }) : [];
  var note = skipped.length ? " (" + skipped.map(function (x) { return "у " + MC_gen(x.c.name) + " уже " + x.stops + " т. · " + x.packs + " уп"; }).join(", ") + ")" : "";
  var mainOf = function (list) { return list.filter(function (x) { return x.c.main; })[0] || list[0]; };
  var done = function (x, why, label) { return {cid: x.c.id, why: why, label: label}; };

  // 2) по пути
  var way = pool.filter(function (x) { return x.hit; });
  if (way.length) {
    var best = Math.min.apply(null, way.map(function (x) { return x.hit.km; }));
    var w = way.filter(function (x) { return x.hit.km - best <= MC_TIE_KM; });
    if (w.length > 1) w = MC_keepMin_(w, function (x) { return x.stops; });
    if (w.length > 1) w = MC_keepMin_(w, function (x) { return x.packs; });
    if (w.length > 1) w = MC_keepMin_(w, function (x) { return Math.round(x.hit.km * 10); });
    var x0 = mainOf(w);
    return done(x0, "route", "по пути с " + MC_label_(x0.hitO) + " (" + (x0.hit.area ? MC_title_(x0.hit.area) : MC_fmtKm_(x0.hit.km) + " км") + ")");
  }
  var steps;
  if (date) {
    // 3) свободен в этот день
    var idle = pool.filter(function (x) { return x.stops === 0; });
    if (idle.length) {
      if (idle.length > 1) idle = MC_keepMin_(idle, function (x) { return x.total; });
      if (idle.length > 1) idle = MC_nearer_(r, idle, function (x) { return x.mine; }).cand;
      return done(mainOf(idle), "idle", MC_aaWhy("idle") + note);
    }
    // 4) все заняты — равномерно
    steps = [["stops", function (x) { return x.stops; }], ["packs", function (x) { return x.packs; }], ["near", null],
      ["orders", function (x) { return x.total; }]];
  } else {
    steps = [["orders", function (x) { return x.total; }], ["packs", function (x) { return x.totalPacks; }]];
  }
  var c2 = pool;
  for (var i = 0; i < steps.length && c2.length > 1; i++) {
    var before = c2.length;
    c2 = steps[i][1] ? MC_keepMin_(c2, steps[i][1]) : MC_nearer_(r, c2, function (x) { return x.day; }).cand;
    if (c2.length === 1 && before > 1) {
      var why = steps[i][0] === "packs" && !date ? "packs_all" : steps[i][0];
      return done(c2[0], why, MC_aaWhy(why) + note);
    }
  }
  return done(mainOf(c2), "main", MC_aaWhy("main") + note);
}
function MC_keepMin_(cand, val) {
  var m = Math.min.apply(null, cand.map(val));
  return cand.filter(function (x) { return val(x) === m; });
}
/**
 * Ближе к адресу r: по координатам (расстояние до ближайшей точки курьера из stopsFn(x); ближе чем на MC_AA_NEAR_KM —
 * одинаково), иначе по городу / району в адресе. Сравниваем, только если у каждого кандидата есть с чем сравнивать.
 * Ответ {cand, decided} — decided: остался один.
 */
function MC_nearer_(r, cand, stopsFn) {
  if (cand.length <= 1) return {cand: cand, decided: false};
  var me = MC_ll(r);
  if (me) {
    cand.forEach(function (x) {
      x.km = Infinity;
      stopsFn(x).forEach(function (o) { var p = MC_ll(o); if (p) x.km = Math.min(x.km, MC_km(me, p)); });
    });
    if (cand.every(function (x) { return isFinite(x.km); })) {
      var best = Math.min.apply(null, cand.map(function (x) { return x.km; }));
      var near = cand.filter(function (x) { return x.km - best <= MC_AA_NEAR_KM; });
      return {cand: near, decided: near.length === 1};
    }
  }
  var area = MC_area(r.address);
  if (area) {
    var hits = cand.filter(function (x) { return stopsFn(x).some(function (o) { return MC_area(o.address) === area; }); });
    if (hits.length) return {cand: hits, decided: hits.length === 1};
  }
  return {cand: cand, decided: false};
}
/** Подпись для менеджера: почему этому курьеру (p — готовая подпись из журнала, если есть) */
function MC_aaWhy(w, p) {
  if (p) return String(p);
  return {idle: "свободен в этот день", route: "по пути", orders: "меньше заказов", stops: "меньше точек в этот день",
    packs: "меньше упаковок в этот день", packs_all: "меньше упаковок", near: "ближе к его точкам", dealer: "выбран в таблице дилеров",
    main: "основной курьер", load: "меньше заказов", geo: "ближе к его точкам", area: "тот же район"}[w] || "автоматически";  // load/geo/area — старые записи
}
function MC_bytes_(s) { return unescape(encodeURIComponent(String(s))).length; }
var MC_PROP_BYTES = 8500;              // свойство скрипта — до 9 КБ
/** Журнал: оставить строки, которые ещё есть; сначала незакрытые, потом свежие; не больше MC_AA_KEEP и влезает в свойство */
function MC_aaPrune(log, rows) {
  var by = {};
  (rows || []).forEach(function (r) { by[String(r.posting).trim()] = r; });
  var keys = Object.keys(log || {}).filter(function (k) { return by[k] && log[k] && log[k].w !== "manual"; });  // замки — в MC_MANUAL
  keys.sort(function (a, b) {
    var la = MC_isActive(by[a]) ? 0 : 1, lb = MC_isActive(by[b]) ? 0 : 1;
    return la - lb || (Number(log[b].t) || 0) - (Number(log[a].t) || 0);
  });
  keys = keys.slice(0, MC_AA_KEEP);
  var pick = function (n) { var o = {}; keys.slice(0, n).forEach(function (k) { o[k] = log[k]; }); return o; };
  var out = pick(keys.length), n = keys.length;
  while (n > 0 && MC_bytes_(JSON.stringify(out)) > MC_PROP_BYTES) out = pick(n -= 5);
  return out;
}
/**
 * Замки «выбран вручную» — отдельное свойство MC_MANUAL {posting: {c, w: "manual"|"sheet", t}}: журнал авто на 90 записей их
 * не вытесняет. Живут, пока заказ активен («Новый» / «Согласован»); доставлен, отменён или исчез — замок снимается.
 * Старые замки из журнала (w: "manual") переносятся сюда.
 */
function MC_manualPrune(man, rows, log) {
  var by = {}, src = {};
  (rows || []).forEach(function (r) { by[String(r.posting).trim()] = r; });
  Object.keys(log || {}).forEach(function (k) { if (log[k] && log[k].w === "manual" && log[k].c) src[k] = {c: log[k].c, w: "manual", t: log[k].t}; });
  Object.keys(man || {}).forEach(function (k) { if (man[k] && man[k].c) src[k] = man[k]; });
  var keys = Object.keys(src).filter(function (k) { return by[k] && MC_isActive(by[k]) && src[k].c === by[k].courier_id; });
  keys.sort(function (a, b) { return (Number(src[b].t) || 0) - (Number(src[a].t) || 0); });
  var pick = function (n) { var o = {}; keys.slice(0, n).forEach(function (k) { o[k] = src[k]; }); return o; };
  var out = pick(keys.length), n = keys.length;
  while (n > 0 && MC_bytes_(JSON.stringify(out)) > MC_PROP_BYTES) out = pick(n -= 5);
  return out;
}
/** Метка «авто» (с причиной) или «вручную» (выбор менеджера / таблицы дилеров) — только пока заказ у того же курьера */
function MC_aaTag(r, log, man) {
  var k = String(r.posting).trim(), m = man && man[k], e = log && log[k];
  if (m && m.c && m.c === r.courier_id) {
    r.manual = true; r.manual_why = m.w === "sheet" ? "выбран в таблице дилеров" : "выбран менеджером";
  } else if (e && e.c && e.c === r.courier_id) {
    if (e.w === "manual") { r.manual = true; r.manual_why = "выбран менеджером"; }  // старые записи
    else { r.auto = true; r.auto_why = MC_aaWhy(e.w, e.p); }
  }
  return r;
}
/** Запись журнала: кому, почему (код) и подпись */
function MC_aaEntry(cid, ch, t) {
  var e = {c: cid, w: ch.why, t: t};
  if (ch.label) e.p = String(ch.label).slice(0, 60);
  return e;
}

/* ================= Apps Script ================= */

function MC_props_() { return PropertiesService.getScriptProperties(); }
function MC_lock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
var MC_REG_CACHE = null;
function MC_registry_() {
  if (MC_REG_CACHE) return MC_REG_CACHE;
  var p = MC_props_(), raw = [];
  try { raw = JSON.parse(p.getProperty("COURIERS") || "[]"); } catch (e) { console.error("COURIERS: не JSON"); }
  MC_REG_CACHE = MC_normalize(raw, CONFIG.COURIER_KEY, p.getProperty("COURIER_MAIN_NAME") || "Рашад");
  return MC_REG_CACHE;
}
function MC_saveRegistry_(reg) {
  MC_props_().setProperty("COURIERS", MC_serialize(reg));
  MC_REG_CACHE = null;
}
function MC_subsProp_(c) { return c.main ? "SUBS" : "SUBS_" + c.id; }
function MC_noticeProp_(c) { return c.main ? "NOTICE" : "NOTICE_" + c.id; }

/** admin | courier; null — не наш ключ (Дилеры / route() ответят сами) */
function MC_whoami_(key) {
  if (!key) return null;
  try { if (role(key) === "admin") return {role: "admin"}; } catch (e) { /* не админ */ }
  var reg = MC_registry_();
  var c = reg.filter(function (x) { return x.key && x.key === key; })[0];
  if (c) {
    if (c.active === false) throw new Error("Доступ курьера отключён — обратитесь к владельцу");
    return {role: "courier", c: c};
  }
  var m = MC_main(reg);
  if (m && m.ownKey && key === CONFIG.COURIER_KEY) throw new Error("Ссылка устарела — попросите у владельца новую");
  return null;
}

/* ---------- лист «Доставки»: служебные столбцы ---------- */
function MC_ext_(sh, create) {
  var width = Math.max(sh.getLastColumn(), KEYS.length);
  var head = sh.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var cid = head.indexOf(MC_CID_HEAD) + 1, ver = head.indexOf(MC_VER_HEAD) + 1, src = head.indexOf(MC_SRC_HEAD) + 1;
  if ((!cid || !ver || !src) && create) {
    var right = Math.max(width, KEYS.length);
    while (right > KEYS.length && !head[right - 1]) right--;
    if (!cid) { cid = ++right; sh.getRange(1, cid).setValue(MC_CID_HEAD).setFontWeight("bold"); }
    if (!ver) { ver = ++right; sh.getRange(1, ver).setValue(MC_VER_HEAD).setFontWeight("bold"); }
    if (!src) { right = Math.max(right, cid, ver); src = ++right; sh.getRange(1, src).setValue(MC_SRC_HEAD).setFontWeight("bold"); }
    sh.getRange(1, cid, sh.getMaxRows(), 1).setNumberFormat("@");
    sh.getRange(1, ver, sh.getMaxRows(), 1).setNumberFormat("@");
    sh.getRange(1, src, sh.getMaxRows(), 1).setNumberFormat("@");
  }
  return {cid: cid, ver: ver, src: src};
}
/** Все строки с courier_id (вычисленным) и версией; _n — номер строки листа */
function MC_read_() {
  var sh = sheet(), ext = MC_ext_(sh, false), reg = MC_registry_();
  var width = Math.max(KEYS.length, ext.cid, ext.ver, ext.src || 0), last = sh.getLastRow();
  var rows = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, width).getDisplayValues().forEach(function (v, i) {
      var r = {};
      KEYS.forEach(function (k, j) { r[k] = v[j] || ""; });
      if (!r.posting) return;
      var raw = ext.cid ? String(v[ext.cid - 1] || "").trim() : "";
      r.ver = ext.ver ? String(v[ext.ver - 1] || "") : "";
      r.courier_id = MC_cidOf({courier_id: raw, courier: r.courier}, reg);
      r.source = MC_srcOf(ext.src ? String(v[ext.src - 1] || "").trim() : "", r.posting, r.comment);
      Object.defineProperty(r, "_n", {value: i + 2, enumerable: false});
      Object.defineProperty(r, "_raw", {value: raw, enumerable: false});
      rows.push(r);
    });
  }
  return {sh: sh, ext: ext, reg: reg, rows: rows};
}
function MC_find_(posting) {
  var all = MC_read_();
  var p = String(posting || "").trim();
  var row = all.rows.filter(function (r) { return String(r.posting).trim() === p; })[0] || null;
  return {all: all, row: row};
}
function MC_put_(sh, n, row) {
  var ext = MC_ext_(sh, true);
  row.pay = String((Number(row.delivery) || 0) + (Number(row.lift) || 0));
  sh.getRange(n, 1, 1, KEYS.length).setValues([KEYS.map(function (k) { return cell(k, row[k]); })]);
  if (ext.ver === ext.cid + 1) sh.getRange(n, ext.cid, 1, 2).setValues([[row.courier_id || "", String(row.ver || "")]]);
  else { sh.getRange(n, ext.cid).setValue(row.courier_id || ""); sh.getRange(n, ext.ver).setValue(String(row.ver || "")); }
  if (ext.src) sh.getRange(n, ext.src).setValue(MC_srcOf(row.source, row.posting, row.comment));
}
function MC_strip_(r) {
  var o = {};
  for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k)) o[k] = r[k];
  return o;
}

/* ---------- пуши курьеру ---------- */
function MC_pushTo_(c, notice) {
  if (!c || c.active === false) return 0;
  setNotice(notice, MC_noticeProp_(c));
  return push({}, MC_subsProp_(c));
}
function MC_noticeOf_(r, type, text) {
  var n = {type: type, posting: r.posting, cb: r.cb, packs: r.packs, address: r.address, unload: r.unload};
  if (text) n.text = text;
  return n;
}
/** Несколько заказов одному курьеру — один пуш, остальные в «more» */
function MC_pushMany_(c, rows, type, text) {
  if (!rows.length) return 0;
  var first = MC_noticeOf_(rows[0], type, text);
  if (rows.length > 1) first.more = rows.slice(1).map(function (r) { return MC_noticeOf_(r, type, text); });
  return MC_pushTo_(c, first);
}

/** Очистка служебных строк из комментария курьера для пуша владельцу */
function MC_plainCourierComment_(cc) {
  return String(cc || "").split("\n").filter(function (l) {
    var s = l.trim();
    return s && s.indexOf(MC_TRANSFER_PREFIX) !== 0 && !/^(Принял|Согласовано|В пути|На месте|Дата в Ozon|Цена возврата|Клиент предупреждён): /.test(s);
  }).join("\n").trim();
}

/**
 * Что сообщить владельцу о правке курьера (чистая функция) или null. Порядок: доставил → новый запрос на передачу →
 * согласовал → новая дата → комментарий (новый текст или курьер его стёр). Курьер отозвал свой запрос без других правок —
 * без пуша. Служебные строки («Принял», «В пути», запрос передачи…) сами по себе пуш не вызывают.
 */
function MC_ownerNotice(cur, next, name) {
  var base = {role: "owner", posting: next.posting, cb: next.cb, packs: next.packs, address: next.address};
  var tPrev = MC_parseTransfer(cur.courier_comment), tNext = MC_parseTransfer(next.courier_comment);
  if (next.status === "Доставлен" && cur.status !== "Доставлен")
    return Object.assign(base, {type: "delivered", title: "✅ " + name + " доставил " + next.cb, text: next.packs + " · курьеру " + Math.round(Number(next.pay) || 0) + " ₽"});
  if (tNext && (!tPrev || tNext.at !== tPrev.at || tNext.reason !== tPrev.reason || tNext.note !== tPrev.note))
    return Object.assign(base, {type: "transfer", title: "🔄 " + name + " просит передать " + (next.cb || next.posting),
      text: [tNext.reason, tNext.note, next.address].filter(Boolean).join(" · ")});
  if (next.status === "Согласован" && cur.status !== "Согласован")
    return Object.assign(base, {type: "agreed", title: "🤝 " + name + ": " + next.cb + " согласовано" + (next.date ? " на " + next.date : ""), text: next.address});
  if (next.date !== cur.date)
    return Object.assign(base, {type: "date", title: "🗓 " + name + ": " + next.cb + " — " + (next.date || "без даты"), text: next.address});
  if (next.courier_comment !== cur.courier_comment) {
    var txtPrev = MC_plainCourierComment_(cur.courier_comment), txtNext = MC_plainCourierComment_(next.courier_comment);
    if (txtNext !== txtPrev) return txtNext
      ? Object.assign(base, {type: "comment", title: "💬 " + name + ": " + next.cb, text: txtNext})
      : Object.assign(base, {type: "comment", title: "💬 " + name + " убрал комментарий: " + next.cb, text: "Было: " + txtPrev.slice(0, 120)});
  }
  return null;
}
/** Владельцу — что сделал курьер (с его именем), включая запрос на передачу заказа */
function MC_notifyOwner_(cur, next, name) {
  var n = MC_ownerNotice(cur, next, name);
  if (!n) return;
  setNotice(n, "OWNER_NOTICE");
  var codes = [];
  push({}, "OWNER_SUBS", codes);
  MC_props_().setProperty("OWNER_PUSH_LOG", JSON.stringify({ts: now(), title: n.title, codes: codes}));
}

/* ---------- маршрутизация ---------- */
/** Хук из route(): ответ — или undefined, чтобы route() продолжил как раньше */
function courierRoute(req) {
  var me = MC_whoami_(req.key);
  if (!me) return undefined;
  var a = req.action;

  if (me.role === "admin") {
    if (a === "list") {  // заодно — автораспределение новых заказов (если скрипт не занят) и чистка старых накладных раз в сутки
      var aa = MC_autoAssignTry_(2500);
      MC_docCleanupTry_();
      return MC_aaRows_((aa && aa.read && !aa.assigned ? aa.read : MC_read_()).rows);
    }
    if (a === "upload_doc" || a === "delete_doc" || a === "get_doc") return MC_docAction_(a, req, me);
    if (a === "auto_assign") return req.data && req.data.on !== undefined
      ? MC_lock_(function () { return MC_aaSet_(req.data.on === true || req.data.on === "on" || req.data.on === 1); }) : MC_aaState_();
    if (a === "couriers") return MC_couriers_(false);
    if (a === "couriers_admin") return MC_couriers_(true);
    if (a === "courier_save") return MC_lock_(function () { return MC_save_(req.data || {}); });
    if (a === "courier_rekey") return MC_lock_(function () { return MC_rekey_(req.id); });
    if (a === "create") return MC_lock_(function () { return MC_create_(req.data || {}, req.jwts || {}); });
    if (a === "update") return MC_lock_(function () { return MC_update_(req.posting, req.data || {}, me); });
    if (a === "assign") return MC_lock_(function () {
      return req.courier_id === "auto" ? MC_assignAuto_(req.postings || [], req.expect || {}, req.data || {}, me)
        : MC_assign_(req.postings || [], req.courier_id, req.expect || {}, req.data || {}, me);
    });
    if (a === "transfer_resolve") return MC_lock_(function () { return MC_resolveTransfer_(req.posting, req.data || {}, me); });
    if (a === "remind") return MC_remind_(req.posting, req.text);
    if (a === "payments") return MC_payments_();
    if (a === "pay") return MC_lock_(function () { return MC_pay_(req.data || {}); });
    if (a === "where_all") return MC_whereAll_();
    if (a === "push_targets") return MC_pushTargets_();
    // источники заказов — Sources.gs (ключи магазинов только в свойствах скрипта)
    if (a === "sources_meta") return MC_srcNeed_("SRC_meta_")();
    if (a === "remi_ozon_list") return MC_srcNeed_("SRC_remiList_")();
    if (a === "remi_ozon_proxy") return MC_srcNeed_("SRC_remiProxy_")(req.path, req.payload || {});
    if (a === "ym_orders") return MC_srcNeed_("SRC_ymOrders_")();
    if (a === "ym_deliver") return MC_ymDeliverAction_(req, me);
    return undefined;  // where, unpay, notice, subscribe владельца, ozon_slots, push_test — как раньше
  }

  // курьер
  var c = me.c;
  if (a === "me") return {role: "courier", id: c.id, name: c.name, color: c.color, main: !!c.main};
  if (a === "list") return MC_withDocs_(MC_read_().rows.filter(function (r) { return r.courier_id === c.id && !MC_isFbs(r); }).map(function (r) {
    var o = MC_strip_(r);
    return typeof DL_forCourier === "function" && DL_isDealerPosting(o.posting) ? DL_forCourier(o) : o;
  }));
  if (a === "get_doc") return MC_docAction_(a, req, me);
  if (a === "upload_doc" || a === "delete_doc") throw new Error("Нет доступа");
  if (a === "payments") return MC_payments_().filter(function (p) { return p.courier_id === c.id; });
  if (a === "update") return MC_lock_(function () {
    var out = MC_update_(req.posting, req.data || {}, me);
    return typeof DL_forCourier === "function" && DL_isDealerPosting(out.posting) ? DL_forCourier(out) : out;
  });
  if (a === "subscribe") return subscribe(req.endpoint, MC_subsProp_(c));
  if (a === "notice") return JSON.parse(MC_props_().getProperty(MC_noticeProp_(c)) || "null");
  if (a === "ping") return MC_lock_(function () { return MC_ping_(c, req.data || {}); });
  if (a === "ozon_slots") return c.main ? undefined : [];
  if (a === "ym_deliver") return MC_ymDeliverAction_(req, me);  // только свой YM-заказ (проверка внутри)
  if (a === "sources_meta" || a === "remi_ozon_list" || a === "remi_ozon_proxy" || a === "ym_orders") throw new Error("Нет доступа");
  if (a === "couriers") return [MC_public(c, false)];
  throw new Error("Нет доступа");
}

function MC_srcNeed_(name) {
  var fn = typeof globalThis !== "undefined" ? globalThis[name] : this[name];
  if (typeof fn !== "function") throw new Error("Не подключён файл Sources.gs");
  return fn;
}
/** Право закрыть YM-заказ в Маркете: менеджер или курьер, на котором этот заказ */
function MC_ymCan(me, row) {
  if (!me || !row || !MC_isYm(row.posting)) return false;
  if (me.role === "admin") return true;
  return me.role === "courier" && !!me.c && row.courier_id === me.c.id;
}
function MC_ymDeliverAction_(req, me) {
  var posting = String(req.posting || (req.order_id ? "YM-" + req.order_id : "")).trim();
  if (!MC_isYm(posting)) throw new Error("Это не заказ Яндекс Маркета");
  var f = MC_find_(posting);
  if (me.role !== "admin" && !MC_ymCan(me, f.row)) throw new Error("Нет доступа");
  var d = req.data || {};
  return MC_srcNeed_("SRC_ymDeliver_")(posting, d.eac_code != null ? d.eac_code : req.eac_code,
    {eac_required: !!(d.eac_required || (f.row && MC_eacOf(f.row.comment)))});
}

function MC_couriers_(withKey) {
  var all = MC_read_(), load = MC_load(all.rows, all.reg);
  return all.reg.map(function (c) { var o = MC_public(c, withKey); o.load = load[c.id]; return o; });
}

/* ---------- реестр: добавить / переименовать / отключить / перевыпустить ключ ---------- */
function MC_newKey_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "").slice(0, 40); }
function MC_save_(d) {
  var reg = MC_registry_().map(function (c) { return Object.assign({}, c); });
  var name = MC_fixName(d.name);
  var c = d.id ? MC_byId(reg, MC_cleanId(d.id)) : null;
  if (d.id && !c) throw new Error("Курьер не найден");
  if (name !== undefined && d.name !== undefined) {
    if (!name || name === MC_UNASSIGNED) throw new Error("Укажите имя курьера");
    var same = MC_byName(reg, name);
    if (same && (!c || same.id !== c.id)) throw new Error("Курьер «" + name + "» уже есть");
  }
  var renamed = null;
  if (!c) {
    if (!name) throw new Error("Укажите имя курьера");
    var n = reg.length + 1, id;
    do { id = "c" + n++; } while (MC_byId(reg, id));
    c = {id: id, name: name, key: MC_newKey_(), ownKey: true, color: MC_isColor(d.color) ? d.color : MC_COLORS[reg.length % MC_COLORS.length], active: true, main: false};
    reg.push(c);
  } else {
    if (d.name !== undefined && name !== c.name) { renamed = {from: c.name, to: name}; c.name = name; }
    if (MC_isColor(d.color)) c.color = d.color;
    if (d.active !== undefined) c.active = d.active !== false;
  }
  MC_saveRegistry_(reg);
  if (renamed) MC_renameRows_(c.id, renamed.to);
  if (typeof DL_ensureCourierValues_ === "function") try { DL_ensureCourierValues_(); } catch (e) { console.error("Дилеры: список E: " + e); }
  var active = MC_read_().rows.filter(function (r) { return r.courier_id === c.id && MC_isActive(r); }).length;
  var out = MC_public(MC_byId(MC_registry_(), c.id), true);
  out.active_orders = active;
  return out;
}
/** Новое имя курьера — в столбец «Курьер» его строк (ID уже есть) */
function MC_renameRows_(cid, name) {
  MC_migrate_({});
  var all = MC_read_(), col = KEYS.indexOf("courier") + 1;
  all.rows.forEach(function (r) {
    if (r.courier_id === cid && r.courier !== name) all.sh.getRange(r._n, col).setValue(name);
  });
}
function MC_rekey_(id) {
  var reg = MC_registry_().map(function (c) { return Object.assign({}, c); });
  var c = MC_byId(reg, MC_cleanId(id));
  if (!c) throw new Error("Курьер не найден");
  c.key = MC_newKey_(); c.ownKey = true;
  MC_saveRegistry_(reg);
  props().deleteProperty(MC_subsProp_(c));  // старый телефон больше не получает пуши
  return MC_public(MC_byId(MC_registry_(), c.id), true);
}

/** Автораспределение при создании? «Авто» в окне отправки — да; курьер не указан совсем — если автораспределение включено (on) */
function MC_createAuto_(d, on) {
  if (d.courier_id === "auto") return true;
  return !MC_cleanId(d.courier_id) && !MC_fixName(d.courier) && !!on;
}

/* ---------- создание Ozon-заказа (как createRow, но выбранному курьеру) ---------- */
function MC_create_(d, jwts) {
  if (!d.posting) throw new Error("Нет номера отправления");
  if (MC_isFbs(d)) throw new Error("FBS-склад " + MC_FBS_WH + " курьеру не отправляется");
  var srcId = MC_srcOf(d.source, d.posting, d.comment);
  if (srcId === "ozon_remi" && typeof SRC_isRemiFbs === "function" && SRC_isRemiFbs(d.warehouse_id, d.warehouse))
    throw new Error("FBS-склад «Рэми Керамик» курьеру не отправляется");
  var all = MC_read_(), reg = all.reg;
  if (all.rows.some(function (r) { return String(r.posting).trim() === String(d.posting).trim(); })) throw new Error("Заказ " + d.posting + " уже у курьера");
  // «Авто» в окне отправки — всегда автораспределение. Курьер не указан совсем (так создаёт бот Макса) — автораспределение,
  // если оно включено; выключено — основному курьеру, как раньше. Явный courier_id или имя курьера важнее.
  var explicitAuto = d.courier_id === "auto";
  var explicitPick = !explicitAuto && (!!MC_cleanId(d.courier_id) || !!MC_fixName(d.courier));
  var wantAuto = MC_createAuto_(d, MC_aaOn_());
  var auto = null;
  if (wantAuto) {
    var probe = Object.assign({}, d, {status: "Новый"});
    var others = all.rows.filter(function (r) { return !MC_aaKind(r, r._raw); });
    MC_geoPrep_([probe], others);  // заказ бота без координат: точка по адресу (в памяти, в строку не пишем)
    auto = MC_choose(probe, others, reg, {today: MC_today_()});
  }
  if (explicitAuto && !auto) throw new Error("Нет включённых курьеров");
  var c = auto ? MC_byId(reg, auto.cid) : (!explicitAuto && d.courier_id) ? MC_byId(reg, MC_cleanId(d.courier_id)) : (d.courier && MC_byName(reg, d.courier)) || MC_main(reg);
  if (!c) throw new Error("Курьер не найден");
  if (c.active === false) throw new Error("Курьер " + c.name + " отключён");
  var row = Object.assign({date: ""}, d, {
    courier: c.name, courier_id: c.id, ver: "1", source: srcId,
    status: "Новый", sent: now(), pay: (Number(d.delivery) || 0) + (Number(d.lift) || 0),
    delivered_at: "", courier_comment: "",
  });
  var sh = all.sh;
  MC_ext_(sh, true);
  var n = sh.getLastRow() + 1;
  MC_put_(sh, n, row);
  var notice = {type: "new", posting: row.posting, cb: row.cb, packs: row.packs, address: row.address, unload: row.unload};
  setNotice(notice, MC_noticeProp_(c));
  row.pushed = c.main ? push(jwts, "SUBS") : push({}, MC_subsProp_(c));
  delete row.warehouse; delete row.warehouse_id;
  var log = MC_aaLog_(), man = MC_manual_(), k = String(row.posting).trim(), rowsNow = all.rows.concat([row]);
  if (auto) { log[k] = MC_aaEntry(c.id, auto, MC_aaStamp_()); MC_aaSaveLog_(log, rowsNow); }
  else if (explicitPick) { man[k] = {c: c.id, w: "manual", t: MC_aaStamp_()}; MC_manualSave_(man, rowsNow, log); }
  MC_aaTag(row, log, man);
  return row;
}

/* ---------- изменение строки ---------- */
var MC_DEALER_FIELDS = ["date", "address", "phone", "packs", "unload", "comment", "status", "cb"];
function MC_update_(posting, d, me) {
  var f = MC_find_(posting), cur = f.row, reg = f.all.reg;
  if (!cur) throw new Error("Заказ " + posting + " не найден");
  var isDl = typeof DL_isDealerPosting === "function" && DL_isDealerPosting(cur.posting);
  var data = Object.assign({}, d);
  var allowed;
  if (me.role === "courier") {
    if (cur.courier_id !== me.c.id) throw new Error("Заказ передан другому курьеру — обновите список");
    allowed = COURIER_FIELDS;
  } else if (me.role === "dealer") {
    if (!isDl) throw new Error("Нет доступа");
    allowed = MC_DEALER_FIELDS;
  } else allowed = KEYS.filter(function (k) { return ["sent", "posting", "pay", "delivered_at", "courier"].indexOf(k) < 0; });
  // смена курьера — только через назначение (с проверкой версии)
  var wantCid = data.courier_id !== undefined ? MC_cleanId(data.courier_id)
    : data.courier !== undefined ? (MC_fixName(data.courier) === MC_UNASSIGNED || !String(data.courier).trim() ? "" : ((MC_byName(reg, data.courier) || {}).id || "?")) : undefined;
  if (wantCid === "?") throw new Error("Неизвестный курьер: " + data.courier);
  if (wantCid !== undefined && wantCid !== cur.courier_id && me.role !== "courier") {
    var rest = Object.assign({}, data); delete rest.courier; delete rest.courier_id; delete rest.ver; delete rest.expect_cid;
    var res = MC_assign_([cur.posting], wantCid, (function () { var o = {}; o[cur.posting] = {ver: data.ver, cid: data.expect_cid}; return o; })(), rest, me);
    if (res.errors.length) throw new Error(res.errors[0].error);
    return res.rows[0];
  }
  if (isDl && data.comment !== undefined && typeof DL_meta === "function") data.comment = DL_withMeta(data.comment, DL_meta(cur.comment) || {});
  var next = Object.assign({}, cur);
  allowed.forEach(function (k) { if (data[k] !== undefined) next[k] = unq(data[k]); });
  if (STATUSES.indexOf(next.status) < 0) throw new Error("Неверный статус");
  if (me.role === "courier" && cur.status === "Отменён" && next.status !== "Отменён") throw new Error("Заказ отменён");
  if (next.status === "Доставлен" && cur.status !== "Доставлен") next.delivered_at = now();
  if (next.status !== "Доставлен" && cur.status === "Доставлен") next.delivered_at = "";
  if (data.source !== undefined && me.role === "admin") next.source = MC_srcOf(data.source, cur.posting, next.comment);
  next.source = MC_srcOf(next.source, cur.posting, next.comment);
  // Яндекс Маркет: «Доставлен» по YM-… сразу закрываем и в Маркете (DELIVERED, с кодом ЕАС, если он нужен).
  // Нужен код, а его нет или он неверный — строку не трогаем: страница попросит код у покупателя и повторит запрос.
  var ym = null;
  if (next.status === "Доставлен" && cur.status !== "Доставлен" && MC_isYm(cur.posting) && !data.ym_synced) {
    if (typeof SRC_ymDeliver_ === "function") {
      ym = SRC_ymDeliver_(cur.posting, data.eac_code, {eac_required: !!data.eac_required || MC_eacOf(next.comment) || MC_eacOf(cur.comment)});
      if (!ym.ok && ym.eac_required) throw new Error("EAC_REQUIRED: " + (ym.error || "Нужен код получения ЯМ (ЕАС)"));
    } else ym = {ok: false, error: "Не подключён файл Sources.gs"};
  }
  next.ver = String((Number(cur.ver) || 0) + 1);
  next.courier_id = cur.courier_id;
  var c = MC_byId(reg, cur.courier_id);
  if (c) next.courier = c.name;
  MC_put_(f.all.sh, cur._n, next);
  if (me.role === "courier") MC_notifyOwner_(cur, next, me.c.name);
  if (isDl && typeof DL_afterChange_ === "function") next = DL_afterChange_(cur, next);
  var out = MC_strip_(next);
  if (ym) { out.ym_delivered = !!ym.ok; out.ym_eac_required = false; if (ym.already) out.ym_already = true; if (!ym.ok) out.ym_error = ym.error || "Яндекс Маркет не принял"; }
  return out;
}

/**
 * Назначение / переназначение нескольких заказов одному курьеру (cid "" — снять с курьера, только дилерские).
 * expect: {posting: {ver, cid}} — что видел менеджер; если строку уже поменяли — ошибка по этому заказу.
 * data: {date, delivery, lift, notify:false}
 */
function MC_assign_(postings, cid, expect, data, me) {
  var all = MC_read_(), reg = all.reg, sh = all.sh;
  cid = MC_cleanId(cid);
  var c = cid ? MC_byId(reg, cid) : null;
  if (cid && !c) throw new Error("Курьер не найден");
  if (c && c.active === false) throw new Error("Курьер " + c.name + " отключён");
  var byPost = {};
  all.rows.forEach(function (r) { byPost[String(r.posting).trim()] = r; });
  var out = {rows: [], errors: [], pushed: 0}, toNew = [], toOld = {};
  (Array.isArray(postings) ? postings : [postings]).forEach(function (p) {
    var key = String(p || "").trim(), cur = byPost[key];
    var fail = function (msg) { out.errors.push({posting: key, error: msg}); };
    if (!cur) return fail("Заказ " + key + " не найден");
    var isDl = typeof DL_isDealerPosting === "function" && DL_isDealerPosting(cur.posting);
    if (me.role === "dealer" && !isDl) return fail("Нет доступа");
    if (MC_isFbs(cur)) return fail("FBS-склад " + MC_FBS_WH + " курьеру не назначается");
    if (!cid && !isDl) return fail("У заказа Ozon должен быть курьер");
    if (cur.status === "Доставлен") return fail("Заказ " + (cur.cb || key) + " уже доставлен");
    var err = MC_verError(cur, expect && expect[key], reg);
    if (err) return fail(err);
    var next = Object.assign({}, cur), old = cur.courier_id;
    next.courier_id = cid;
    next.courier = c ? c.name : MC_UNASSIGNED;
    if (cur.status === "Отменён" && isDl) next.status = "Новый";
    if (data.date !== undefined) next.date = unq(data.date);
    if (me.role === "admin") {
      if (data.delivery !== undefined) next.delivery = String(Math.max(0, Math.round(Number(data.delivery) || 0)));
      if (data.lift !== undefined) next.lift = String(Math.max(0, Math.round(Number(data.lift) || 0)));
    }
    if (old !== cid) {
      next.sent = now();
      next.courier_comment = "";  // «Принял» и отметки прошлого курьера новому не нужны
    }
    if (isDl && typeof DL_meta === "function") {
      var meta = DL_meta(next.comment) || {};
      meta.sent = next.sent || now();
      next.comment = DL_withMeta(next.comment, meta);
    }
    next.ver = String((Number(cur.ver) || 0) + 1);
    MC_put_(sh, cur._n, next);
    if (isDl && typeof DL_afterChange_ === "function") next = DL_afterChange_(cur, next);
    out.rows.push(MC_strip_(next));
    if (old !== cid) {
      if (c) toNew.push(next);
      var oc = MC_byId(reg, old);
      if (oc && cur.status !== "Отменён") (toOld[oc.id] = toOld[oc.id] || []).push(next);
    }
  });
  // Выбор менеджера (или столбца E таблицы дилеров) — замок «вручную» в MC_MANUAL. «Без курьера» замок снимает.
  if (out.rows.length && (!me || !me.auto)) {
    var log = MC_aaLog_(), man = MC_manual_(), stamp = MC_aaStamp_();
    var rowsNow = all.rows.map(function (r) { var k = String(r.posting).trim(); return out.rows.filter(function (x) { return String(x.posting).trim() === k; })[0] || r; });
    out.rows.forEach(function (r) {
      var k = String(r.posting).trim();
      delete log[k];
      if (r.courier_id) man[k] = {c: r.courier_id, w: me && me.fromSheet ? "sheet" : "manual", t: stamp};
      else delete man[k];
      MC_aaTag(r, log, man);
    });
    MC_aaSaveLog_(log, rowsNow);
    MC_manualSave_(man, rowsNow, log);
  }
  if (data.notify !== false) {
    if (c) out.pushed = MC_pushMany_(c, toNew, "new");
    Object.keys(toOld).forEach(function (id) { MC_pushMany_(MC_byId(reg, id), toOld[id], "taken", "Заказ передан другому курьеру"); });
  }
  return out;
}

/**
 * Обработка запроса курьера на передачу заказа без смены курьера (отклонить запрос или изменить ставку и оставить).
 * Если менеджер одобряет передачу другому курьеру — используется обычный action "assign" (пуш «Новый заказ» второму курьеру).
 */
function MC_resolveTransfer_(posting, d, me) {
  var f = MC_find_(posting), cur = f.row, reg = f.all.reg;
  if (!cur) throw new Error("Заказ " + posting + " не найден");
  var isDl = typeof DL_isDealerPosting === "function" && DL_isDealerPosting(cur.posting);
  var deny = MC_resolveCheck(me, d, isDl);
  if (deny) throw new Error(deny);
  var next = Object.assign({}, cur);
  next.courier_comment = MC_stripTransfer(cur.courier_comment);
  var msg = "";
  if (d.decision === "rate") {
    if (d.delivery !== undefined) next.delivery = String(Math.max(0, Math.round(Number(d.delivery) || 0)));
    if (d.lift !== undefined) next.lift = String(Math.max(0, Math.round(Number(d.lift) || 0)));
    next.pay = String((Number(next.delivery) || 0) + (Number(next.lift) || 0));
    msg = "Ставка по " + (next.cb || next.posting) + " увеличена до " + next.pay + " ₽ — заказ остаётся за вами";
  } else {
    msg = String(d.reply || "").trim() || ("Запрос на передачу " + (next.cb || next.posting) + " отклонён — заказ остаётся в работе");
  }
  next.ver = String((Number(cur.ver) || 0) + 1);
  MC_put_(f.all.sh, cur._n, next);
  var row = MC_aaTag(MC_strip_(next), MC_aaLog_(), MC_manual_());  // курьер не менялся — журнал и замки не трогаем
  var c = MC_byId(reg, cur.courier_id);
  var pushed = c && d.notify !== false ? MC_pushTo_(c, MC_noticeOf_(next, "remind", msg)) : 0;
  return {row: row, pushed: pushed};
}

/**
 * Кто может решать запрос на передачу: ставку — только владелец (admin); отклонить — владелец или менеджер по дилерам
 * (только дилерский заказ). Курьер — никогда (даже если запрос дойдёт сюда в обход courierRoute). "" — можно, иначе текст ошибки.
 */
function MC_resolveCheck(me, d, isDl) {
  var role = me && me.role, dec = d && d.decision;
  if (role !== "admin" && role !== "dealer") return "Нет доступа";
  if (dec !== "rate" && dec !== "decline" && dec !== "reject") return "Неизвестное решение по запросу";
  if (role === "dealer" && (dec === "rate" || !isDl)) return "Нет доступа";
  return "";
}

function MC_remind_(posting, text) {
  var f = MC_find_(posting), r = f.row;
  if (!r) throw new Error("Заказ " + posting + " не найден");
  var c = MC_byId(f.all.reg, r.courier_id);
  if (!c) throw new Error("У заказа нет курьера");
  return {pushed: MC_pushTo_(c, MC_noticeOf_(r, "remind", String(text || "").slice(0, 200)))};
}
/** Адресаты пушей всех курьеров (владелец подписывает JWT под них) */
function MC_pushTargets_() {
  var set = {};
  MC_registry_().forEach(function (c) { subs(MC_subsProp_(c)).forEach(function (e) { set[origin(e)] = 1; }); });
  return Object.keys(set);
}

/* ---------- выплаты ---------- */
function MC_payExt_(sh, create) {
  var width = Math.max(sh.getLastColumn(), PAY_KEYS.length);
  var head = sh.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var cols = {};
  var right = width;
  while (right > PAY_KEYS.length && !head[right - 1]) right--;
  MC_PAY_EXT.forEach(function (x) {
    var j = head.indexOf(x[1]) + 1;
    if (!j && create) { j = ++right; sh.getRange(1, j).setValue(x[1]).setFontWeight("bold"); sh.getRange(1, j, sh.getMaxRows(), 1).setNumberFormat("@"); }
    cols[x[0]] = j;
  });
  return cols;
}
function MC_payments_() {
  var sh = paySheet(), ext = MC_payExt_(sh, false), reg = MC_registry_(), last = sh.getLastRow();
  if (last < 2) return [];
  var width = Math.max(PAY_KEYS.length, ext.courier_id, ext.from, ext.to);
  return sh.getRange(2, 1, last - 1, width).getDisplayValues().filter(function (r) { return String(r[1]).trim(); }).map(function (r) {
    var p = {};
    PAY_KEYS.forEach(function (k, i) { p[k] = r[i] || ""; });
    MC_PAY_EXT.forEach(function (x) { p[x[0]] = ext[x[0]] ? r[ext[x[0]] - 1] || "" : ""; });
    return MC_payClean(p, reg);
  });
}
function MC_pay_(d) {
  var reg = MC_registry_();
  var c = d.courier_id ? MC_byId(reg, MC_cleanId(d.courier_id)) : d.courier ? MC_byName(reg, d.courier) : MC_main(reg);
  if (!c) throw new Error("Курьер не найден");
  var amount = Math.round(Number(String(d.amount || "").replace(/[^\d.]/g, "")));
  if (!(amount > 0)) throw new Error("Укажите сумму выплаты");
  var dmy = /^\d\d\.\d\d\.\d{4}$/;
  if (d.date && !dmy.test(d.date)) throw new Error("Дата в формате дд.мм.гггг");
  if ((d.from && !dmy.test(d.from)) || (d.to && !dmy.test(d.to))) throw new Error("Период в формате дд.мм.гггг");
  var row = {date: d.date || Utilities.formatDate(new Date(), TZ, "dd.MM.yyyy"), amount: String(amount),
    comment: String(d.comment || "").replace(/^\[[^\]]+\]\s*/, "").slice(0, 200), id: Utilities.getUuid().slice(0, 8), created: now(),
    courier_id: c.id, from: d.from || "", to: d.to || ""};
  var sh = paySheet(), ext = MC_payExt_(sh, true);
  var width = Math.max(PAY_KEYS.length, ext.courier_id, ext.from, ext.to), vals = [];
  for (var i = 0; i < width; i++) vals.push("");
  PAY_KEYS.forEach(function (k, i) { vals[i] = row[k]; });
  MC_PAY_EXT.forEach(function (x) { vals[ext[x[0]] - 1] = row[x[0]]; });
  sh.getRange(sh.getLastRow() + 1, 1, 1, width).setNumberFormat("@").setValues([vals]);
  return row;
}

/* ---------- геопозиция ---------- */
function MC_ping_(c, data) {
  if (c.main) return actionPing(data);  // лист «Курьер_гео», как раньше
  var key = "GEO_" + c.id, rows = [];
  try { rows = JSON.parse(MC_props_().getProperty(key) || "[]"); } catch (e) {}
  rows = rows.concat([normalizeHeartbeat(data, Date.now())]).slice(-MC_GEO_KEEP);
  MC_props_().setProperty(key, JSON.stringify(rows));
  return rows[rows.length - 1];
}
function MC_whereAll_() {
  return MC_registry_().map(function (c) {
    var w;
    if (c.main) w = actionWhere();
    else {
      var rows = [];
      try { rows = JSON.parse(MC_props_().getProperty("GEO_" + c.id) || "[]"); } catch (e) {}
      w = {latest: rows.length ? rows[rows.length - 1] : null, track: rows.filter(function (p) { return p.lat != null; })};
    }
    return {id: c.id, name: c.name, color: c.color, active: c.active !== false, main: !!c.main, latest: w.latest, track: w.track};
  });
}

/* ---------- автораспределение новых заказов ---------- */
function MC_aaOn_() { return String(MC_props_().getProperty(MC_AA_PROP) || "on").toLowerCase() !== "off"; }
function MC_aaLog_() {
  try { var o = JSON.parse(MC_props_().getProperty(MC_AA_LOG) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
  catch (e) { return {}; }
}
function MC_aaSaveLog_(log, rows) {
  var legacy = Object.keys(log || {}).some(function (k) { return log[k] && log[k].w === "manual"; });
  if (legacy) MC_manualSave_(MC_manual_(), rows, log);  // старые замки из журнала → MC_MANUAL, чтобы не потерялись
  MC_props_().setProperty(MC_AA_LOG, JSON.stringify(MC_aaPrune(log, rows)));
}
function MC_manual_() {
  try { var o = JSON.parse(MC_props_().getProperty(MC_MANUAL) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
  catch (e) { return {}; }
}
function MC_manualSave_(man, rows, log) { MC_props_().setProperty(MC_MANUAL, JSON.stringify(MC_manualPrune(man, rows, log || MC_aaLog_()))); }
function MC_today_() { return Utilities.formatDate(new Date(), TZ, "dd.MM.yyyy"); }

/* ---------- координаты для «по пути» ---------- */
var MC_GEO_BUDGET = 8;                 // новых (не из кеша) адресов за один проход
var MC_GEO_LEFT = null;
/**
 * Адрес → {lat, lon} (строки) или null. Геокодер Google из Apps Script (без ключа), только Москва и область.
 * Кеш скрипта на 6 часов (и «не нашли» тоже), за проход — не больше MC_GEO_BUDGET запросов. Любая ошибка — null:
 * создание заказа и распределение никогда не ломаются, сравнение пойдёт по городу / району.
 */
function MC_geocode_(address) {
  var a = String(address || "").replace(/\s+/g, " ").trim();
  if (a.length < 6 || /ППЗ/i.test(a)) return null;
  var cache = null, key = "geo1:" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, a.toLowerCase(), Utilities.Charset.UTF_8));
  try { cache = CacheService.getScriptCache(); var hit = cache.get(key); if (hit) return hit === "-" ? null : JSON.parse(hit); } catch (e) { cache = null; }
  if (MC_GEO_LEFT === null) MC_GEO_LEFT = MC_GEO_BUDGET;
  if (MC_GEO_LEFT <= 0) return null;
  MC_GEO_LEFT--;
  var out = null;
  try {
    var res = Maps.newGeocoder().setRegion("ru").setLanguage("ru").geocode(a + (/росси/i.test(a) ? "" : ", Россия"));
    var r = res && res.results && res.results[0];
    if (r) {
      var ll = r.geometry.location;
      if (ll.lat >= 54 && ll.lat <= 57.5 && ll.lng >= 35 && ll.lng <= 40.5)
        out = {lat: String(Math.round(ll.lat * 1e6) / 1e6), lon: String(Math.round(ll.lng * 1e6) / 1e6)};
    }
  } catch (e) { console.error("Геокодер: " + (e && e.message || e)); return null; }  // сбой сети — не кешируем
  try { if (cache) cache.put(key, out ? JSON.stringify(out) : "-", 21600); } catch (e) {}
  return out;
}
/**
 * Перед выбором: у новых заказов targets и у открытых точек тех же дней (Ozon от бота, дилерские без координат) — координаты
 * в памяти. Строки листа не меняются (дилерским координаты пишет синхронизация). Ошибки глушим.
 */
function MC_geoPrep_(targets, rows) {
  try {
    var dates = {}, today = MC_today_(), list = [];
    (targets || []).forEach(function (t) {
      var d = String(t.date || "").trim();
      if (d) dates[d] = 1; else { dates[""] = 1; dates[today] = 1; }  // без даты — сравниваем с точками без даты и на сегодня
      list.push(t);
    });
    (rows || []).forEach(function (o) {
      if (MC_isActive(o) && !MC_isFbs(o) && o.courier_id && dates[String(o.date || "").trim()]) list.push(o);
    });
    list.forEach(function (o) {
      if (!o || MC_ll(o) || !String(o.address || "").trim()) return;
      var ll = MC_geocode_(o.address);
      if (ll) { o.lat = ll.lat; o.lon = ll.lon; }
    });
  } catch (e) { console.error("Автораспределение: координаты: " + (e && e.message || e)); }
}

/**
 * «Авто» в окне «Назначить» / «Отправить курьеру»: каждый заказ — по тем же правилам, что новые (MC_choose), с проверкой версии.
 * Метка «авто» с причиной; замок «вручную» снимается.
 */
function MC_assignAuto_(postings, expect, data, me) {
  var list = (Array.isArray(postings) ? postings : [postings]).map(function (p) { return String(p || "").trim(); }).filter(Boolean);
  var all = MC_read_(), reg = all.reg, set = {};
  list.forEach(function (k) { set[k] = 1; });
  var rest = all.rows.filter(function (r) { return !set[String(r.posting).trim()] && !MC_aaKind(r, r._raw); });
  var targets = all.rows.filter(function (r) { return set[String(r.posting).trim()]; }).map(function (r) { return Object.assign({}, r); });
  MC_geoPrep_(targets, rest);
  var out = {rows: [], errors: [], pushed: 0}, log = MC_aaLog_(), man = MC_manual_(), today = MC_today_();
  list.forEach(function (k) {
    var r = targets.filter(function (x) { return String(x.posting).trim() === k; })[0];
    if (!r) { out.errors.push({posting: k, error: "Заказ " + k + " не найден"}); return; }
    var ch = MC_choose(r, rest, reg, {today: today});
    if (!ch) { out.errors.push({posting: k, error: "Нет включённых курьеров"}); return; }
    var ex = {}; ex[k] = expect && expect[k];
    var res = MC_assign_([k], ch.cid, ex, data || {}, {role: me && me.role || "admin", auto: true});
    out.errors = out.errors.concat(res.errors);
    out.pushed += res.pushed || 0;
    res.rows.forEach(function (row) {
      log[k] = MC_aaEntry(ch.cid, ch, MC_aaStamp_());
      delete man[k];
      rest.push(Object.assign({}, r, row, {courier_id: ch.cid}));
      out.rows.push(row);
    });
  });
  if (out.rows.length) {
    var rowsNow = MC_read_().rows;
    MC_aaSaveLog_(log, rowsNow);
    MC_manualSave_(man, rowsNow, log);
    out.rows.forEach(function (row) { MC_aaTag(row, log, man); });
  }
  return out;
}
function MC_aaStamp_() { return Math.round(Date.now() / 60000); }

/**
 * Один проход: новые заказы без курьера → курьерам. Вызывать ПОД блокировкой скрипта (MC_lock_ / tryLock).
 * Первый проход после включения только запоминает заказы без курьера, которые уже были (AUTO_ASSIGN_BASE), — их не трогаем.
 * Назначение — тем же MC_assign_ (проверка версии), пуш — один на заказ (несколько заказов одному курьеру — одним пушем).
 * opt: {dry} — ничего не пишет и не шлёт, только план.
 */
function MC_autoAssign_(opt) {
  opt = opt || {};
  var out = {on: MC_aaOn_(), assigned: 0, errors: 0, plan: []};
  if (!out.on) return out;
  var p = MC_props_(), all = MC_read_(), reg = all.reg;
  var cands = [], rest = [];
  all.rows.forEach(function (r) { (MC_aaKind(r, r._raw) ? cands : rest).push(r); });
  var keys = cands.map(function (r) { return String(r.posting).trim(); });
  var baseRaw = p.getProperty(MC_AA_BASE);
  if (baseRaw == null) {  // только что включили: всё, что уже ждёт, — не наше
    out.baseline = keys.length;
    if (!opt.dry) p.setProperty(MC_AA_BASE, JSON.stringify(keys));
    out.read = all;
    return out;
  }
  var base = {}, log = MC_aaLog_(), man = MC_manual_();
  try { (JSON.parse(baseRaw) || []).forEach(function (k) { base[k] = 1; }); } catch (e) {}
  var still = keys.filter(function (k) { return base[k]; });
  if (!opt.dry && still.length !== Object.keys(base).length) p.setProperty(MC_AA_BASE, JSON.stringify(still));  // список только сжимается
  var todo = cands.filter(function (r) { var k = String(r.posting).trim(); return !base[k] && !log[k] && !man[k]; });
  if (!todo.length) { out.read = all; return out; }
  var toPush = {}, me = {role: "admin", auto: true}, today = MC_today_();
  MC_geoPrep_(todo, rest);
  todo.forEach(function (r) {
    var k = String(r.posting).trim(), ch = MC_choose(r, rest, reg, {today: today});
    if (!ch) return;
    out.plan.push({posting: k, cid: ch.cid, why: ch.why, label: ch.label});
    if (opt.dry) { rest.push(Object.assign({}, r, {courier_id: ch.cid})); return; }
    var exp = {}; exp[k] = {ver: r.ver || "0", cid: r.courier_id};
    var row = null;
    try {
      var res = MC_assign_([k], ch.cid, exp, {notify: false}, me);
      if (res.errors.length) { out.errors++; console.log("Автораспределение: " + k + " — " + res.errors[0].error); return; }
      row = res.rows[0];
    } catch (err) {
      console.error("Автораспределение: " + k + " — " + (err && err.message || err));
      var again = MC_find_(k).row;  // строка могла записаться до ошибки (например, таблица дилеров недоступна)
      if (!again || again._raw !== ch.cid) { out.errors++; return; }
      row = MC_strip_(again);
    }
    log[k] = MC_aaEntry(ch.cid, ch, MC_aaStamp_());
    out.assigned++;
    rest.push(Object.assign({}, r, row, {courier_id: ch.cid}, !MC_ll(row) && MC_ll(r) ? {lat: r.lat, lon: r.lon} : {}));
    (toPush[ch.cid] = toPush[ch.cid] || []).push(row);
  });
  if (opt.dry) return out;
  MC_aaSaveLog_(log, all.rows);
  Object.keys(toPush).forEach(function (cid) {
    try { out.pushed = (out.pushed || 0) + (MC_pushMany_(MC_byId(reg, cid), toPush[cid], "new") ? 1 : 0); }
    catch (e) { console.error("Автораспределение: пуш " + cid + " — " + e); }
  });
  console.log("Автораспределение: " + JSON.stringify({assigned: out.assigned, errors: out.errors, plan: out.plan}));
  return out;
}
/** Из триггеров и при загрузке списка: не ждём, если скрипт занят (пройдёт в следующий раз) */
function MC_autoAssignTry_(waitMs) {
  if (!MC_aaOn_()) return null;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || 3000)) return null;
  try { return MC_autoAssign_({}); }
  catch (e) { console.error("Автораспределение: " + (e && e.message || e)); return null; }
  finally { lock.releaseLock(); }
}
/** Менеджер: состояние и переключатель. Включение заново — заказы, которые уже ждут, не трогаем */
function MC_aaState_() { return {on: MC_aaOn_(), log: Object.keys(MC_aaLog_()).length, manual: Object.keys(MC_manual_()).length}; }
function MC_aaSet_(on) {
  var p = MC_props_(), was = MC_aaOn_();
  p.setProperty(MC_AA_PROP, on ? "on" : "off");
  if (!on || !was) p.deleteProperty(MC_AA_BASE);
  if (on && !was) MC_autoAssign_({});  // сразу запомнить, что уже ждёт
  return MC_aaState_();
}
/** Строки для менеджера с меткой «авто» */
function MC_aaRows_(rows) {
  var log = MC_aaLog_(), man = MC_manual_();
  return MC_withDocs_(rows.map(function (r) { return MC_aaTag(MC_strip_(r), log, man); }));
}

/** Сухой прогон автораспределения из редактора: кому что ушло бы сейчас. Ничего не пишет и не шлёт. */
function autoAssignTest() {
  var reg = MC_registry_(), res = MC_autoAssign_({dry: true});
  var info = {on: res.on, baseline: res.baseline, plan: res.plan.map(function (x) { return x.posting + " → " + ((MC_byId(reg, x.cid) || {}).name || x.cid) + " (" + MC_aaWhy(x.why, x.label) + ")"; })};
  console.log(JSON.stringify(info));
  return info;
}
/** Необязательно, один раз из редактора: включить и запомнить заказы, которые уже ждут курьера (их не трогаем) */
function autoAssignSetup() {
  var st = MC_lock_(function () {
    MC_props_().setProperty(MC_AA_PROP, "on");
    MC_props_().deleteProperty(MC_AA_BASE);
    return MC_autoAssign_({});
  });
  var info = {on: true, baseline: st.baseline || 0};
  console.log("Автораспределение включено: " + JSON.stringify(info));
  return info;
}

/* ---------- миграция ---------- */
/** Строки без «ID курьера» → по имени (Рашад, Михаил, «Михааил»), иначе Рашад; выплаты без ID → Рашад / по «[Имя] » */
function MC_migrate_(opt) {
  opt = opt || {};
  var all = MC_read_(), sh = all.sh, stats = {rows: 0, by: {}, payments: 0, unassigned: 0};
  var ext = opt.dry ? all.ext : MC_ext_(sh, true);
  all.rows.forEach(function (r) {
    stats.by[r.courier_id || "—"] = (stats.by[r.courier_id || "—"] || 0) + 1;
    if (!r.courier_id) stats.unassigned++;
    if (r._raw === r.courier_id && r._raw) return;
    if (!r._raw && !r.courier_id) return;
    stats.rows++;
    if (!opt.dry) sh.getRange(r._n, ext.cid).setValue(r.courier_id);
  });
  var ps = paySheet(), pext = opt.dry ? MC_payExt_(ps, false) : MC_payExt_(ps, true), reg = all.reg, last = ps.getLastRow();
  if (last >= 2) {
    var width = Math.max(PAY_KEYS.length, pext.courier_id || 0);
    ps.getRange(2, 1, last - 1, width).getDisplayValues().forEach(function (r, i) {
      if (!String(r[1]).trim()) return;
      var raw = pext.courier_id ? String(r[pext.courier_id - 1] || "").trim() : "";
      if (raw) return;
      stats.payments++;
      if (!opt.dry) ps.getRange(i + 2, pext.courier_id).setValue(MC_payCid({comment: r[2]}, reg));
    });
  }
  return stats;
}

/** Один раз из редактора: служебные столбцы, миграция строк и выплат. Пушей нет. */
function couriersSetup() {
  var stats = MC_lock_(function () { return MC_migrate_({}); });
  var reg = MC_registry_();
  if (typeof DL_ensureCourierValues_ === "function") try { DL_ensureCourierValues_(); } catch (e) { console.log("Дилеры: список E не обновлён (нет прав редактора?) — " + e); }
  var info = {couriers: reg.map(function (c) { return c.name + (c.main ? " (основной)" : "") + (c.active ? "" : " — отключён"); }), migrated: stats};
  console.log("Курьеры: " + JSON.stringify(info));
  return info;
}
/** Сухой прогон: кто в реестре и сколько строк/выплат будет привязано. Ничего не пишет. */
function couriersTest() {
  var reg = MC_registry_();
  var info = {couriers: reg.map(function (c) { return {id: c.id, name: c.name, main: c.main, active: c.active, keyOk: String(c.key || "").length >= 24}; }),
    plan: MC_migrate_({dry: true}), account: (function () { try { return Session.getEffectiveUser().getEmail(); } catch (e) { return ""; } })()};
  console.log(JSON.stringify(info));
  return info;
}

/* ---------- накладные ЦБ / УУЦБ: PDF или фото к заказу (Google Диск + служебный лист «_docs») ---------- */
/*
 * Файлы — в папке Диска «Алмалы — Накладные ЦБ» аккаунта скрипта (ID — свойство DOC_FOLDER_ID), никому не расшарены.
 * Записи — лист «_docs» таблицы «Заказы озон»: posting | fileId | name | mime | at | by (столбцы «Доставок» и таблицы дилеров не трогаем).
 * Наружу (list) — только doc: {name, mime, at}; fileId и ссылок на Диск в ответах нет: файл отдаёт get_doc по ключу.
 * Права: upload_doc / delete_doc — владелец (любой заказ) и менеджер по дилерам (только DL-…); курьер — нет.
 *        get_doc — владелец, менеджер по дилерам (только DL-…), курьер — только заказ, который сейчас у него (и не FBS).
 * Бот Макса: MC_attachOrderDoc_(posting, blobOrBase64, filename, mime, by) — одна строка после создания Ozon-заказа.
 * Раз в сутки (синхронизация дилеров / загрузка списка) — файлы доставленных и отменённых заказов старше 60 дней в корзину.
 */
var MC_DOC_SHEET = "_docs";
var MC_DOC_HEAD = ["posting", "fileId", "name", "mime", "at", "by"];
var MC_DOC_FOLDER = "Алмалы — Накладные ЦБ";
var MC_DOC_MAX = 8 * 1024 * 1024;
var MC_DOC_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
var MC_DOC_EXT = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"};
var MC_DOC_KEEP_DAYS = 60;
var MC_DOC_CLEAN_PROP = "DOC_CLEAN_AT";

/** Номер документа 1С: «1445» → «ЦБ-1445»; «уу цб 000123» → «УУЦБ-000123»; остальное (буквы, другие префиксы) — как ввели, без «ЦБ-» спереди */
function MC_cbNorm(raw) {
  var s = String(raw == null ? "" : raw).replace(/[\u00a0\s]+/g, " ").replace(/[–—]/g, "-").trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) return "ЦБ-" + s;
  var m = /^(у\s*у\s*ц\s*б|ц\s*б)\s*[-№#]?\s*(.*)$/i.exec(s);
  if (m) {
    var pre = m[1].replace(/\s+/g, "").toUpperCase(), rest = m[2].trim();
    return rest ? pre + "-" + rest.replace(/\s+/g, "") : pre;
  }
  return s.toUpperCase();
}
/** Тип файла: только PDF / JPEG / PNG / WebP; пустой тип — по расширению имени. "" — не подходит */
function MC_docMime(mime, name) {
  var m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (m === "image/jpg" || m === "image/pjpeg") m = "image/jpeg";
  if (!m || m === "application/octet-stream") {
    var ext = (/\.([a-z0-9]+)$/i.exec(String(name || "")) || [])[1];
    ext = ext ? ext.toLowerCase() : "";
    m = {pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp"}[ext] || "";
  }
  return MC_DOC_MIMES.indexOf(m) >= 0 ? m : "";
}
/** base64 без «data:...;base64,» и пробелов */
function MC_docB64(data) { return String(data || "").replace(/^data:[^,]*?;base64,/i, "").replace(/\s+/g, ""); }
/** Размер файла по base64, байт */
function MC_docB64Size(b64) {
  var s = String(b64 || ""), pad = /==$/.test(s) ? 2 : /=$/.test(s) ? 1 : 0;
  return Math.max(0, Math.floor(s.length * 3 / 4) - pad);
}
/** Имя файла без путей и служебных символов; пустое — «Накладная <номер>.pdf» */
function MC_docName(name, mime, posting) {
  var ext = MC_DOC_EXT[mime] || "";
  var s = String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) s = "Накладная " + String(posting || "").trim() + ext;
  if (s.length > 120) { var dot = s.lastIndexOf("."); s = dot > 0 && s.length - dot <= 6 ? s.slice(0, 120 - (s.length - dot)) + s.slice(dot) : s.slice(0, 120); }
  if (ext && !/\.[a-z0-9]{2,5}$/i.test(s)) s += ext;
  return s;
}
/** Проверка загрузки (чистая): {error} или {name, mime, b64, size} */
function MC_docCheckUpload(d, posting) {
  d = d || {};
  var b64 = MC_docB64(d.data);
  if (!b64) return {error: "Файл пустой — выберите PDF или фото"};
  if (!/^[A-Za-z0-9+/_-]+=*$/.test(b64)) return {error: "Файл повреждён — попробуйте ещё раз"};
  var mime = MC_docMime(d.mime, d.name);
  if (!mime) return {error: "Неподходящий формат — нужен PDF или фото (JPG, PNG, WebP)"};
  var size = MC_docB64Size(b64);
  if (!size) return {error: "Файл пустой — выберите PDF или фото"};
  if (size > MC_DOC_MAX) return {error: "Файл больше 8 МБ — сожмите его или сфотографируйте заново"};
  return {name: MC_docName(d.name, mime, posting), mime: mime, b64: b64, size: size};
}
/** Можно ли роли me действие с документом заказа row ("get" — открыть, "write" — прикрепить / заменить / удалить). "" — можно */
function MC_docCan(me, row, act) {
  if (!me || !me.role) return "Нет доступа";
  if (!row) return "Заказ не найден";
  if (me.role === "admin") return "";
  if (me.role === "dealer") return MC_isDl(row.posting) ? "" : "Нет доступа";
  if (me.role === "courier") {
    if (act !== "get") return "Нет доступа";
    if (!me.c || !me.c.id || MC_isFbs(row) || String(row.courier_id || "") !== me.c.id) return "Нет доступа";
    return "";
  }
  return "Нет доступа";
}
/** Наружу — без fileId */
function MC_docPublic(rec) { return rec ? {name: String(rec.name || ""), mime: String(rec.mime || ""), at: String(rec.at || "")} : null; }
/** «yyyy-MM-dd HH:mm» (Москва) → мс */
function MC_docMs(at) {
  var m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(String(at || ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], (+m[4] || 0) - 3, +m[5] || 0) : NaN;
}
/** Чистить ли запись: заказ доставлен / отменён (или строки уже нет) и файлу больше 60 дней */
function MC_docStale(rec, row, nowMs) {
  var ms = MC_docMs(rec && rec.at);
  if (!isFinite(ms) || nowMs - ms < MC_DOC_KEEP_DAYS * 864e5) return false;
  return !row || row.status === "Доставлен" || row.status === "Отменён";
}

function MC_docNow_() { return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm"); }
function MC_docSheet_(create) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(MC_DOC_SHEET);
  if (!sh && create) {
    sh = ss.insertSheet(MC_DOC_SHEET);
    sh.getRange(1, 1, sh.getMaxRows(), MC_DOC_HEAD.length).setNumberFormat("@");
    sh.getRange(1, 1, 1, MC_DOC_HEAD.length).setValues([MC_DOC_HEAD]).setFontWeight("bold");
    try { sh.setFrozenRows(1); sh.hideSheet(); } catch (e) { /* не страшно */ }
  }
  return sh || null;
}
function MC_docRows_() {
  var sh = MC_docSheet_(false);
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var out = [];
  sh.getRange(2, 1, last - 1, MC_DOC_HEAD.length).getDisplayValues().forEach(function (v, i) {
    var p = String(v[0] || "").trim();
    if (!p) return;
    var rec = {posting: p, fileId: String(v[1] || "").trim(), name: v[2], mime: v[3], at: v[4], by: v[5]};
    Object.defineProperty(rec, "_n", {value: i + 2, enumerable: false});
    out.push(rec);
  });
  return out;
}
/** posting → запись (последняя строка главнее) */
function MC_docsMap_() {
  var map = {};
  MC_docRows_().forEach(function (r) { map[r.posting] = r; });
  return map;
}
/** Для list: ошибка листа / прав не ломает список */
function MC_docsSafe_() { try { return MC_docsMap_(); } catch (e) { console.error("Накладные: " + (e && e.message || e)); return {}; } }
function MC_withDocs_(rows, docs) {
  docs = docs || MC_docsSafe_();
  return rows.map(function (r) {
    var rec = docs[String(r.posting || "").trim()];
    if (rec) r.doc = MC_docPublic(rec); else delete r.doc;
    return r;
  });
}
function MC_docFind_(posting) {
  var p = String(posting || "").trim(), found = null;
  MC_docRows_().forEach(function (r) { if (r.posting === p) found = r; });
  return found;
}
function MC_docUpsert_(rec) {
  var sh = MC_docSheet_(true), prev = MC_docFind_(rec.posting);
  var vals = [MC_DOC_HEAD.map(function (k) { return String(rec[k] == null ? "" : rec[k]); })];
  var n = prev ? prev._n : Math.max(sh.getLastRow(), 1) + 1;
  sh.getRange(n, 1, 1, MC_DOC_HEAD.length).setValues(vals);
}
function MC_docRemoveRows_(ns) {
  var sh = MC_docSheet_(false);
  if (!sh) return;
  ns.slice().sort(function (a, b) { return b - a; }).forEach(function (n) { sh.deleteRow(n); });
}
function MC_docFolder_() {
  var p = MC_props_(), id = p.getProperty("DOC_FOLDER_ID");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* папку удалили — создадим заново */ }
  }
  var it = DriveApp.getFoldersByName(MC_DOC_FOLDER);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(MC_DOC_FOLDER);
  p.setProperty("DOC_FOLDER_ID", folder.getId());
  return folder;
}
function MC_docTrash_(fileId) {
  if (!fileId) return;
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) { console.error("Накладные: не удалось убрать файл в корзину — " + (e && e.message || e)); }
}
/** Сохранить файл заказа (под блокировкой): новый файл → запись в _docs → старый файл заказа в корзину */
function MC_docSave_(posting, data, name, mime, by) {
  var blob = data && typeof data.getBytes === "function" ? data : Utilities.newBlob(data, mime, name);
  try { blob.setName(name); blob.setContentType(mime); } catch (e) { /* у некоторых Blob нельзя */ }
  var file = MC_docFolder_().createFile(blob);
  var prev = MC_docFind_(posting);
  var rec = {posting: String(posting).trim(), fileId: file.getId(), name: name, mime: mime, at: MC_docNow_(), by: String(by || "")};
  MC_docUpsert_(rec);
  if (prev && prev.fileId && prev.fileId !== rec.fileId) MC_docTrash_(prev.fileId);
  return rec;
}
function MC_docBy_(me) { return me && me.role === "dealer" ? "менеджер по дилерам" : me && me.role === "courier" ? "курьер" : "владелец"; }

/** upload_doc / delete_doc / get_doc */
function MC_docAction_(a, req, me) {
  var d = req.data && typeof req.data === "object" ? req.data : {};
  var posting = String(req.posting || d.posting || "").trim();
  if (!posting) throw new Error("Не указан заказ");
  var row = MC_find_(posting).row;
  var err = MC_docCan(me, row, a === "get_doc" ? "get" : "write");
  if (err) throw new Error(err);
  if (a === "get_doc") {
    var rec = MC_docFind_(posting);
    if (!rec || !rec.fileId) throw new Error("Накладная к заказу не прикреплена");
    var blob;
    try { blob = DriveApp.getFileById(rec.fileId).getBlob(); }
    catch (e) { throw new Error("Файл накладной не найден — попросите менеджера прикрепить заново"); }
    return {ok: true, name: String(rec.name || "Накладная"), mime: String(rec.mime || blob.getContentType() || ""), data: Utilities.base64Encode(blob.getBytes())};
  }
  if (a === "delete_doc") return MC_withLock_(function () {
    var rec = MC_docFind_(posting);
    if (!rec) return {ok: true};
    MC_docTrash_(rec.fileId);
    var ns = MC_docRows_().filter(function (r) { return r.posting === posting; }).map(function (r) { return r._n; });
    MC_docRemoveRows_(ns);
    return {ok: true};
  });
  // upload_doc
  var raw = typeof req.data === "string" ? req.data : d.data != null ? d.data : req.file;  // {posting, name, mime, data: base64} или data: {name, mime, data}
  var up = MC_docCheckUpload({name: req.name != null ? req.name : d.name, mime: req.mime != null ? req.mime : d.mime, data: raw}, posting);
  if (up.error) throw new Error(up.error);
  var bytes = Utilities.base64Decode(up.b64.replace(/-/g, "+").replace(/_/g, "/"));
  if (!bytes || !bytes.length) throw new Error("Файл пустой — выберите PDF или фото");
  if (bytes.length > MC_DOC_MAX) throw new Error("Файл больше 8 МБ — сожмите его или сфотографируйте заново");
  return MC_withLock_(function () {
    var saved = MC_docSave_(posting, bytes, up.name, up.mime, MC_docBy_(me));
    return {ok: true, doc: MC_docPublic(saved)};
  });
}

/**
 * Для MaxBot.gs (тот же проект): прикрепить накладную к Ozon-заказу одной строкой после createRow().
 *   MC_attachOrderDoc_(posting, file, filename, mime, by)
 *   posting  — номер отправления Ozon (как в столбце «Номер отправления»);
 *   file     — Blob Apps Script (UrlFetchApp…getBlob()), строка base64 (можно с «data:…;base64,») или массив байт;
 *   filename — имя файла (необязательно), mime — тип (необязательно: из Blob или по расширению), by — кто прикрепил (по умолчанию «бот Макса»).
 * Возвращает {name, mime, at} или null. Ошибка Диска / формата / размера только пишется в журнал — создание заказа не ломается.
 */
function MC_attachOrderDoc_(posting, file, filename, mime, by) {
  try {
    posting = String(posting || "").trim();
    if (!posting || !file) return null;
    var blob = file && typeof file.getBytes === "function" ? file : null, bytes = null;
    if (!blob) bytes = typeof file === "string" ? Utilities.base64Decode(MC_docB64(file).replace(/-/g, "+").replace(/_/g, "/")) : file;
    var nm = filename || (blob && typeof blob.getName === "function" ? blob.getName() : "") || "";
    var m = MC_docMime(mime || (blob && typeof blob.getContentType === "function" ? blob.getContentType() : ""), nm);
    if (!m) { console.log("Накладная " + posting + ": неподходящий формат — " + (mime || nm)); return null; }
    var size = blob ? blob.getBytes().length : (bytes && bytes.length) || 0;
    if (!size) { console.log("Накладная " + posting + ": пустой файл"); return null; }
    if (size > MC_DOC_MAX) { console.log("Накладная " + posting + ": больше 8 МБ"); return null; }
    var name = MC_docName(nm, m, posting);
    return MC_withLock_(function () { return MC_docPublic(MC_docSave_(posting, blob || bytes, name, m, by || "бот Макса")); });
  } catch (e) {
    console.error("Накладная " + posting + ": " + (e && e.message || e));
    return null;
  }
}

/** Раз в сутки: файлы доставленных / отменённых заказов (и строк, которых уже нет) старше 60 дней — в корзину. opt: {force, dry} */
function MC_docCleanup_(opt) {
  opt = opt || {};
  var p = MC_props_(), nowMs = Date.now(), last = Number(p.getProperty(MC_DOC_CLEAN_PROP) || 0);
  if (!opt.force && nowMs - last < 864e5) return null;
  if (!opt.dry) p.setProperty(MC_DOC_CLEAN_PROP, String(nowMs));
  var recs = MC_docRows_();
  if (!recs.length) return {removed: 0};
  var byP = {};
  MC_read_().rows.forEach(function (r) { byP[String(r.posting).trim()] = r; });
  var stale = recs.filter(function (r) { return MC_docStale(r, byP[r.posting], nowMs); });
  if (opt.dry) return {removed: 0, plan: stale.map(function (r) { return r.posting; })};
  stale.forEach(function (r) { MC_docTrash_(r.fileId); });
  MC_docRemoveRows_(stale.map(function (r) { return r._n; }));
  if (stale.length) console.log("Накладные: убрано в корзину " + stale.length);
  return {removed: stale.length};
}
function MC_docCleanupTry_() {
  try {
    if (Date.now() - Number(MC_props_().getProperty(MC_DOC_CLEAN_PROP) || 0) < 864e5) return null;  // дёшево: раз в сутки
    var lock = LockService.getScriptLock(), held = false;
    try { held = typeof lock.hasLock === "function" && lock.hasLock(); } catch (e) { held = false; }
    if (!held && !lock.tryLock(1000)) return null;
    try { return MC_docCleanup_({}); } finally { if (!held) lock.releaseLock(); }
  } catch (e) { console.error("Накладные: чистка — " + (e && e.message || e)); return null; }
}
/** Один раз из редактора: папка на Диске и лист «_docs» (заодно Apps Script попросит доступ к Google Диску) */
function docsSetup() {
  var folder = MC_docFolder_(), sh = MC_docSheet_(true);
  var info = {folder: folder.getName(), folderId: folder.getId(), sheet: sh.getName(), docs: MC_docRows_().length};
  console.log("Накладные: " + JSON.stringify(info));
  return info;
}

/* ---------- прямые вызовы из Code.gs: бот Макса создаёт Ozon-заказы через createRow(), а не через action create ---------- */
/**
 * createRow() из Code.gs пишет «Рашад», если курьер не указан, и шлёт пуш в SUBS (Рашад). Бот Макса (MaxBot.gs, тот же проект)
 * вызывает именно её. Здесь она идёт через MC_create_: без курьера и при включённом автораспределении — выбор как у «Авто»,
 * метка «авто», пуш выбранному курьеру. Явный курьер — ему. Под блокировкой скрипта (если её ещё нет).
 */
var MC_createRowOrig_ = typeof createRow === "function" ? createRow : null;
if (MC_createRowOrig_) createRow = function (d, jwts) {
  return MC_withLock_(function () { return MC_create_(d || {}, jwts || {}); });
};
/** remind() из Code.gs шлёт пуш в SUBS (Рашад). Если заказ у другого курьера — ему (MC_remind_). */
var MC_remindOrig_ = typeof remind === "function" ? remind : null;
if (MC_remindOrig_) remind = function (posting, text, jwts) {
  var c = null;
  try {
    var f = MC_find_(posting);
    if (f.row && !MC_isFbs(f.row)) c = MC_byId(f.all.reg, f.row.courier_id);
  } catch (e) { c = null; }
  if (c && !c.main) return MC_remind_(posting, text);
  return MC_remindOrig_(posting, text, jwts);
};
function MC_withLock_(fn) {
  var lock = LockService.getScriptLock();
  var held = false;
  try { held = typeof lock.hasLock === "function" && lock.hasLock(); } catch (e) { held = false; }
  if (!held) lock.waitLock(20000);
  try { return fn(); } finally { if (!held) lock.releaseLock(); }
}

if (typeof module !== "undefined") module.exports = {MC_fixName: MC_fixName, MC_normalize: MC_normalize, MC_serialize: MC_serialize,
  MC_cidOf: MC_cidOf, MC_isFbs: MC_isFbs, MC_load: MC_load, MC_verError: MC_verError, MC_payCid: MC_payCid, MC_payClean: MC_payClean,
  MC_gen: MC_gen, MC_packsOf: MC_packsOf, MC_public: MC_public, MC_MAIN_ID: MC_MAIN_ID,
  MC_aaKind: MC_aaKind, MC_choose: MC_choose, MC_wayHit_: MC_wayHit_, MC_wayCtx_: MC_wayCtx_, MC_createAuto_: MC_createAuto_, MC_area: MC_area, MC_km: MC_km,
  MC_aaPrune: MC_aaPrune, MC_aaTag: MC_aaTag, MC_aaWhy: MC_aaWhy, MC_aaEntry: MC_aaEntry, MC_AA_KEEP: MC_AA_KEEP, MC_manualPrune: MC_manualPrune,
  MC_byName: MC_byName, MC_CAP_PACKS: MC_CAP_PACKS, MC_CAP_STOPS: MC_CAP_STOPS, MC_resolveCheck: MC_resolveCheck, MC_ownerNotice: MC_ownerNotice,
  MC_bytes_: MC_bytes_,
  MC_cbNorm: MC_cbNorm, MC_docMime: MC_docMime, MC_docB64: MC_docB64, MC_docB64Size: MC_docB64Size, MC_docName: MC_docName,
  MC_docCheckUpload: MC_docCheckUpload, MC_docCan: MC_docCan, MC_docPublic: MC_docPublic, MC_docStale: MC_docStale, MC_docMs: MC_docMs,
  MC_DOC_MAX: MC_DOC_MAX,
  MC_parseTransfer: MC_parseTransfer, MC_stripTransfer: MC_stripTransfer,
  MC_isYm: MC_isYm, MC_srcOf: MC_srcOf, MC_eacOf: MC_eacOf, MC_ymCan: MC_ymCan, MC_SRC_HEAD: MC_SRC_HEAD};
