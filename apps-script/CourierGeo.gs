/**
 * CourierGeo.gs — пульс курьера (ping) и точка для менеджера (where).
 *
 * Отдельный файл того же проекта Apps Script, что и Code.gs (таблица «Заказы озон»).
 * В живом Code.gs этих действий может не быть: where/ping вернут «Неизвестное действие».
 * Все внутренние имена здесь с префиксом CG_, чтобы не пересечься с уже существующими
 * функциями Code.gs. Публичные имена — actionPing и actionWhere: их вызывает route().
 *
 * Лист «Курьер_гео» создаётся сам, если его ещё нет (заголовок ts, lat, lng, acc, battery).
 * Пишем только время, координаты, точность и заряд. Заказы и деньги не трогаем.
 *
 * Подключение (живой скрипт, не вставлять блок геолокации из локальной копии Code.gs —
 * иначе actionPing/actionWhere окажутся объявлены дважды):
 *   1. «+» у «Файлы» → Скрипт → назвать CourierGeo → вставить весь этот файл.
 *   2. В route(), сразу ПОСЛЕ строки с ozon_date, ДО «const lock = LockService...»:
 *        if (req.action === "where" && who === "admin") return actionWhere();
 *      ping оставляем ВНУТРИ уже существующего lock, сразу ПОСЛЕ строки с unpay.
 *      Сам actionPing замок не берёт — иначе повторный ScriptLock в том же запуске
 *      может зависнуть. Если ping вынести из lock-блока, в actionPing нужно будет
 *      добавить свой LockService.getScriptLock().
 *        if (req.action === "ping" && who === "courier") return actionPing(req.data || {});
 *   3. Развернуть → Управление развёртываниями → карандаш → «Новая версия» → Развернуть
 *      (адрес не меняется). Первый запуск может запросить доступ к таблице — чтобы
 *      создать лист «Курьер_гео».
 */

var CG_SHEET = "Курьер_гео";
var CG_KEEP = 50;

function CG_normalize_(src, ts) {
  src = src || {};
  var point = {ts: Number(src.ts) || ts || Date.now()};
  var lat = Number(src.lat), lng = Number(src.lng);
  if (src.lat != null && src.lat !== "" && src.lng != null && src.lng !== "" && isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    point.lat = Math.round(lat * 1e6) / 1e6;
    point.lng = Math.round(lng * 1e6) / 1e6;
    var acc = Number(src.acc);
    if (src.acc != null && isFinite(acc) && acc >= 0) point.acc = Math.round(acc);
  }
  var battery = Number(src.battery);
  if (src.battery != null && src.battery !== "" && isFinite(battery)) point.battery = Math.max(0, Math.min(1, battery));
  return point;
}

function CG_sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet ? SpreadsheetApp.getActiveSpreadsheet() : SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(CG_SHEET);
    sh.appendRow(["ts", "lat", "lng", "acc", "battery"]);
    if (sh.setFrozenRows) sh.setFrozenRows(1);
  }
  return sh;
}

function CG_read_() {
  var sh = CG_sheet_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().map(function (r) {
    var p = {ts: Number(r[0])};
    if (r[1] !== "" && r[2] !== "") { p.lat = Number(r[1]); p.lng = Number(r[2]); }
    if (r[3] !== "") p.acc = Number(r[3]);
    if (r[4] !== "") p.battery = Number(r[4]);
    return p;
  }).filter(function (p) { return p.ts; });
}

function CG_write_(rows) {
  var sh = CG_sheet_();
  if (!sh) return;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 5).clearContent();
  if (!rows.length) return;
  sh.getRange(2, 1, rows.length, 5).setValues(rows.map(function (p) {
    return [p.ts, p.lat != null ? p.lat : "", p.lng != null ? p.lng : "", p.acc != null ? p.acc : "", p.battery != null ? p.battery : ""];
  }));
}

// Ключ курьера проверяет route() (who === "courier"). data = {ts, lat?, lng?, acc?, battery?}.
function actionPing(data) {
  var rows = CG_read_().concat([CG_normalize_(data, Date.now())]).slice(-CG_KEEP);
  CG_write_(rows);
  return rows[rows.length - 1];
}

// Ключ менеджера проверяет route() (who === "admin"). Отдаёт последнюю точку и трек (точки с координатами, не больше CG_KEEP).
function actionWhere() {
  var rows = CG_read_();
  return {latest: rows.length ? rows[rows.length - 1] : null, track: rows.filter(function (p) { return p.lat != null; }).slice(-CG_KEEP)};
}
