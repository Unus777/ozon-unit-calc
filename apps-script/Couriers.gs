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
 * Лист «Доставки»: справа от «Долгота» два служебных столбца — «ID курьера» и «Версия» (создаются сами).
 * Строки без «ID курьера» считаются заказами Рашада (кроме дилерских «Не назначен»).
 *
 * В route() Код.gs (после строки Дилеров):
 *   const mcOut = typeof courierRoute === "function" ? courierRoute(req) : undefined;  // несколько курьеров — Couriers.gs
 *   if (mcOut !== undefined) return mcOut;
 *
 * Разовые функции в редакторе: couriersSetup() — столбцы и миграция (строки и выплаты без ID → Рашад),
 * couriersTest() — сухой прогон (ничего не пишет).
 *
 * Автораспределение новых заказов (свойство AUTO_ASSIGN, по умолчанию "on"; переключатель — «Курьеры» → «Команда»):
 * новый заказ без курьера (Ozon «Новый» с пустым «ID курьера», дилерский «Не назначен») уходит: на дату доставки — тому, кто
 * в этот день свободен (ближайшему, если свободных несколько), иначе тому, кому «по пути» (его точки на эту дату ближе);
 * при равенстве — меньше точек → меньше упаковок → просьба дилера → основному. Без даты — меньше открытых заказов → ближе.
 * Запуск: триггер дилеров (5 мин), загрузка списка менеджером, «Авто» в окне отправки Ozon, создание Ozon-заказа без курьера
 * (action create и createRow() из Code.gs — так создаёт бот Макса). Заказы, которые уже ждали курьера до включения, не
 * трогаются. autoAssignTest() — сухой прогон, autoAssignSetup() — необязательное включение.
 */

var MC_MAIN_ID = "rashad";
var MC_COLORS = ["#3B63F0", "#8B5CF6", "#F97316", "#DB2777", "#0EA5E9", "#65A30D", "#CA8A04", "#0D9488"];
var MC_FBS_WH = "1020005035230080";
var MC_CID_HEAD = "ID курьера";
var MC_VER_HEAD = "Версия";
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
  return n ? (reg || []).filter(function (c) { return c.name.toLowerCase() === n; })[0] || null : null;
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
var MC_AA_LOG = "AUTO_ASSIGN_LOG";     // {posting: {c, w, t}} — кому и почему отдали автоматически (или "manual")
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
/**
 * Есть ли среди кандидатов те, кому заказ r реально «по пути» по точкам stopsFn(x):
 *  - по координатам: до ближайшей точки ≤ MC_ROUTE_KM (10 км) ИЛИ тот же сектор от склада (≤ 34°) при дистанции ≤ 18 км;
 *  - без координат: тот же конкретный город/район области (кроме общего «москва»).
 * Если такие есть — оставляем только их (и среди них самых близких с допуском MC_AA_NEAR_KM).
 */
function MC_onRoute_(r, cand, stopsFn) {
  if (cand.length <= 1) return {cand: cand, hit: false};
  var me = MC_ll(r), meAng = me && MC_km(me, MC_DEPOT) > 2 ? MC_bearing_(me) : null;
  var area = MC_area(r.address), specArea = area && area !== "москва" ? area : "";
  var matched = [];
  cand.forEach(function (x) {
    var bestKm = Infinity, areaHit = false, sectorHit = false;
    stopsFn(x).forEach(function (o) {
      var p = me ? MC_ll(o) : null;
      if (me && p) {
        var km = MC_km(me, p);
        if (km < bestKm) bestKm = km;
        if (meAng !== null && km <= MC_SECTOR_KM && MC_km(p, MC_DEPOT) > 2 && MC_angleDiff_(meAng, MC_bearing_(p)) <= MC_SECTOR_DEG) sectorHit = true;
      } else if (specArea && MC_area(o.address) === specArea) {
        areaHit = true;
      }
    });
    x._rKm = bestKm;
    if (bestKm <= MC_ROUTE_KM || sectorHit || areaHit) matched.push(x);
  });
  if (!matched.length) return {cand: cand, hit: false};
  if (matched.length > 1 && matched.every(function (x) { return isFinite(x._rKm); })) {
    var best = Math.min.apply(null, matched.map(function (x) { return x._rKm; }));
    matched = matched.filter(function (x) { return x._rKm - best <= MC_AA_NEAR_KM; });
  }
  return {cand: matched, hit: true};
}

