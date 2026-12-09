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

// обрезка цены дилера для курьера
const c = D.DL_forCourier({posting: "DL-0002", comment: D.DL_comment(done)});
assert.ok(!/"price"|"check"/.test(c.comment) && /"cash"/.test(c.comment));
assert.strictEqual(D.DL_forDealer({pay: "2500", delivery: "2500", lift: "0"}).pay, "");

// несколько курьеров (apps-script/Couriers.gs): реестр, чей заказ, загрузка без FBS, сверка версий
const M = require("./apps-script/Couriers.gs.cjs-shim.js");
assert.strictEqual(M.MC_fixName("Михааил"), "Михаил");
assert.strictEqual(M.MC_gen("Михаил"), "Михаила");
const reg = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "main-key-xxxxxxxxxxxxxxxxxxxx");
assert.deepStrictEqual(reg.map(x => x.id), ["rashad", "c2"]);
assert.ok(!/main-key/.test(M.MC_serialize(reg)), "ключ основного курьера не дублируется в COURIERS");
assert.strictEqual(M.MC_cidOf({courier: ""}, reg), "rashad");
assert.strictEqual(M.MC_cidOf({courier: "Михааил"}, reg), "c2");
assert.strictEqual(M.MC_cidOf({posting: "DL-0001", courier: "Не назначен"}, reg), "");
assert.strictEqual(M.MC_isFbs({warehouse_id: "1020005035230080"}), true);
const load = M.MC_load([{posting: "1", status: "Новый", courier_id: "c2", date: "05.12.2026", packs: "8 уп 60×60"},
  {posting: "2", status: "Новый", courier_id: "c2", date: "05.12.2026", packs: "2 уп", warehouse_id: "1020005035230080"}], reg);
assert.deepStrictEqual(load.c2.dates["05.12.2026"], {stops: 1, packs: 8});
assert.ok(/уже у Михаила/.test(M.MC_verError({cb: "ЦБ-1", ver: "3", courier_id: "c2"}, {ver: "2", cid: "rashad"}, reg)));
assert.strictEqual(M.MC_verError({ver: "2", courier_id: "c2"}, {ver: "2", cid: "c2"}, reg), "");

// config.js: строка «Дилер: {…}» не попадает в пометку курьеру, отчёт делит Ozon/Дилеры и считает наличные
const ctx = {console, URL, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Set, Map, Promise, setTimeout, clearTimeout};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync("config.js", "utf8") + "\n;globalThis.__c = {deliveryDetails, formatCourierNote, isDealerRow, dealerOf, dealerCash, deliveryReport, rowsOfCourier, paysOfCourier, isAssigned, deliveryComment, cidOfRow, rowsOfCid, paysOfCid, archiveRows, archiveTotals, archiveCsv, courierLoadFrom, courierLoadOn};", ctx);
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
// страница: курьер по courier_id, старые строки без ID — по имени, без имени — основной
const L = [{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил"}];
const r3 = {posting: "2-2-2", status: "Доставлен", courier: "Михааил", pay: "2000", comment: "", delivered_at: "04.12.2026 15:30"};
const r4 = {posting: "3-3-3", status: "Новый", courier: "Рашад", courier_id: "c2", pay: "900", date: "05.12.2026", packs: "3 уп 60×120", comment: ""};
assert.strictEqual(C.cidOfRow(r2, L), "rashad"); assert.strictEqual(C.cidOfRow(r3, L), "c2"); assert.strictEqual(C.cidOfRow(r4, L), "c2", "courier_id главнее имени");
assert.strictEqual(C.cidOfRow({posting: "DL-0009", courier: "Не назначен"}, L), "");
assert.deepStrictEqual(Array.from(C.rowsOfCid([r1, r2, r3, r4], "c2", L)).map(r => r.posting), ["2-2-2", "3-3-3"]);
assert.deepStrictEqual(Array.from(C.paysOfCid([{comment: "аванс"}, {comment: "[Михаил] нал"}, {courier_id: "c2", comment: "x"}], "c2", L)).map(p => p.comment), ["[Михаил] нал", "x"]);
assert.strictEqual(C.paysOfCid([{comment: "аванс"}, {courier_id: "c2"}], "rashad", L).length, 1);
const ld = C.courierLoadFrom([r4, {posting: "4", status: "Новый", courier: "Михаил", date: "05.12.2026", packs: "2 уп", comment: ""}], L);
assert.deepStrictEqual(JSON.parse(JSON.stringify(C.courierLoadOn({load: ld.c2}, "2026-12-05"))), {stops: 2, packs: 5, active: 2});
// архив «кто что отвёз»: фильтры, итоги, CSV
const arch = C.archiveRows([r1, r2, r3, r4], L, {});
assert.deepStrictEqual(Array.from(arch).map(x => [x.posting, x.cid, x.src, x.time]), [["2-2-2", "c2", "oz", "15:30"], ["1-1-1", "rashad", "oz", "12:00"], ["DL-0001", "rashad", "dl", "10:00"]]);
assert.strictEqual(C.archiveRows([r1, r2, r3], L, {cid: "rashad", src: "dl"}).length, 1);
assert.strictEqual(C.archiveRows([r1, r2, r3], L, {from: "2026-12-04", to: "2026-12-04"}).length, 1);
assert.strictEqual(C.archiveRows([r1, r2, r3], L, {q: "dl-0001"}).length, 1);
const tot = C.archiveTotals(arch);
assert.deepStrictEqual(JSON.parse(JSON.stringify(tot)), {n: 3, pay: 6000, cash: 12474, oz: 2, dl: 1});
const csv = C.archiveCsv(arch);
assert.ok(csv.startsWith("\ufeffДата;Время;Курьер;Источник"));
assert.ok(/04\.12\.2026;15:30;Михаил;Ozon/.test(csv));

// создание заказа дилера из программы: хеш совпадает с DL_build (на следующем синке без дублей)
const prep = D.DL_prepareCreate({cb: "1056", address: "г. Химки, ул. Молодёжная, 18", phone: "8 916 555-12-34",
  packs: "14", price: "3500", cash: "12000", date: "10.12.2026", time: "14:00–16:00", note: "Позвонить за час"}, "DL-0099", "2026-12-09", "Рашад");
assert.strictEqual(prep.cb, "ЦБ-1056");
assert.strictEqual(prep.packs, "14 уп");
assert.strictEqual(prep.eVal, "Рашад доставит");
const rebuilt = D.DL_build(Object.assign({row: 10}, prep.sheet));
assert.strictEqual(rebuilt.meta.h, prep.meta.h, "хеш строки из формы совпадает с DL_build");
assert.strictEqual(rebuilt.meta.cash, 12000);

// страница: ID таблицы дилеров в публичном коде не светится; FBS-склад по-прежнему вне курьера
for (const f of ["index.html", "courier.html", "dealers.js", "couriers.js", "config.js", "apps-script/Dealers.gs", "apps-script/Couriers.gs"]) assert.ok(!/(^|[^A-Za-z0-9_-])1[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/.test(fs.readFileSync(f, "utf8")), f);
console.log("test-dealers: ok");
