// Автораспределение новых заказов (apps-script/Couriers.gs): кто новый, выбор курьера (свободен в этот день → по пути →
// меньше точек → меньше упаковок → просьба дилера → основной), создание без курьера и метка «авто».
// Чистые функции, без Apps Script: пушей и записей в Ozon здесь нет. Данные вымышленные.
const assert = require("assert");
const M = require("./apps-script/Couriers.gs.cjs-shim.js");
const reg = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "m".repeat(30), "Рашад");
const D = "10.12.2026";
const R = (o) => Object.assign({posting: "P" + Math.random().toString(36).slice(2, 8), status: "Новый", date: D, packs: "1 уп", address: "Москва, ул. Тестовая, 1"}, o);
let n = 0; const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const pick = (r, rows, rg = reg) => M.MC_choose(r, rows, rg);

// кто считается новым без курьера
t("Ozon «Новый» без ID и без имени — новый", () => assert.strictEqual(M.MC_aaKind(R({courier: ""}), ""), "ozon"));
t("с ID курьера — не трогаем", () => assert.strictEqual(M.MC_aaKind(R({courier: ""}), "rashad"), ""));
t("с именем курьера — не трогаем", () => assert.strictEqual(M.MC_aaKind(R({courier: "Рашад"}), ""), ""));
t("доставлен / отменён / согласован — не трогаем", () => ["Доставлен", "Отменён", "Согласован"].forEach(s => assert.strictEqual(M.MC_aaKind(R({status: s}), ""), "")));
t("FBS по складу и «ППЗ» — не трогаем", () => {
  assert.strictEqual(M.MC_aaKind(R({comment: "Склад 1020005035230080"}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({address: "ППЗ Алмалы"}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({warehouse_id: "1020005035230080"}), ""), "");
});
t("дилерский «Не назначен» — новый; снятый менеджером (meta.sent) — нет", () => {
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0001", courier: "Не назначен", comment: 'Дилер: {"id":"DL-0001"}'}), ""), "dealer");
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0002", courier: "Не назначен", comment: 'Дилер: {"sent":"05.12.2026 10:00"}'}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0003", courier: "Михаил"}), ""), "");
});

// выбор курьера на дату: просьба дилера → по пути (важнее «свободен») → свободен в этот день → меньше точек → меньше упаковок → основной
const on = (cid, o) => R(Object.assign({courier_id: cid}, o));
const KH = {address: "Химки, ул. А, 1", lat: "55.89", lon: "37.44"}, BA = {address: "Балашиха, ул. Б, 2", lat: "55.80", lon: "37.95"};
const PO = {address: "Подольск, ул. В, 3", lat: "55.43", lon: "37.55"};
t("Рашад уже едет в Химки, Михаил свободен → второй заказ в Химках идёт Рашаду (по пути важнее «свободен»)", () => {
  const rows = [on("rashad", KH), on("rashad", KH), on("c2", Object.assign({date: "11.12.2026"}, BA))];
  assert.deepStrictEqual(pick(R(KH), rows), {cid: "rashad", why: "route"});
});
t("Рашад едет в Химки, Михаил свободен, а новый заказ в Подольске (другое направление) → Михаилу (свободен)", () => {
  const rows = [on("rashad", KH), on("rashad", KH)];
  assert.deepStrictEqual(pick(R(PO), rows), {cid: "c2", why: "idle"});
});
t("оба свободны в этот день → ближайшему по его точкам на другие дни", () => {
  const rows = [on("rashad", Object.assign({date: "11.12.2026"}, KH)), on("c2", Object.assign({date: "09.12.2026"}, BA))];
  assert.deepStrictEqual(pick(R({lat: "55.79", lon: "37.93"}), rows), {cid: "c2", why: "idle"});
  assert.deepStrictEqual(pick(R({lat: "55.88", lon: "37.45"}), rows), {cid: "rashad", why: "idle"});
});
t("оба свободны, координат нет → по городу / району его точек на другие дни", () => {
  const rows = [on("rashad", {date: "11.12.2026", address: "Московская область, г. Химки, ул. А, 1"}), on("c2", {date: "11.12.2026", address: "Балашиха, ул. Б, 2"})];
  assert.deepStrictEqual(pick(R({address: "Россия, 141400, Химки, ул. В, 3"}), rows), {cid: "rashad", why: "idle"});
});
t("оба свободны и сравнивать не с чем → основной", () => {
  assert.deepStrictEqual(pick(R(), []), {cid: "rashad", why: "idle"});
});
t("у обоих есть точки на дату → по пути (ближе к его точкам на эту дату), даже если у него больше точек", () => {
  const rows = [on("rashad", KH), on("rashad", KH), on("rashad", KH), on("c2", BA)];
  assert.deepStrictEqual(pick(R({lat: "55.79", lon: "37.93"}), rows), {cid: "c2", why: "route"});
  assert.deepStrictEqual(pick(R({lat: "55.88", lon: "37.45"}), rows), {cid: "rashad", why: "route"});
});
t("по пути: координат нет → тот же город / район", () => {
  const rows = [on("rashad", {address: "Московская область, г. Химки, ул. А, 1"}), on("c2", {address: "Балашиха, ул. Б, 2"})];
  assert.deepStrictEqual(pick(R({address: "г. Балашиха, мкр. Новый"}), rows), {cid: "c2", why: "route"});
});
t("по пути одинаково → меньше точек на дату", () => {
  const rows = [on("rashad", KH), on("rashad", KH), on("c2", KH)];
  assert.deepStrictEqual(pick(R(KH), rows), {cid: "c2", why: "orders"});
});
t("по пути и точек поровну → меньше упаковок", () => {
  const rows = [on("rashad", Object.assign({packs: "2 уп 60×60, 3 уп 60×120"}, KH)), on("c2", Object.assign({packs: "6 уп"}, KH))];
  assert.deepStrictEqual(pick(R(KH), rows), {cid: "rashad", why: "packs"});
});
t("всё поровну → основной курьер", () => {
  assert.deepStrictEqual(pick(R(KH), [on("rashad", KH), on("c2", KH)]), {cid: "rashad", why: "main"});
});
t("дилерские точки считаются вместе с Ozon", () => {
  const rows = [on("rashad", KH), on("c2", Object.assign({posting: "DL-0007", status: "Согласован"}, BA))];
  assert.deepStrictEqual(pick(R({lat: "55.79", lon: "37.93"}), rows), {cid: "c2", why: "route"});
  const idle = [on("rashad", KH), on("c2", Object.assign({posting: "DL-0008", date: "12.12.2026"}, BA))];
  assert.deepStrictEqual(pick(R(PO), idle), {cid: "c2", why: "idle"});
});
t("доставленные, отменённые и FBS точками не считаются → Михаил свободен", () => {
  const rows = [on("c2", {status: "Доставлен"}), on("c2", {status: "Отменён"}), on("c2", {comment: "1020005035230080"}), on("rashad")];
  assert.deepStrictEqual(pick(R(), rows), {cid: "c2", why: "idle"});
});

