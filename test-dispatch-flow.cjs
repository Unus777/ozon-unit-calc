// Сквозная проверка Couriers.gs + Dealers.gs на поддельном Apps Script (листы и свойства — в памяти, пушей нет, Ozon не трогаем):
// замки «вручную», «Без курьера», правка даты, права transfer_resolve, FBS, столбец E ↔ программа без «перетягивания»,
// дозапись заказов app_only в таблицу дилеров без дублей и без коллизий ID. Данные вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const ADMIN = "A".repeat(30), RASHAD = "R".repeat(30), MISHA = "M".repeat(30), DEALER = "D".repeat(30);
const KEYS = ["sent", "cb", "posting", "status", "courier", "date", "address", "phone", "ext", "packs", "unload", "delivery", "lift", "pay",
  "comment", "courier_comment", "delivered_at", "lat", "lon"];

function fakeSheet(head) {
  const data = [head.slice()];
  const rng = (r, c, nr = 1, nc = 1) => ({
    getValues: () => { const o = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((data[r - 1 + i] || [])[c - 1 + j]) ?? ""); o.push(row); } return o; },
    getDisplayValues() { return this.getValues().map(x => x.map(v => String(v))); },
    getDisplayValue() { return String(this.getValues()[0][0]); },
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { while (data.length < r + i) data.push([]); data[r - 1 + i][c - 1 + j] = x; })); return this; },
    setValue(x) { return this.setValues([[x]]); },
    setNumberFormat() { return this; }, setFontWeight() { return this; },
    getDataValidation: () => null, setDataValidation() { return this; },
  });
  return {
    data,
    getLastRow: () => { let n = data.length; while (n > 1 && !(data[n - 1] || []).some(x => String(x ?? "") !== "")) n--; return n; },
    getLastColumn: () => Math.max(...data.map(r => r.length)),
    getMaxRows: () => 1000,
    getRange: (r, c, nr, nc) => rng(r, c, nr, nc),
    getSheetId: () => 7,
    copyTo() { return {setName() {}}; },
  };
}

