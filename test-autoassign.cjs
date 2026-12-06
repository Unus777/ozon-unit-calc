// Автораспределение новых заказов (apps-script/Couriers.gs): кто новый, выбор курьера и метка «авто».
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

// загрузка
const on = (cid, o) => R(Object.assign({courier_id: cid}, o));
t("меньше точек на дату заказа", () => {
  const rows = [on("rashad"), on("rashad"), on("c2")];
  assert.deepStrictEqual(pick(R(), rows), {cid: "c2", why: "load"});
});
t("точки на другие даты не считаются", () => {
  const rows = [on("rashad", {date: "11.12.2026"}), on("rashad", {date: "11.12.2026"}), on("c2")];
  assert.strictEqual(pick(R(), rows).cid, "rashad");
});
t("без даты — корзина «без даты»", () => {
  const rows = [on("rashad", {date: ""}), on("c2"), on("c2")];
  assert.deepStrictEqual(pick(R({date: ""}), rows), {cid: "c2", why: "load"});
});
t("доставленные, отменённые и FBS в загрузку не входят", () => {
  const rows = [on("c2", {status: "Доставлен"}), on("c2", {status: "Отменён"}), on("c2", {comment: "1020005035230080"}), on("rashad")];
  assert.strictEqual(pick(R(), rows).cid, "c2");
});
t("поровну точек → меньше упаковок", () => {
  const rows = [on("rashad", {packs: "2 уп 60×60, 3 уп 60×120"}), on("c2", {packs: "6 уп"})];
  assert.deepStrictEqual(pick(R(), rows), {cid: "rashad", why: "packs"});
});
t("поровну точек и упаковок → ближе к своим точкам на эту дату", () => {
  const rows = [on("rashad", {lat: "55.89", lon: "37.44"}), on("c2", {lat: "55.80", lon: "37.95"})];
  assert.deepStrictEqual(pick(R({lat: "55.79", lon: "37.93"}), rows), {cid: "c2", why: "geo"});
  assert.deepStrictEqual(pick(R({lat: "55.88", lon: "37.45"}), rows), {cid: "rashad", why: "geo"});
});
t("координат нет → тот же город / район по адресу", () => {
  const rows = [on("rashad", {address: "Московская область, г. Химки, ул. А, 1"}), on("c2", {address: "Балашиха, ул. Б, 2"})];
  assert.deepStrictEqual(pick(R({address: "Россия, 141400, Химки, ул. В, 3"}), rows), {cid: "rashad", why: "area"});
  assert.deepStrictEqual(pick(R({address: "г. Балашиха, мкр. Новый"}), rows), {cid: "c2", why: "area"});
});
t("у одного нет координат — гео не решает, решает район", () => {
  const rows = [on("rashad", {address: "Химки, ул. А", lat: "55.89", lon: "37.44"}), on("c2", {address: "Балашиха, ул. Б"})];
  assert.deepStrictEqual(pick(R({address: "Балашиха, ул. В", lat: "55.88", lon: "37.45"}), rows), {cid: "c2", why: "area"});
});
t("всё поровну → основной курьер", () => {
  assert.deepStrictEqual(pick(R(), []), {cid: "rashad", why: "main"});
  assert.deepStrictEqual(pick(R(), [on("rashad"), on("c2")]), {cid: "rashad", why: "main"});
});

// просьба дилера
const dl = want => R({posting: "DL-0042", courier: "Не назначен", comment: `Дилер: {"want":"${want}"}`});
t("дилер попросил Михаила → Михаилу, даже если он загружен", () => assert.deepStrictEqual(pick(dl("Михаил"), [on("c2"), on("c2")]), {cid: "c2", why: "dealer"}));
t("«Михааил» тоже узнаём", () => assert.strictEqual(pick(dl("Михааил"), [on("c2")]).cid, "c2"));
t("попросил отключённого или неизвестного → обычный выбор", () => {
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30), active: false}], "m".repeat(30));
  assert.deepStrictEqual(pick(dl("Михаил"), [on("rashad"), on("rashad")], off), {cid: "rashad", why: "load"});
  assert.deepStrictEqual(pick(dl("Пётр"), [on("rashad")]), {cid: "c2", why: "load"});
});
t("отключённые курьеры не получают заказы; никого нет — null", () => {
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "m".repeat(30));
  assert.strictEqual(pick(R(), [on("c2"), on("c2"), on("c2")], off).cid, "c2");
  const none = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}], "m".repeat(30));
  assert.strictEqual(pick(R(), [], none), null);
});

// метка «авто» и журнал
t("метка — только пока заказ у того же курьера", () => {
  const log = {"1-1-1": {c: "c2", w: "load", t: 1}};
  const a = M.MC_aaTag({posting: "1-1-1", courier_id: "c2"}, log);
  assert.strictEqual(a.auto, true); assert.strictEqual(a.auto_why, "меньше точек на дату");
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
console.log("test-autoassign: " + n + " проверок пройдено");