// без даты: меньше открытых заказов → ближе
t("без даты → меньше открытых заказов (все дни)", () => {
  const rows = [on("rashad", {date: ""}), on("rashad", {date: "11.12.2026"}), on("c2")];
  assert.deepStrictEqual(pick(R({date: ""}), rows), {cid: "c2", why: "orders"});
});
t("без даты, открытых поровну → ближе к его точкам", () => {
  const rows = [on("rashad", Object.assign({date: "11.12.2026"}, KH)), on("c2", BA)];
  assert.deepStrictEqual(pick(R({date: "", lat: "55.79", lon: "37.93"}), rows), {cid: "c2", why: "route"});
});

// просьба дилера — главный приоритет (если курьер активен)
const dl = want => R({posting: "DL-0042", courier: "Не назначен", comment: `Дилер: {"want":"${want}"}`});
t("дилер попросил Михаила → сразу Михаилу, даже если Рашад свободен", () => {
  assert.deepStrictEqual(pick(dl("Михаил"), [on("c2"), on("c2")]), {cid: "c2", why: "dealer"});
});
t("дилер попросил Михаила, всё поровну → Михаилу", () => {
  assert.deepStrictEqual(pick(dl("Михаил"), [on("rashad", KH), on("c2", KH)]), {cid: "c2", why: "dealer"});
});
t("«Михааил» тоже узнаём; попросил отключённого → обычный выбор", () => {
  assert.strictEqual(pick(dl("Михааил"), [on("rashad", KH), on("c2", KH)]).cid, "c2");
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30), active: false}], "m".repeat(30));
  assert.strictEqual(pick(dl("Михаил"), [on("rashad")], off).cid, "rashad");
});
t("отключённые курьеры не получают заказы; никого нет — null", () => {
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "m".repeat(30));
  assert.strictEqual(pick(R(), [on("c2"), on("c2"), on("c2")], off).cid, "c2");
  const none = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}], "m".repeat(30));
  assert.strictEqual(pick(R(), [], none), null);
});

