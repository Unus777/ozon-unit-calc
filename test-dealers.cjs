// Дилеры: разбор строк таблицы дилеров (apps-script/Dealers.gs) и помощники страницы (config.js). Данные — вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const D = require("./apps-script/Dealers.gs.cjs-shim.js");

// парсеры
assert.deepStrictEqual(D.DL_parseStatus("Рашад доставит"), {name: "Рашад", done: false, raw: "Рашад доставит"});
assert.strictEqual(D.DL_parseStatus("Михааил доставил").name, "Михаил");
assert.strictEqual(D.DL_parseStatus("Курьер 2 доставил").done, true);
assert.strictEqual(D.DL_parseStatus("").name, "");

assert.strictEqual(D.DL_parsePhone("8 (916) 000-00-01").phone, "+79160000001");
assert.deepStrictEqual(D.DL_parsePhone("+7 916 000 00 01, 8-926-000-00-02").extra, ["+79260000002"]);
assert.strictEqual(D.DL_parsePhone("").bad, true);
assert.strictEqual(D.DL_parsePhone("уточнить").bad, true);

const base = new Date(2026, 9, 24);
assert.strictEqual(D.DL_parseDate("Доставка 26.10 ( пн)", base).iso, "2026-10-26");
assert.strictEqual(D.DL_parseDate("доставка 04.12. (пт)", new Date(2026, 11, 2)).iso, "2026-12-04");
const dl = D.DL_parseDate("ДОСТАВКА ДО 7.12", new Date(2026, 11, 3));
assert.strictEqual(dl.iso, "2026-12-07"); assert.strictEqual(dl.deadline, true);
assert.strictEqual(D.DL_parseDate("доставка на 04.12", new Date(2026, 11, 3)).iso, "2026-12-04");
assert.strictEqual(D.DL_parseDate("Доставка 02.11 ( пн) или 03.11 (вт)", base).ambiguous, true);
assert.strictEqual(D.DL_parseDate("Доставка 05.01", new Date(2026, 11, 28)).iso, "2027-01-05");  // через Новый год
assert.strictEqual(D.DL_parseDate("без даты", base).iso, "");

assert.deepStrictEqual(D.DL_parseCash("ЗА ЗАКАЗ ЗАБРАТЬ У ПОЛУЧАТЕЛЯ 12 474 Р НАЛИЧНЫМИ"), {cash: 12474, unsure: false});
assert.deepStrictEqual(D.DL_parseCash("7 128 за товар + 1800 р забрать у покупателя + замена 60*120 1 уп"), {cash: 8928, unsure: true});
assert.deepStrictEqual(D.DL_parseCash("ОБЯЗАТЕЛЬНО ЗАБРАТЬ ДЕНЬГИ ЗА ДВА ЗАКАЗА, ОБЩАЯ СУММА 24318"), {cash: 24318, unsure: false});
assert.deepStrictEqual(D.DL_parseCash("ОТДАСТ НАЛ ЗА ЗАКАЗ + 2000 ДОСТАВКА= 34020 Р"), {cash: 34020, unsure: false});
assert.deepStrictEqual(D.DL_parseCash("Доставка 03.12 (ЧТ)"), {cash: 0, unsure: false});

assert.strictEqual(D.DL_parseTime("ОБЯЗАТЕЛЬНО ДО ОБЕДА"), "до обеда");
assert.strictEqual(D.DL_parseTime("с 10 до 14"), "10:00–14:00");
assert.strictEqual(D.DL_cbOf("ЦБ - 1119, ЦБ - 1124"), "ЦБ-1119, ЦБ-1124");
assert.strictEqual(D.DL_cbOf("ЦБ-1306 И ЦБ-1295"), "ЦБ-1306, ЦБ-1295");
assert.strictEqual(D.DL_cbOf("УУЦБ-0077"), "УУЦБ-0077");
assert.strictEqual(D.DL_idOf(7), "DL-0007");
assert.strictEqual(D.DL_addressSuspicious("Развилка"), true);
assert.strictEqual(D.DL_addressSuspicious("г. Москва, ул. Тестовая, д. 1"), false);

// строка → поля «Доставок»
const b = D.DL_build({id: "DL-0001", row: 2, date: new Date(2026, 11, 2), order: "ЦБ - 1", address: "г. Москва, ул. Тестовая, 1",
  price: "", status: "Рашад доставит", phone: "8 916 000-00-01", comment: "доставка 04.12. (пт)", packs: "ОТДАСТ НАЛ ЗА ЗАКАЗ + 2000 ДОСТАВКА= 34020 Р"});