function env() {
  const props = {};
  const deliv = fakeSheet(KEYS.map(k => k));
  const dealerTab = fakeSheet(["Дата", "Заказ", "Адрес", "Сумма за доставку", "Статус", "Номер клиента", "Комментарий", "Количество упаковок", "ID строки", "Дата доставки"]);
  const pushes = [];
  const ctx = {
    console: {log() {}, error() {}}, Math, JSON, Number, String, Array, Object, RegExp, Date, Error, isFinite, isNaN, unescape, encodeURIComponent, decodeURIComponent,
    KEYS, STATUSES: ["Новый", "Согласован", "Доставлен", "Отменён"], COURIER_FIELDS: ["date", "status", "courier_comment"], TZ: "Europe/Moscow",
    PAY_KEYS: ["date", "amount", "comment", "id", "created"],
    CONFIG: {COURIER_KEY: RASHAD},
    role: k => { if (k === ADMIN) return "admin"; throw new Error("no"); },
    sheet: () => deliv, paySheet: () => fakeSheet(["date", "amount", "comment", "id", "created"]),
    cell: (k, v) => v == null ? "" : v, unq: v => v, now: () => "11.12.2026 10:00",
    setNotice() {}, push: (j, prop) => { pushes.push(prop); return 1; }, subscribe() {}, subs: () => [], origin: x => x, props: () => ctx.PropertiesService.getScriptProperties(),
    PropertiesService: {getScriptProperties: () => ({getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; }})},
    LockService: {getScriptLock: () => ({waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => false})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    Maps: {newGeocoder: () => ({setRegion() { return this; }, setLanguage() { return this; }, geocode: () => ({results: []})})},
    Session: {getEffectiveUser: () => ({getEmail: () => "bot@test"})},
    SpreadsheetApp: {openById: () => ({getSheetByName: n => n === "Данные" ? dealerTab : null, getSheets: () => []}),
      DataValidationCriteria: {VALUE_IN_LIST: "L"}, newDataValidation: () => ({requireValueInList() { return this; }, setAllowInvalid() { return this; }, build() { return {}; }})},
    ScriptApp: {getProjectTriggers: () => [], newTrigger: () => ({timeBased() { return this; }, everyMinutes() { return this; }, create() {}})},
    Utilities: {formatDate: (d, tz, f) => f === "yyyy-MM-dd" ? "2026-12-11" : "11.12.2026", getUuid: () => "u-" + Math.random().toString(36).slice(2),
      computeDigest: () => [1, 2, 3], base64EncodeWebSafe: () => "x", DigestAlgorithm: {MD5: 1}, Charset: {UTF_8: 1}},
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync("apps-script/Couriers.gs", "utf8").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  vm.runInContext(fs.readFileSync("apps-script/Dealers.gs", "utf8").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  props.COURIERS = JSON.stringify([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: MISHA}]);
  props.DEALER_KEY = DEALER;
  props.DEALER_SHEET_ID = "TEST";
  props.AUTO_ASSIGN_BASE = "[]";
  const api = req => { const d = vm.runInContext("dealerRoute", ctx)(req); return d !== undefined ? d : vm.runInContext("courierRoute", ctx)(req); };
  const addRow = o => {
    const row = Object.assign({sent: "", status: "Новый", courier: "", date: "12.12.2026", address: "Химки, ул. А, 1", packs: "2 уп", comment: "", courier_comment: "", lat: "", lon: ""}, o);
    const ext = vm.runInContext("MC_ext_", ctx)(deliv, true);
    const n = deliv.getLastRow() + 1;
    deliv.getRange(n, 1, 1, KEYS.length).setValues([KEYS.map(k => row[k] ?? "")]);
    deliv.getRange(n, ext.cid, 1, 2).setValues([[o.courier_id || "", "1"]]);
  };
  const rowOf = p => vm.runInContext("MC_find_", ctx)(p).row;
  const man = () => JSON.parse(props.AUTO_ASSIGN_MANUAL || "{}");
  const log = () => JSON.parse(props.AUTO_ASSIGN_LOG || "{}");
  return {ctx, props, deliv, dealerTab, api, addRow, rowOf, man, log, pushes};
}
let n = 0; const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const dlMeta = o => 'Дилер: ' + JSON.stringify(Object.assign({id: "DL-0001", h: "x", e: ""}, o));

t("ручное назначение ставит замок; «Без курьера» снимает; правка даты замок не ставит", () => {
  const E = env();
  E.props.DL_LAST_SYNC = JSON.stringify({ro: true});
  E.addRow({posting: "DL-0001", cb: "ЦБ-1", courier: "Не назначен", comment: dlMeta({sent: "x"})});
  E.addRow({posting: "DL-0002", cb: "ЦБ-2", courier: "Рашад", courier_id: "rashad", sent: "x", comment: dlMeta({id: "DL-0002", sent: "x"})});
  const a = E.api({key: ADMIN, action: "assign", postings: ["DL-0001"], courier_id: "c2", expect: {}, data: {}});
  assert.strictEqual(a.errors.length, 0); assert.strictEqual(a.rows[0].manual, true);
  assert.deepStrictEqual(Object.keys(E.man()), ["DL-0001"]);
  E.api({key: ADMIN, action: "update", posting: "DL-0002", data: {date: "13.12.2026", address: "Химки, ул. Б, 2"}});
  assert.ok(!E.man()["DL-0002"], "дата/адрес — не выбор курьера");
  assert.strictEqual(E.rowOf("DL-0002").date, "13.12.2026");
  const u = E.api({key: ADMIN, action: "assign", postings: ["DL-0001"], courier_id: "", expect: {}, data: {}});
  assert.strictEqual(u.rows[0].courier, "Не назначен"); assert.ok(!u.rows[0].manual);
  assert.ok(!E.man()["DL-0001"], "«Без курьера» снимает замок"); assert.ok(!E.log()["DL-0001"]);
});
t("замки переживают 100 авто-записей журнала", () => {
  const E = env();
  E.props.DL_LAST_SYNC = JSON.stringify({ro: true});
  E.addRow({posting: "1111-0001-1", cb: "ЦБ-10", courier: "Рашад", courier_id: "rashad", sent: "x"});
  E.api({key: ADMIN, action: "assign", postings: ["1111-0001-1"], courier_id: "c2", expect: {}, data: {}});
  for (let i = 0; i < 100; i++) E.addRow({posting: "2222-" + i + "-1", cb: "ЦБ-" + (100 + i), courier: "", date: "12.12.2026", address: "Подольск, ул. " + i});
  const res = vm.runInContext("MC_autoAssign_", E.ctx)({});
  assert.strictEqual(res.assigned, 100);
  assert.ok(Object.keys(E.log()).length <= 90);
  assert.strictEqual(E.man()["1111-0001-1"].c, "c2");
  const list = E.api({key: ADMIN, action: "list"});
  assert.strictEqual(list.find(r => r.posting === "1111-0001-1").manual, true);
  const auto = list.find(r => r.auto);
  assert.ok(auto && auto.auto_why, "авто-метка с причиной");
});
t("transfer_resolve: курьер не может менять ставку (ни своим ключом, ни напрямую); admin может; дилер — только отклонить дилерский", () => {
  const E = env();
  E.props.DL_LAST_SYNC = JSON.stringify({ro: true});
  E.addRow({posting: "3333-1-1", cb: "ЦБ-30", courier: "Михаил", courier_id: "c2", sent: "x", delivery: "2000", courier_comment: 'Запрос передачи: {"at":"1","reason":"Не устраивает ставка"}'});
  E.addRow({posting: "DL-0005", cb: "ЦБ-31", courier: "Михаил", courier_id: "c2", sent: "x", comment: dlMeta({id: "DL-0005", sent: "x"}), courier_comment: 'Запрос передачи: {"at":"1","reason":"далеко"}'});
  assert.throws(() => E.api({key: MISHA, action: "transfer_resolve", posting: "3333-1-1", data: {decision: "rate", delivery: "9999"}}), /Нет доступа/);
  assert.throws(() => vm.runInContext("MC_resolveTransfer_", E.ctx)("3333-1-1", {decision: "rate", delivery: "9999"}, {role: "courier", c: {id: "c2"}}), /Нет доступа/);
  assert.throws(() => E.api({key: MISHA, action: "update", posting: "3333-1-1", data: {delivery: "9999", pay: "9999"}}) && (() => { throw new Error("x"); })(), /x/);
  assert.strictEqual(E.rowOf("3333-1-1").delivery, "2000", "курьер не меняет ставку через update");
  assert.throws(() => E.api({key: DEALER, action: "transfer_resolve", posting: "DL-0005", data: {decision: "rate", delivery: "9999"}}), /Нет доступа/);
  assert.throws(() => E.api({key: DEALER, action: "transfer_resolve", posting: "3333-1-1", data: {decision: "decline"}}), /Нет доступа/);
  const d = E.api({key: DEALER, action: "transfer_resolve", posting: "DL-0005", data: {decision: "decline", notify: false}});
  assert.ok(!/Запрос передачи/.test(d.row.courier_comment || ""));
  const r = E.api({key: ADMIN, action: "transfer_resolve", posting: "3333-1-1", data: {decision: "rate", delivery: "3000", notify: false}});
  assert.strictEqual(r.row.delivery, "3000"); assert.strictEqual(E.rowOf("3333-1-1").courier_id, "c2");
});
t("FBS 1020005035230080: создание курьеру запрещено, автораспределение не трогает", () => {
  const E = env();
  assert.throws(() => E.api({key: ADMIN, action: "create", data: {posting: "4444-1-1", warehouse_id: "1020005035230080", address: "Химки"}}), /FBS/);
  E.addRow({posting: "4444-2-1", cb: "ЦБ-40", courier: "", comment: "Склад 1020005035230080"});
  const res = vm.runInContext("MC_autoAssign_", E.ctx)({});
  assert.strictEqual(res.assigned, 0);
  assert.strictEqual(E.rowOf("4444-2-1").courier_id, "rashad", "строка как была (по умолчанию Рашад в чтении, в лист не писали)");
  assert.strictEqual(E.deliv.data[1][KEYS.length], "", "ID курьера не записан");
});
t("create бота без курьера → авто с причиной; явный курьер → замок; авто выкл → основной без замка", () => {
  const E = env();
  E.addRow({posting: "5555-0-1", cb: "ЦБ-50", courier: "Рашад", courier_id: "rashad", sent: "x", date: "12.12.2026", address: "Химки, ул. А, 1", lat: "55.89", lon: "37.44"});
  const a = E.api({key: ADMIN, action: "create", data: {posting: "5555-1-1", cb: "ЦБ-51", date: "12.12.2026", address: "Химки, ул. Б, 2", lat: "55.90", lon: "37.43", packs: "2 уп"}});
  assert.strictEqual(a.courier_id, "rashad"); assert.strictEqual(a.auto, true); assert.ok(/^по пути с ЦБ-50/.test(a.auto_why), a.auto_why);
  const b = E.api({key: ADMIN, action: "create", data: {posting: "5555-2-1", cb: "ЦБ-52", courier_id: "c2", address: "Химки"}});
  assert.strictEqual(b.manual, true);
  E.props.AUTO_ASSIGN = "off";
  const c = E.api({key: ADMIN, action: "create", data: {posting: "5555-3-1", cb: "ЦБ-53", address: "Химки"}});
  assert.strictEqual(c.courier_id, "rashad"); assert.ok(!c.manual && !c.auto);
});
t("«Авто» в окне «Назначить»: по маршруту, с причиной, замок снимается", () => {
  const E = env();
  E.props.DL_LAST_SYNC = JSON.stringify({ro: true});
  E.addRow({posting: "6666-0-1", cb: "ЦБ-60", courier: "Михаил", courier_id: "c2", sent: "x", lat: "55.89", lon: "37.44"});
  E.addRow({posting: "DL-0006", cb: "ЦБ-61", courier: "Рашад", courier_id: "rashad", sent: "x", comment: dlMeta({id: "DL-0006", sent: "x"}), lat: "55.90", lon: "37.43"});
  E.api({key: ADMIN, action: "assign", postings: ["DL-0006"], courier_id: "rashad", expect: {}, data: {}});
  assert.ok(E.man()["DL-0006"]);
  const out = E.api({key: ADMIN, action: "assign", postings: ["DL-0006"], courier_id: "auto", expect: {}, data: {notify: false}});
  assert.strictEqual(out.rows[0].courier_id, "c2"); assert.ok(/по пути с ЦБ-60/.test(out.rows[0].auto_why));
  assert.ok(!E.man()["DL-0006"]);
});

// ---------- таблица дилеров ↔ программа ----------
const row = (E, vals) => { const n = E.dealerTab.getLastRow() + 1; E.dealerTab.getRange(n, 1, 1, vals.length).setValues([vals]); return n; };
t("столбец E главный: «Миша доставит» → Михаилу (замок «таблица»); смена в программе пишет E и синк не перекидывает обратно", () => {
  const E = env();
  row(E, ["10.12.2026", "ЦБ-1445", "Химки, ул. А, 1", "2500", "Рашад доставит", "+79160000001", "Доставка 12.12", "30", "DL-0001", "2026-12-12"]);
  row(E, ["10.12.2026", "ЦБ-1446", "Химки, ул. Б, 2", "2500", "", "+79160000002", "Доставка 12.12", "4", "DL-0002", "2026-12-12"]);
  vm.runInContext("DL_syncAndAssign_", E.ctx)();
  assert.strictEqual(E.rowOf("DL-0001").courier_id, "rashad", "E «Рашад доставит» у нового заказа → Рашаду");
  assert.strictEqual(E.log()["DL-0001"].w, "dealer");
  E.dealerTab.data[1][4] = "Миша доставит";
  vm.runInContext("DL_syncAndAssign_", E.ctx)();
  assert.strictEqual(E.rowOf("DL-0001").courier_id, "c2", "E поменяли в таблице → программа переназначила");
  assert.strictEqual(E.man()["DL-0001"].w, "sheet");
  E.api({key: ADMIN, action: "assign", postings: ["DL-0001"], courier_id: "rashad", expect: {}, data: {notify: false}});
  assert.strictEqual(E.dealerTab.data[1][4], "Рашад доставит", "программа → E таблицы");
  vm.runInContext("DL_syncAndAssign_", E.ctx)();
  vm.runInContext("DL_syncAndAssign_", E.ctx)();
  assert.strictEqual(E.rowOf("DL-0001").courier_id, "rashad", "синк не перекинул обратно");
  assert.ok(E.rowOf("DL-0002").courier_id, "DL-0002 без E — распределён автоматически");
  assert.strictEqual(E.dealerTab.data[2][4], E.rowOf("DL-0002").courier + " доставит", "выбранный автоматически курьер записан в E");
});
t("заказ, созданный в программе без доступа к таблице (app_only), дописывается в таблицу без дублей; новые строки таблицы не берут его ID", () => {
  const E = env();
  row(E, ["01.12.2026", "ЦБ-1000", "Химки, ул. А, 1", "2500", "Рашад доставил", "+79160000001", "", "3", "DL-0071", ""]);
  E.props.DL_ROW_KEYS_N = "1"; E.props.DL_ROW_KEYS_0 = JSON.stringify({ids: {}, max: 71});
  const sid = E.props.DEALER_SHEET_ID; delete E.props.DEALER_SHEET_ID;  // таблица недоступна, как 9–11 декабря
  const c1 = E.api({key: ADMIN, action: "dealer_create", data: {cb: "1447", address: "Одинцово, ул. В, 3", phone: "89160000003", packs: "5", date: "12.12.2026", price: "2500", courier_id: "c2"}});
  const c2 = E.api({key: DEALER, action: "dealer_create", data: {cb: "1448", address: "Химки, ул. Г, 4", phone: "89160000004", packs: "2", date: "12.12.2026", price: "2000", courier_id: "auto"}});
  assert.strictEqual(c1.sheet_written, false); assert.strictEqual(c1.row.posting, "DL-0072"); assert.strictEqual(c2.row.posting, "DL-0073");
  assert.strictEqual(c1.row.manual, true, "явный выбор — замок"); assert.ok(c2.row.auto, "«Авто» — метка авто");
  const c3 = E.api({key: ADMIN, action: "dealer_create", data: {cb: "1449", address: "Химки, ул. Д, 5", phone: "89160000005", packs: "1", courier_id: ""}});
  assert.strictEqual(c3.row.courier, "Не назначен"); assert.ok(!c3.row.manual && !E.man()["DL-0074"], "«Без курьера» — без замка");
  E.props.DEALER_SHEET_ID = sid;
  // дилер тем временем сам вписал ЦБ-1449 в таблицу и новую строку без ID
  row(E, ["11.12.2026", "ЦБ-1449", "Химки, ул. Д, 5", "", "", "+79160000005", "", "1", "", ""]);
  row(E, ["11.12.2026", "ЦБ-1500", "Балашиха, ул. Е, 6", "2500", "", "+79160000006", "", "7", "", ""]);
  const st = vm.runInContext("DL_syncAndAssign_", E.ctx)();
  assert.strictEqual(st.backfilled, 2, JSON.stringify(st));
  assert.ok(String(st.backfill_dup).indexOf("DL-0074") === 0, "ЦБ-1449 уже есть — не дублируем");
  const ids = E.dealerTab.data.slice(1).map(r => r[8]);
  assert.strictEqual(new Set(ids).size, ids.length, "ID без повторов: " + ids.join(","));
  assert.ok(ids.includes("DL-0072") && ids.includes("DL-0073"));
  const newIds = ids.filter(x => !["DL-0071", "DL-0072", "DL-0073"].includes(x));
  assert.ok(newIds.every(x => Number(x.slice(3)) > 74), "новые строки таблицы — после DL-0074: " + newIds.join(","));
  const r72 = E.dealerTab.data.find(r => r[8] === "DL-0072");
  assert.strictEqual(r72[4], "Михаил доставит"); assert.strictEqual(r72[1], "ЦБ-1447");
  const before = E.rowOf("DL-0072").comment;
  const st2 = vm.runInContext("DL_syncAndAssign_", E.ctx)();
  assert.strictEqual(st2.backfilled || 0, 0);
  assert.strictEqual(E.rowOf("DL-0072").comment, before, "следующая синхронизация не считает строку правкой дилера");
  assert.strictEqual(E.rowOf("DL-0072").courier_id, "c2");
});
t("синк во время отметки курьера: «Доставлен» и дата курьера не затираются", () => {
  const E = env();
  row(E, ["10.12.2026", "ЦБ-1600", "Химки, ул. А, 1", "2500", "Михаил доставит", "+79160000001", "", "3", "DL-0001", "2026-12-12"]);
  vm.runInContext("DL_syncAndAssign_", E.ctx)();
  E.dealerTab.data[1][6] = "позвонить за час";  // дилер правит строку → синхронизация будет писать
  const ctx = E.ctx, orig = vm.runInContext("DL_getRow_", ctx);
  let once = true;
  ctx.DL_getRow_ = p => {  // ровно перед записью синхронизации курьер отмечает «Доставлен»
    if (once && p === "DL-0001") { once = false; vm.runInContext("MC_update_", ctx)("DL-0001", {status: "Доставлен"}, {role: "courier", c: {id: "c2", name: "Михаил"}}); }
    return orig(p);
  };
  vm.runInContext("DL_sync_", ctx)({notify: false});
  ctx.DL_getRow_ = orig;
  assert.strictEqual(E.rowOf("DL-0001").status, "Доставлен");
  assert.ok(/позвонить за час/.test(E.rowOf("DL-0001").comment));
});
t("полный груз 1С сохраняется при создании и изменении строки дилера", () => {
  const E = env();
  const packs = "2 уп · VHP600001; 3 уп · VHFZ612001 | Всего упаковок: 5 | Вес 1С: 158,4 кг";
  const created = E.api({key: DEALER, action: "dealer_create", data: {
    cb: "УУЦБ-17", packs, address: "Химки, ул. А, 1", courier_id: "c2"
  }});
  assert.strictEqual(created.row.packs, packs);
  assert.strictEqual(vm.runInContext("MC_packsOf", E.ctx)(created.row.packs), 5);
  assert.strictEqual(E.dealerTab.data[1][7], packs);
  E.dealerTab.data[1][6] = "Звонить за час";
  vm.runInContext("DL_sync_", E.ctx)({notify: false});
  assert.strictEqual(E.rowOf(created.row.posting).packs, packs);
});

t("прикрепление к существующему заказу переживает изменение хеша и повторный синк", () => {
  const E = env();
  const sync = vm.runInContext("DL_sync_", E.ctx);
  const posting = "DL-0001";
  row(E, ["10.12.2026", "ЦБ-17", "Химки, ул. А, 1", "2500", "", "", "", "5", posting, ""]);
  sync({notify: false});
  const packs = "2 уп · VHP600001; 3 уп · VHFZ612001 | Вес 1С: 158,4 кг";
  E.api({key: DEALER, action: "update", posting, data: {packs}});
  E.dealerTab.data[1][6] = "Позвонить за час";
  sync({notify: false});
  sync({notify: false});
  assert.match(E.rowOf(posting).comment, /Позвонить за час/);
  assert.strictEqual(E.rowOf(posting).packs, packs);
});
console.log("test-dispatch-flow: " + n + " проверок пройдено");
