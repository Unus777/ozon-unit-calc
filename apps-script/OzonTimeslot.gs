/**
 * OzonTimeslot.gs — «Согласовал доставку» → новая дата доставки в Ozon (rFBS, склад «Алмалы - Самовывоз и Доставка»).
 *
 * Отдельный файл того же проекта Apps Script, что и Code.gs (таблица «Заказы озон»). Ключи Ozon хранятся
 * только в свойствах скрипта и в браузер курьера не попадают. Все имена здесь начинаются с OT_ / ot.
 *
 * Два действия веб-приложения (ключ курьера или владельца, подключаются одной вставкой в route() — см. README в
 * конце файла):
 *   ozon_slots {posting}                 — читает Ozon: какие даты доступны и сколько переносов осталось
 *                                          (POST /v1/posting/fbs/timeslot/change-restrictions, ничего не меняет)
 *   ozon_date  {posting, date, slot}     — ставит новую дату (POST /v1/posting/fbs/timeslot/set).
 *                                          date = YYYY-MM-DD (по Москве), slot = «12:00–14:00» или пусто (весь день)
 *
 * Защита (проверяется на сервере, страница курьера может ошибаться):
 *   • номер должен быть в листе «Доставки»; возвраты «…-R», строки «ППЗ», доставленные и отменённые не берутся;
 *   • отправление в Ozon должно быть со склада rFBS 1020005023272100 — FBS и любой другой склад не трогаем;
 *   • перед переносом заново читаются разрешённые даты и остаток переносов: нет переносов или дата вне
 *     окна — ошибка, в Ozon ничего не уходит;
 *   • если у отправления в Ozon уже эта дата и этот интервал — перенос не делается (лимит «2 переноса» не тратится).
 * Ошибки возвращаются понятным русским текстом: страница показывает их курьеру, согласование при этом сохраняется.
 *
 * Свойства скрипта:
 *   OZON_CLIENT_ID       — Client-Id (тот же, что у OzonWatch)
 *   OZON_WRITE_API_KEY   — Api-Key с правом менять rFBS-заказы. Если не задан, берётся OZON_API_KEY, но ключ
 *                          «только чтение» для переноса не подойдёт (Ozon ответит 403 — курьер увидит сообщение).
 */

var OT_RFBS_WH = "1020005023272100";
var OT_TZ = "Europe/Moscow";
var OT_BASE = "https://api-seller.ozon.ru";

function OT_cfg_() {
  var p = PropertiesService.getScriptProperties();
  var id = String(p.getProperty("OZON_CLIENT_ID") || "").trim();
  var key = String(p.getProperty("OZON_WRITE_API_KEY") || p.getProperty("OZON_API_KEY") || "").trim();
  if (!id || !key) throw new Error("В скрипте таблицы не заданы ключи Ozon — дату в Ozon поменять нельзя. Скажите владельцу.");
  return {id: id, key: key};
}

// Один запрос к Ozon. Возвращает {code, data}; сетевую ошибку превращает в понятное сообщение.
function OT_call_(path, body) {
  var cfg = OT_cfg_(), res;
  try {
    res = UrlFetchApp.fetch(OT_BASE + path, {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: {"Client-Id": cfg.id, "Api-Key": cfg.key}, payload: JSON.stringify(body)
    });
  } catch (err) {
    throw new Error("Нет связи с Ozon, попробуйте ещё раз через минуту.");
  }
  var data = {};
  try { data = JSON.parse(res.getContentText() || "{}"); } catch (e) {}
  return {code: res.getResponseCode(), data: data};
}

// Понятный русский текст вместо кода Ozon
function OT_errText_(res) {
  var code = res.code, msg = String((res.data && (res.data.message || res.data.error)) || "").trim();
  if (code === 401 || code === 403) return "У ключа Ozon нет прав менять дату доставки. Скажите владельцу.";
  if (code === 429) return "Ozon просит подождать, попробуйте через минуту.";
  if (code >= 500) return "Ozon сейчас не отвечает, попробуйте позже.";
  if (/HAS_INCORRECT_STATUS/i.test(msg)) return "В Ozon у этого заказа уже нельзя менять дату (заказ доставлен, отменён или в другом статусе).";
  if (/LIMIT|MAX|EXCEED|TOO_MANY/i.test(msg)) return "В Ozon исчерпан лимит: дату доставки можно менять не больше двух раз.";
  if (code === 404) return "Ozon не нашёл это отправление.";
  return "Ozon не принял дату" + (msg ? ": " + msg : " (ошибка " + code + ")") + ".";
}

function OT_mskDay_(iso) { return Utilities.formatDate(new Date(iso), OT_TZ, "yyyy-MM-dd"); }
function OT_mskHm_(iso) { return Utilities.formatDate(new Date(iso), OT_TZ, "HH:mm"); }
function OT_isoMsk_(day, hm) { return new Date(day + "T" + hm + "+03:00").toISOString(); }  // Москва = UTC+3 круглый год

// Строку листа берём из таблицы и сразу отсекаем всё, что курьеру переносить нельзя
function OT_row_(posting) {
  posting = String(posting || "").trim();
  if (!/^[0-9]+-[0-9]+-[0-9]+$/.test(posting)) throw new Error("Некорректный номер отправления.");
  var rows = listRows(), row = null, i;
  for (i = 0; i < rows.length; i++) if (String(rows[i].posting).trim() === posting) { row = rows[i]; break; }
  if (!row) throw new Error("Заказ " + posting + " не найден в таблице доставок.");
  if (/ППЗ/i.test(String(row.address || "")) || /ППЗ/i.test(String(row.unload || ""))) throw new Error("Это заказ склада FBS — дату в Ozon не меняем.");
  if (row.status === "Доставлен" || row.status === "Отменён") throw new Error("Заказ уже " + row.status.toLowerCase() + " — дату не меняем.");
  return posting;
}