assert.strictEqual(b.status, "Новый"); assert.strictEqual(b.courier, "Не назначен"); assert.strictEqual(b.date, "04.12.2026");
assert.strictEqual(b.meta.cash, 34020); assert.ok(b.meta.check.includes("price")); assert.strictEqual(b.meta.want, "Рашад");
const done = D.DL_build({id: "DL-0002", row: 3, date: new Date(2026, 9, 24), order: "ЦБ-2", address: "Москва, ул. Б, 2", price: 4000,
  status: "Рашад доставил", phone: "+79160000002", comment: "Доставка 26.10 ( пн)", packs: ""});
assert.strictEqual(done.status, "Доставлен"); assert.strictEqual(done.courier, "Рашад"); assert.deepStrictEqual(done.meta.check, []);

// видимость и обрезка цены дилера
const me1 = {name: "Рашад", main: true}, me2 = {name: "Курьер 2", main: false};
const rows = [{posting: "DL-0001", courier: "Не назначен"}, {posting: "DL-0002", courier: "Рашад"}, {posting: "DL-0003", courier: "Курьер 2"},
  {posting: "1-1-1", courier: ""}, {posting: "2-2-2", courier: "Курьер 2"}];
assert.deepStrictEqual(rows.filter(r => D.DL_visibleFor(r, me1, ["Курьер 2"])).map(r => r.posting), ["DL-0002", "1-1-1"]);
assert.deepStrictEqual(rows.filter(r => D.DL_visibleFor(r, me2, ["Курьер 2"])).map(r => r.posting), ["DL-0003", "2-2-2"]);
const c = D.DL_forCourier({posting: "DL-0002", comment: D.DL_comment(done)});
assert.ok(!/"price"|"check"/.test(c.comment) && /"cash"/.test(c.comment));
assert.strictEqual(D.DL_forDealer({pay: "2500", delivery: "2500", lift: "0"}).pay, "");
assert.deepStrictEqual(D.DL_paysFilter([{comment: "наличные"}, {comment: "[Курьер 2] аванс"}], me2, ["Курьер 2"]).map(p => p.comment), ["[Курьер 2] аванс"]);
assert.deepStrictEqual(D.DL_paysFilter([{comment: "наличные"}, {comment: "[Курьер 2] аванс"}], me1, ["Курьер 2"]).map(p => p.comment), ["наличные"]);

// config.js: строка «Дилер: {…}» не попадает в пометку курьеру, отчёт делит Ozon/Дилеры и считает наличные
const ctx = {console, URL, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Set, Map, Promise, setTimeout, clearTimeout};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync("config.js", "utf8") + "\n;globalThis.__c = {deliveryDetails, formatCourierNote, isDealerRow, dealerOf, dealerCash, deliveryReport, rowsOfCourier, paysOfCourier, isAssigned, deliveryComment};", ctx);
const C = ctx.__c;
const cm = "Обязательно до обеда\nВремя доставки: до обеда\nДилер: " + JSON.stringify({id: "DL-0001", cash: 12474, cash_done: "", check: ["phone"], price: 3000});
const det = C.deliveryDetails(cm);
assert.strictEqual(det.note, "Обязательно до обеда");
assert.strictEqual(det.dealer.cash, 12474);
assert.ok(!/Дилер|cash/.test(C.formatCourierNote(cm)));
assert.ok(/Дилер: \{/.test(C.deliveryComment(det)), "служебная строка переживает пересборку комментария");
const r1 = {posting: "DL-0001", status: "Доставлен", courier: "Рашад", pay: "2500", delivery: "2500", lift: "0", comment: cm, delivered_at: "03.12.2026 10:00"};
const r2 = {posting: "1-1-1", status: "Доставлен", courier: "", pay: "1500", delivery: "1500", lift: "0", comment: "", delivered_at: "03.12.2026 12:00"};
const rep = C.deliveryReport([r1, r2], []);
assert.strictEqual(rep.ozon.pay, 1500); assert.strictEqual(rep.dealers.pay, 2500); assert.strictEqual(rep.cash.due, 12474);
assert.strictEqual(C.dealerOf(r1).price, 3000);
assert.strictEqual(C.isAssigned({posting: "DL-0003", courier: "Не назначен"}), false);
assert.strictEqual(C.isAssigned({posting: "1-1-1", courier: ""}), true);
assert.deepStrictEqual(Array.from(C.rowsOfCourier([r1, r2, {posting: "2-2-2", courier: "Курьер 2"}], "Рашад", true, ["Курьер 2"])).map(r => r.posting), ["DL-0001", "1-1-1"]);

// страница: ID таблицы дилеров в публичном коде не светится; FBS-склад по-прежнему вне курьера
for (const f of ["index.html", "courier.html", "dealers.js", "config.js", "apps-script/Dealers.gs"]) assert.ok(!/(^|[^A-Za-z0-9_-])1[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/.test(fs.readFileSync(f, "utf8")), f);
console.log("test-dealers: ok");