/**
 * Кому отдать новый заказ r (Ozon или дилерский). rows — остальные заказы (с вычисленным courier_id), сам r и другие
 * ожидающие — не входят. Считаются активные («Новый», «Согласован») заказы курьера, Ozon и дилерские вместе, без FBS.
 * Приоритеты:
 *   1) явная просьба дилера / менеджера в таблице дилеров (meta.want, «X доставит» в столбце E) → сразу этому курьеру;
 *   2) есть дата доставки:
 *      а) кому-то реально «по пути» на эту дату (точка в радиусе ≤ 10 км, тот же сектор ≤ 18 км или тот же город МО) → ему,
 *         даже если другой курьер в этот день пока свободен (чтобы две машины не ехали в один район);
 *      б) иначе, если заказ в новом направлении и есть свободный курьер на эту дату (0 точек) → свободному
 *         (если свободных несколько — тому, чьи точки на другие дни ближе);
 *      в) иначе (все заняты в других направлениях) → тому, чьи точки на эту дату ближе;
 *      г) при равенстве → меньше точек на дату → меньше упаковок → основной курьер.
 *   3) нет даты: «по пути» к открытым точкам → меньше открытых заказов → ближе → меньше упаковок → основной.
 * Ответ {cid, why: dealer|route|idle|orders|packs|main} или null — включённых курьеров нет.
 */