// создание Ozon-заказа (action create и createRow() бота Макса)
const main = reg.find(x => x.main);
const created = (d, on_, rows) => {  // как MC_create_: авто → MC_choose с меткой, иначе явный курьер, иначе основной
  if (!M.MC_createAuto_(d, on_)) {
    const c = d.courier_id ? reg.find(x => x.id === d.courier_id) : (d.courier && reg.find(x => x.name === d.courier)) || main;
    return {cid: c.id, auto: false};
  }
  const ch = pick(Object.assign({status: "Новый"}, d), rows);
  const row = {posting: d.posting, courier_id: ch.cid};
  M.MC_aaTag(row, {[d.posting]: {c: ch.cid, w: ch.why, t: 1}});
  return {cid: ch.cid, auto: !!row.auto, why: row.auto_why};
};
t("create без курьера + авто вкл → по маршруту (если по пути) или свободному (новое направление)", () => {
  const rows = [on("rashad", KH), on("rashad", KH)];  // Рашад в Химках, Михаил свободен
  assert.deepStrictEqual(created({posting: "5000-1-1", date: D, address: "Подольск, ул. Кирова, 1"}, true, rows), {cid: "c2", auto: true, why: "свободен в этот день"});
  assert.deepStrictEqual(created({posting: "5000-1-2", date: D, address: "Химки, ул. Молодёжная, 10"}, true, rows), {cid: "rashad", auto: true, why: "по пути"});
});
t("create с явным курьером → ему, без метки", () => {
  const rows = [on("rashad", KH), on("rashad", KH)];
  assert.deepStrictEqual(created({posting: "5000-2-1", date: D, courier_id: "rashad"}, true, rows), {cid: "rashad", auto: false});
  assert.deepStrictEqual(created({posting: "5000-3-1", date: D, courier: "Рашад"}, true, rows), {cid: "rashad", auto: false});
});
t("create без курьера + авто выкл → основной", () => {
  const rows = [on("rashad", KH), on("rashad", KH)];
  assert.deepStrictEqual(created({posting: "5000-4-1", date: D}, false, rows), {cid: "rashad", auto: false});
});
t("«Авто» в окне отправки — даже если автораспределение выключено", () => {
  assert.strictEqual(M.MC_createAuto_({courier_id: "auto"}, false), true);
  assert.strictEqual(M.MC_createAuto_({courier: "  "}, true), true);
});

// метка «авто» и журнал
t("метка — только пока заказ у того же курьера; новые и старые причины", () => {
  const log = {"1-1-1": {c: "c2", w: "idle", t: 1}, "3-3-3": {c: "c2", w: "load", t: 1}};
  const a = M.MC_aaTag({posting: "1-1-1", courier_id: "c2"}, log);
  assert.strictEqual(a.auto, true); assert.strictEqual(a.auto_why, "свободен в этот день");
  assert.strictEqual(M.MC_aaWhy("route"), "по пути"); assert.strictEqual(M.MC_aaWhy("orders"), "меньше заказов");
  assert.strictEqual(M.MC_aaTag({posting: "3-3-3", courier_id: "c2"}, log).auto_why, "меньше заказов");
  assert(!("auto" in M.MC_aaTag({posting: "1-1-1", courier_id: "rashad"}, log)));
  assert(!("auto" in M.MC_aaTag({posting: "2-2-2", courier_id: "c2"}, log)));
});
t("журнал ограничен и чистит исчезнувшие строки", () => {
  const log = {}, rows = [];
  for (let i = 0; i < 200; i++) { log["P" + i] = {c: "c2", w: "load", t: i}; rows.push({posting: "P" + i, status: i % 2 ? "Новый" : "Доставлен"}); }
  log.GONE = {c: "c2", w: "load", t: 999};
  const out = M.MC_aaPrune(log, rows), keys = Object.keys(out);
  assert.strictEqual(keys.length, M.MC_AA_KEEP); assert(!out.GONE);
  assert(keys.every(k => Number(k.slice(1)) % 2 === 1), "сначала незакрытые");
  assert(JSON.stringify(out).length < 8000, "влезает в свойство скрипта");
});
t("идемпотентность: назначенный заказ больше не новый", () => {
  const r = R({courier: ""});
  assert.strictEqual(M.MC_aaKind(r, ""), "ozon");
  const ch = pick(r, []);
  assert.strictEqual(M.MC_aaKind(Object.assign({}, r, {courier: "Рашад"}), ch.cid), "");
});
t("ручной замок manual в журнале ставит manual=true и не ставит auto", () => {
  const log = {"9-9-9": {c: "c2", w: "manual", t: 1}};
  const r = M.MC_aaTag({posting: "9-9-9", courier_id: "c2"}, log);
  assert.strictEqual(r.manual, true);
  assert(!("auto" in r));
});
t("запрос передачи в комментарии курьера: разбор и очистка без потери остальных строк", () => {
  const cc = "Принял: 09.12 10:00\nЗапрос передачи: {\"at\":\"09.12 11:00\",\"reason\":\"Не устраивает ставка\",\"note\":\"нужно 3000\"}\nСвой текст";
  const tr = M.MC_parseTransfer(cc);
  assert.strictEqual(tr.reason, "Не устраивает ставка");
  assert.strictEqual(tr.note, "нужно 3000");
  assert.strictEqual(M.MC_stripTransfer(cc), "Принял: 09.12 10:00\nСвой текст");
});
console.log("test-autoassign: " + n + " проверок пройдено");
