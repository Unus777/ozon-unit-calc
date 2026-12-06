// Несколько курьеров на странице: склонение имён, пуш «заказ передан другому», фильтр и загрузка. Данные вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const read = f => fs.readFileSync(f, "utf8");

// sw.js: уведомление «передан другому курьеру» — тихое, без «Принял» и без тревоги
const sw = {console, URL, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Set, Map, Promise, setTimeout, clearTimeout,
  self: {location: "https://example.test/sw.js?k=KEY", addEventListener() {}, registration: {}, navigator: {}}};
sw.importScripts = (...files) => files.forEach(f => vm.runInContext(read(f.split("?")[0]), sw));
vm.createContext(sw);
vm.runInContext(read("sw.js") + "\n;globalThis.__n = courierNote;", sw);
const [title, opts] = sw.__n({type: "taken", posting: "1-1-1", cb: "ЦБ-7", address: "Химки, ул. Тестовая, 2", text: "Заказ передан другому курьеру"}, null, false);
assert.ok(/передан другому курьеру/.test(title) && /ЦБ-7/.test(title));
assert.ok(!opts.actions && !opts.requireInteraction, "без кнопки «Принял» и без липкости");
assert.ok(/Везти не нужно/.test(opts.body));
assert.ok(/🚨 НОВЫЙ ЗАКАЗ/.test(sw.__n({type: "new", posting: "2-2-2", cb: "ЦБ-8"}, null, false)[0]));

// couriers.js: склонения и фильтр (страница — заглушки DOM)
const ctx = {console, URL, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Set, Map, Promise, setTimeout, clearTimeout,
  document: {addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({style: {}, setAttribute() {}, appendChild() {}}), documentElement: {dataset: {}, classList: {add() {}, remove() {}, toggle() {}}}, body: {classList: {toggle() {}}, dataset: {}}},
  localStorage: {getItem: () => null, setItem() {}}, location: {hash: "", search: ""}, requestAnimationFrame: f => f(), setInterval: () => 0, clearInterval() {}, addEventListener() {}, matchMedia: () => ({matches: false, addEventListener() {}}), navigator: {}};
ctx.window = ctx; ctx.self = ctx; ctx.ADMIN = () => ""; ctx.todayStr = () => "01.01.2000"; ctx.shortDate = s => String(s).slice(0, 5);
ctx.e = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
vm.createContext(ctx);
vm.runInContext(read("config.js") + "\n" + read("dealers.js").replace(/^applyDealerAccess.*$/m, "") + "\n" + read("couriers.js") +
  "\n;globalThis.__t = {courierGen, courierDat, cfPassRow, setCF: v => { CF = v; }, setCouriers: v => { COURIERS = v; }, courierList, loadText, cidOf, isMainRow, courierPicker, autoTag};", ctx);
const T = ctx.__t;
assert.strictEqual(T.courierGen("Рашад"), "Рашада");
assert.strictEqual(T.courierGen("Михаил"), "Михаила");
assert.strictEqual(T.courierGen("Андрей"), "Андрея");
assert.strictEqual(T.courierGen("Миша"), "Миши");
assert.strictEqual(T.courierDat("Рашад"), "Рашаду");
assert.strictEqual(T.courierDat("Михаил"), "Михаилу");
assert.strictEqual(T.courierDat("Андрей"), "Андрею");
assert.strictEqual(T.courierList()[0].id, "rashad", "старый скрипт: один основной курьер");
T.setCouriers([{id: "rashad", name: "Рашад", main: true, color: "#3B63F0", active: true}, {id: "c2", name: "Михаил", color: "#8B5CF6", active: true, load: {dates: {"05.12.2026": {stops: 2, packs: 9}}, nodate: {stops: 0, packs: 0}, active: 2}}]);
T.setCF("c2");
assert.strictEqual(T.cfPassRow({posting: "1", courier: "Михаил"}), true);
assert.strictEqual(T.cfPassRow({posting: "2", courier: ""}), false, "строка без курьера — основного, не Михаила");
assert.strictEqual(T.cfPassRow({posting: "3", courier: "Рашад", courier_id: "c2"}), true, "courier_id главнее имени");
assert.strictEqual(T.isMainRow({posting: "4", courier: ""}), true);
assert.strictEqual(T.isMainRow({posting: "DL-0001", courier: "Не назначен"}), false);
assert.ok(/2 точки · 9 уп/.test(T.loadText(T.courierList()[1], "2026-12-05")), "загрузка дилера — с сервера");
// автораспределение: вариант «Авто» в выборе курьера и метка «авто»
const withAuto = T.courierPicker("auto", "", {auto: true}), noAuto = T.courierPicker("rashad", "");
assert.ok(/value="auto" checked/.test(withAuto) && /<b>Авто<\/b>/.test(withAuto), "«Авто» есть и выбран");
assert.ok(withAuto.indexOf('value="auto"') < withAuto.indexOf('value="rashad"'), "«Авто» — первым");
assert.ok(!/value="auto"/.test(noAuto), "без opts.auto — как раньше");
assert.ok(/class="c-auto-tag"[^>]*>авто</.test(T.autoTag({auto: true, auto_why: "меньше точек на дату"})));
assert.ok(/меньше точек на дату/.test(T.autoTag({auto: true, auto_why: "меньше точек на дату"})));
console.log("test-multicourier-ui: ok");