function MC_choose(r, rows, reg) {
  var active = (reg || []).filter(function (c) { return c.active !== false; });
  if (!active.length) return null;
  if (MC_isDl(r.posting)) {
    var want = MC_byName(active, MC_dlMeta(r.comment).want);
    if (want) return {cid: want.id, why: "dealer"};
  }
  var date = String(r.date || "").trim();
  var open = (rows || []).filter(function (o) {
    return o !== r && MC_isActive(o) && !MC_isFbs(o) && String(o.posting) !== String(r.posting);
  });
  var cand = active.map(function (c) {
    var mine = open.filter(function (o) { return o.courier_id === c.id; });
    var day = date ? mine.filter(function (o) { return String(o.date || "").trim() === date; }) : mine;
    return {c: c, mine: mine, day: day, stops: day.length, packs: day.reduce(function (s, o) { return s + MC_packsOf(o.packs); }, 0)};
  });
  var why = "";
  if (date) {
    var rt = MC_onRoute_(r, cand, function (x) { return x.day; });
    if (rt.hit) {
      cand = rt.cand;
      why = cand.length === 1 ? "route" : "";
    } else {
      var idle = cand.filter(function (x) { return x.stops === 0; });
      if (idle.length) {
        cand = idle; why = "idle";
        cand = MC_nearer_(r, cand, function (x) { return x.mine; }).cand;
      } else {
        cand = MC_nearer_(r, cand, function (x) { return x.day; }).cand;
        why = cand.length === 1 ? "route" : "";
      }
    }
  } else {
    var rt0 = MC_onRoute_(r, cand, function (x) { return x.mine; });
    if (rt0.hit) {
      cand = rt0.cand;
      why = cand.length === 1 ? "route" : "";
    } else {
      cand = MC_keepMin_(cand, function (x) { return x.mine.length; });
      why = cand.length === 1 ? "orders" : "";
      if (cand.length > 1) {
        var near = MC_nearer_(r, cand, function (x) { return x.mine; });
        cand = near.cand;
        if (near.decided) why = "route";
      }
    }
  }
  if (cand.length > 1) {
    var n0 = cand.length;
    cand = MC_keepMin_(cand, function (x) { return x.stops; });
    if (cand.length === 1 && n0 > 1 && !why) why = "orders";
  }
  if (cand.length > 1) {
    var p0 = cand.length;
    cand = MC_keepMin_(cand, function (x) { return x.packs; });
    if (cand.length === 1 && p0 > 1 && !why) why = "packs";
  }
  var main = cand.filter(function (x) { return x.c.main; })[0] || cand[0];
  return {cid: main.c.id, why: why || "main"};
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
/** Подпись для менеджера: почему этому курьеру */
function MC_aaWhy(w) {
  return {idle: "свободен в этот день", route: "по пути", orders: "меньше заказов", packs: "меньше упаковок",
    dealer: "дилер попросил", main: "основной курьер",
    load: "меньше заказов", geo: "ближе к его точкам", area: "тот же район"}[w] || "автоматически";  // load/geo/area — старые записи журнала
}
/** Журнал: оставить строки, которые ещё есть; сначала незакрытые, потом свежие; не больше MC_AA_KEEP */
function MC_aaPrune(log, rows) {
  var by = {};
  (rows || []).forEach(function (r) { by[String(r.posting).trim()] = r; });
  var keys = Object.keys(log || {}).filter(function (k) { return by[k]; });
  keys.sort(function (a, b) {
    var la = MC_isActive(by[a]) ? 0 : 1, lb = MC_isActive(by[b]) ? 0 : 1;
    return la - lb || (Number(log[b].t) || 0) - (Number(log[a].t) || 0);
  });
  var out = {};
  keys.slice(0, MC_AA_KEEP).forEach(function (k) { out[k] = log[k]; });
  return out;
}
/** Метка «авто» или «manual» (ручной выбор менеджера — защита от автопереназначения) */
function MC_aaTag(r, log) {
  var e = log && log[String(r.posting).trim()];
  if (e && e.c === r.courier_id) {
    if (e.w === "manual") r.manual = true;
    else { r.auto = true; r.auto_why = MC_aaWhy(e.w); }
  }
  return r;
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
  var cid = head.indexOf(MC_CID_HEAD) + 1, ver = head.indexOf(MC_VER_HEAD) + 1;
  if ((!cid || !ver) && create) {
    var right = Math.max(width, KEYS.length);
    while (right > KEYS.length && !head[right - 1]) right--;
    if (!cid) { cid = ++right; sh.getRange(1, cid).setValue(MC_CID_HEAD).setFontWeight("bold"); }
    if (!ver) { ver = ++right; sh.getRange(1, ver).setValue(MC_VER_HEAD).setFontWeight("bold"); }
    sh.getRange(1, cid, sh.getMaxRows(), 1).setNumberFormat("@");
    sh.getRange(1, ver, sh.getMaxRows(), 1).setNumberFormat("@");
  }
  return {cid: cid, ver: ver};
}
/** Все строки с courier_id (вычисленным) и версией; _n — номер строки листа */
function MC_read_() {
  var sh = sheet(), ext = MC_ext_(sh, false), reg = MC_registry_();
  var width = Math.max(KEYS.length, ext.cid, ext.ver), last = sh.getLastRow();
  var rows = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, width).getDisplayValues().forEach(function (v, i) {
      var r = {};
      KEYS.forEach(function (k, j) { r[k] = v[j] || ""; });
      if (!r.posting) return;
      var raw = ext.cid ? String(v[ext.cid - 1] || "").trim() : "";
      r.ver = ext.ver ? String(v[ext.ver - 1] || "") : "";
      r.courier_id = MC_cidOf({courier_id: raw, courier: r.courier}, reg);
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

/** Владельцу — что сделал курьер (с его именем), включая запрос на передачу заказа */
function MC_notifyOwner_(cur, next, name) {
  var base = {role: "owner", posting: next.posting, cb: next.cb, packs: next.packs, address: next.address}, n = null;
  var tPrev = MC_parseTransfer(cur.courier_comment), tNext = MC_parseTransfer(next.courier_comment);
  if (next.status === "Доставлен" && cur.status !== "Доставлен")
    n = Object.assign(base, {type: "delivered", title: "✅ " + name + " доставил " + next.cb, text: next.packs + " · курьеру " + Math.round(Number(next.pay) || 0) + " ₽"});
  else if (tNext && (!tPrev || tNext.at !== tPrev.at || tNext.reason !== tPrev.reason || tNext.note !== tPrev.note))
    n = Object.assign(base, {type: "transfer", title: "🔄 " + name + " просит передать " + (next.cb || next.posting),
      text: [tNext.reason, tNext.note, next.address].filter(Boolean).join(" · ")});
  else if (tPrev && !tNext)
    n = null;  // курьер сам отменил свой запрос — без лишнего пуша
  else if (next.status === "Согласован" && cur.status !== "Согласован")
    n = Object.assign(base, {type: "agreed", title: "🤝 " + name + ": " + next.cb + " согласовано" + (next.date ? " на " + next.date : ""), text: next.address});
  else if (next.date !== cur.date)
    n = Object.assign(base, {type: "date", title: "🗓 " + name + ": " + next.cb + " — " + (next.date || "без даты"), text: next.address});
  else if (next.courier_comment !== cur.courier_comment) {
    var txtPrev = MC_plainCourierComment_(cur.courier_comment), txtNext = MC_plainCourierComment_(next.courier_comment);
    if (txtNext && txtNext !== txtPrev)
      n = Object.assign(base, {type: "comment", title: "💬 " + name + ": " + next.cb, text: txtNext});
  }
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
    if (a === "list") {  // заодно — автораспределение новых заказов (если скрипт не занят)
      var aa = MC_autoAssignTry_(2500);
      return MC_aaRows_((aa && aa.read && !aa.assigned ? aa.read : MC_read_()).rows);
    }
    if (a === "auto_assign") return req.data && req.data.on !== undefined
      ? MC_lock_(function () { return MC_aaSet_(req.data.on === true || req.data.on === "on" || req.data.on === 1); }) : MC_aaState_();
    if (a === "couriers") return MC_couriers_(false);
    if (a === "couriers_admin") return MC_couriers_(true);
    if (a === "courier_save") return MC_lock_(function () { return MC_save_(req.data || {}); });
    if (a === "courier_rekey") return MC_lock_(function () { return MC_rekey_(req.id); });
    if (a === "create") return MC_lock_(function () { return MC_create_(req.data || {}, req.jwts || {}); });
    if (a === "update") return MC_lock_(function () { return MC_update_(req.posting, req.data || {}, me); });
    if (a === "assign") return MC_lock_(function () { return MC_assign_(req.postings || [], req.courier_id, req.expect || {}, req.data || {}, me); });
    if (a === "transfer_resolve") return MC_lock_(function () { return MC_resolveTransfer_(req.posting, req.data || {}, me); });
    if (a === "remind") return MC_remind_(req.posting, req.text);
    if (a === "payments") return MC_payments_();
    if (a === "pay") return MC_lock_(function () { return MC_pay_(req.data || {}); });
    if (a === "where_all") return MC_whereAll_();
    if (a === "push_targets") return MC_pushTargets_();
    return undefined;  // where, unpay, notice, subscribe владельца, ozon_slots, push_test — как раньше
  }

  // курьер
  var c = me.c;
  if (a === "me") return {role: "courier", id: c.id, name: c.name, color: c.color, main: !!c.main};
  if (a === "list") return MC_read_().rows.filter(function (r) { return r.courier_id === c.id && !MC_isFbs(r); }).map(function (r) {
    var o = MC_strip_(r);
    return typeof DL_forCourier === "function" && DL_isDealerPosting(o.posting) ? DL_forCourier(o) : o;
  });
  if (a === "payments") return MC_payments_().filter(function (p) { return p.courier_id === c.id; });
  if (a === "update") return MC_lock_(function () {
    var out = MC_update_(req.posting, req.data || {}, me);
    return typeof DL_forCourier === "function" && DL_isDealerPosting(out.posting) ? DL_forCourier(out) : out;
  });
  if (a === "subscribe") return subscribe(req.endpoint, MC_subsProp_(c));
  if (a === "notice") return JSON.parse(MC_props_().getProperty(MC_noticeProp_(c)) || "null");
  if (a === "ping") return MC_lock_(function () { return MC_ping_(c, req.data || {}); });
  if (a === "ozon_slots") return c.main ? undefined : [];
  if (a === "couriers") return [MC_public(c, false)];
  throw new Error("Нет доступа");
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
  var all = MC_read_(), reg = all.reg;
  if (all.rows.some(function (r) { return String(r.posting).trim() === String(d.posting).trim(); })) throw new Error("Заказ " + d.posting + " уже у курьера");
  // «Авто» в окне отправки — всегда автораспределение. Курьер не указан совсем (так создаёт бот Макса) — автораспределение,
  // если оно включено; выключено — основному курьеру, как раньше. Явный courier_id или имя курьера важнее.
  var explicitAuto = d.courier_id === "auto";
  var wantAuto = MC_createAuto_(d, MC_aaOn_());
  var auto = wantAuto ? MC_choose(Object.assign({}, d, {status: "Новый"}), all.rows.filter(function (r) { return !MC_aaKind(r, r._raw); }), reg) : null;
  if (explicitAuto && !auto) throw new Error("Нет включённых курьеров");
  var c = auto ? MC_byId(reg, auto.cid) : (!explicitAuto && d.courier_id) ? MC_byId(reg, MC_cleanId(d.courier_id)) : (d.courier && MC_byName(reg, d.courier)) || MC_main(reg);
  if (!c) throw new Error("Курьер не найден");
  if (c.active === false) throw new Error("Курьер " + c.name + " отключён");
  var row = Object.assign({date: ""}, d, {
    courier: c.name, courier_id: c.id, ver: "1",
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
  var log = MC_aaLog_();
  log[String(row.posting).trim()] = {c: c.id, w: auto ? auto.why : "manual", t: MC_aaStamp_()};
  MC_aaSaveLog_(log, all.rows.concat([row]));
  MC_aaTag(row, log);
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
  next.ver = String((Number(cur.ver) || 0) + 1);
  next.courier_id = cur.courier_id;
  var c = MC_byId(reg, cur.courier_id);
  if (c) next.courier = c.name;
  MC_put_(f.all.sh, cur._n, next);
  if (me.role === "courier") MC_notifyOwner_(cur, next, me.c.name);
  if (isDl && typeof DL_afterChange_ === "function") next = DL_afterChange_(cur, next);
  return MC_strip_(next);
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
  // Ручное назначение менеджера фиксируем замком "manual" — автораспределение и синк заказ больше не перекинут
  if (out.rows.length && (!me || !me.auto)) {
    var log = MC_aaLog_();
    out.rows.forEach(function (r) {
      log[String(r.posting).trim()] = {c: r.courier_id || "", w: "manual", t: MC_aaStamp_()};
      MC_aaTag(r, log);
    });
    MC_aaSaveLog_(log, all.rows);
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
  if (me.role === "dealer" && (!isDl || d.decision === "rate")) throw new Error("Нет доступа");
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
  var log = MC_aaLog_();
  log[String(cur.posting).trim()] = {c: cur.courier_id || "", w: "manual", t: MC_aaStamp_()};
  MC_aaSaveLog_(log, f.all.rows);
  var row = MC_aaTag(MC_strip_(next), log);
  var c = MC_byId(reg, cur.courier_id);
  var pushed = c && d.notify !== false ? MC_pushTo_(c, MC_noticeOf_(next, "remind", msg)) : 0;
  return {row: row, pushed: pushed};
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
function MC_aaSaveLog_(log, rows) { MC_props_().setProperty(MC_AA_LOG, JSON.stringify(MC_aaPrune(log, rows))); }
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
  var base = {}, log = MC_aaLog_();
  try { (JSON.parse(baseRaw) || []).forEach(function (k) { base[k] = 1; }); } catch (e) {}
  var still = keys.filter(function (k) { return base[k]; });
  if (!opt.dry && still.length !== Object.keys(base).length) p.setProperty(MC_AA_BASE, JSON.stringify(still));  // список только сжимается
  var todo = cands.filter(function (r) { var k = String(r.posting).trim(); return !base[k] && !log[k]; });
  if (!todo.length) { out.read = all; return out; }
  var toPush = {}, me = {role: "admin", auto: true};
  todo.forEach(function (r) {
    var k = String(r.posting).trim(), ch = MC_choose(r, rest, reg);
    if (!ch) return;
    out.plan.push({posting: k, cid: ch.cid, why: ch.why});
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
    log[k] = {c: ch.cid, w: ch.why, t: MC_aaStamp_()};
    out.assigned++;
    rest.push(Object.assign({}, r, row, {courier_id: ch.cid}));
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
function MC_aaState_() { return {on: MC_aaOn_(), log: Object.keys(MC_aaLog_()).length}; }
function MC_aaSet_(on) {
  var p = MC_props_(), was = MC_aaOn_();
  p.setProperty(MC_AA_PROP, on ? "on" : "off");
  if (!on || !was) p.deleteProperty(MC_AA_BASE);
  if (on && !was) MC_autoAssign_({});  // сразу запомнить, что уже ждёт
  return MC_aaState_();
}
/** Строки для менеджера с меткой «авто» */
function MC_aaRows_(rows) {
  var log = MC_aaLog_();
  return rows.map(function (r) { return MC_aaTag(MC_strip_(r), log); });
}

/** Сухой прогон автораспределения из редактора: кому что ушло бы сейчас. Ничего не пишет и не шлёт. */
function autoAssignTest() {
  var reg = MC_registry_(), res = MC_autoAssign_({dry: true});
  var info = {on: res.on, baseline: res.baseline, plan: res.plan.map(function (x) { return x.posting + " → " + ((MC_byId(reg, x.cid) || {}).name || x.cid) + " (" + MC_aaWhy(x.why) + ")"; })};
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
  MC_aaKind: MC_aaKind, MC_choose: MC_choose, MC_onRoute_: MC_onRoute_, MC_createAuto_: MC_createAuto_, MC_area: MC_area, MC_km: MC_km,
  MC_aaPrune: MC_aaPrune, MC_aaTag: MC_aaTag, MC_aaWhy: MC_aaWhy, MC_AA_KEEP: MC_AA_KEEP,
  MC_parseTransfer: MC_parseTransfer, MC_stripTransfer: MC_stripTransfer};