// Отправление в Ozon: склад и текущее окно доставки. Другой склад — отказ.
function OT_posting_(posting) {
  var r = OT_call_("/v3/posting/fbs/get", {posting_number: posting, "with": {analytics_data: true}});
  if (r.code < 200 || r.code >= 300) throw new Error(OT_errText_(r));
  var p = (r.data && r.data.result) || {};
  var wh = p.delivery_method && p.delivery_method.warehouse_id;
  if (String(wh) !== OT_RFBS_WH) throw new Error("Этот заказ не со склада rFBS «Алмалы - Самовывоз и Доставка» — дату в Ozon не меняем.");
  var a = p.analytics_data || {};
  return {status: p.status, begin: a.delivery_date_begin || "", end: a.delivery_date_end || ""};
}

function OT_restrictions_(posting) {
  var r = OT_call_("/v1/posting/fbs/timeslot/change-restrictions", {posting_number: posting});
  if (r.code < 200 || r.code >= 300) throw new Error(OT_errText_(r));
  var d = r.data || {}, iv = d.delivery_interval || {};
  return {
    from: iv.begin ? OT_mskDay_(iv.begin) : "", to: iv.end ? OT_mskDay_(iv.end) : "",
    beginIso: iv.begin || "", endIso: iv.end || "",
    remaining: Number(d.remaining_changes_count) || 0
  };
}

function otSlots(posting) {
  posting = OT_row_(posting);
  var cur = OT_posting_(posting), rs = OT_restrictions_(posting);
  return {
    from: rs.from, to: rs.to, remaining: rs.remaining,
    current: cur.begin ? OT_mskDay_(cur.begin) : "",
    currentSlot: cur.begin && cur.end ? OT_mskHm_(cur.begin) + "–" + OT_mskHm_(cur.end) : ""
  };
}

// Чистая часть: из даты и интервала делает окно from/to для Ozon (ISO, UTC). Тестируется отдельно.
function OT_window_(day, slot, rs) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(day || ""))) throw new Error("Некорректная дата.");
  var m = /(\d\d?):(\d\d)\s*[–—-]\s*(\d\d?):(\d\d)/.exec(String(slot || ""));
  var h = function (x) { return (x.length < 2 ? "0" : "") + x; };
  var from = OT_isoMsk_(day, m ? h(m[1]) + ":" + m[2] : "00:00");
  var to = OT_isoMsk_(day, m ? h(m[3]) + ":" + m[4] : "23:59");
  if (m && to <= from) throw new Error("Интервал указан неверно: конец раньше начала.");
  // Окно Ozon: если разрешённый период начинается/заканчивается в этот же день, окно подрезаем по нему
  if (rs.beginIso && OT_mskDay_(rs.beginIso) === day && new Date(rs.beginIso) > new Date(from)) from = new Date(rs.beginIso).toISOString();
  if (rs.endIso && OT_mskDay_(rs.endIso) === day && new Date(rs.endIso) < new Date(to)) to = new Date(rs.endIso).toISOString();
  if (to <= from) throw new Error("На эту дату в Ozon уже нет свободного времени — выберите другую.");
  return {from: from, to: to};
}

function otSetDate(posting, day, slot) {
  posting = OT_row_(posting);
  var cur = OT_posting_(posting), rs = OT_restrictions_(posting);
  if (rs.remaining < 1) throw new Error("В Ozon исчерпан лимит: дату доставки можно менять не больше двух раз. Дата в Ozon не изменилась — скажите владельцу.");
  if (rs.from && rs.to && (day < rs.from || day > rs.to)) {
    throw new Error("Ozon разрешает перенос только на даты с " + rs.from.split("-").reverse().join(".") + " по " + rs.to.split("-").reverse().join(".") + ".");
  }
  var w = OT_window_(day, slot, rs);
  if (cur.begin && cur.end && new Date(cur.begin).toISOString() === w.from && new Date(cur.end).toISOString() === w.to) {
    return {unchanged: true, remaining: rs.remaining, day: day};  // уже стоит — перенос не тратим
  }
  var r = OT_call_("/v1/posting/fbs/timeslot/set", {posting_number: posting, new_timeslot: {from: w.from, to: w.to}});
  if (r.code < 200 || r.code >= 300) throw new Error(OT_errText_(r));
  if (r.data && r.data.result === false) throw new Error("Ozon не принял новую дату. Дата в Ozon не изменилась.");
  return {changed: true, remaining: Math.max(0, rs.remaining - 1), day: day, from: w.from, to: w.to};
}

/* ПОДКЛЮЧЕНИЕ (один раз, 2 минуты):
 * 1. Apps Script таблицы «Заказы озон» → «+» у «Файлы» → Скрипт → назвать OzonTimeslot → вставить весь этот файл.
 * 2. В Code.gs, в функции route(), сразу после строки с `req.action === "where"` добавить две строки:
 *      if (req.action === "ozon_slots") return otSlots(req.posting);
 *      if (req.action === "ozon_date") return otSetDate(req.posting, req.date, req.slot);
 * 3. Настройки проекта → Свойства скрипта: проверить OZON_CLIENT_ID; добавить OZON_WRITE_API_KEY — ключ Ozon
 *    с правом на отправления rFBS (ключ «только чтение» не подойдёт).
 * 4. Развернуть → Управление развёртываниями → карандаш → Версия «Новая версия» → Развернуть (адрес не меняется).
 *    При первом запуске Google попросит разрешение на «внешние запросы» (UrlFetchApp) — OzonWatch его уже получил.
 */
