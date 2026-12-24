// Плашка «запрос на передачу» должна открывать список, где запрос реально виден: Ozon, дилеры или оба.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const read = f => fs.readFileSync(f, "utf8");

const idx = read("index.html");
assert.match(idx, /trCnt && \["tr",/);
assert.match(idx, /focus\.dataset\.focus === "tr"/);
assert.match(idx, /transferFocusView\(\)/);
assert.match(idx, /couriers\.js\?v=11/);
assert.doesNotMatch(idx, /trCnt && \["today"/);

const ctx = {
  console, URL, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Set, Map, Promise, setTimeout, clearTimeout,
  document: {addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({style: {}, setAttribute() {}, appendChild() {}}), documentElement: {dataset: {}, classList: {add() {}, remove() {}, toggle() {}}}, body: {classList: {toggle() {}}, dataset: {}}},
  localStorage: {getItem: () => null, setItem() {}}, location: {hash: "", search: ""}, requestAnimationFrame: f => f(), setInterval: () => 0, clearInterval() {}, addEventListener() {}, matchMedia: () => ({matches: false, addEventListener() {}}), navigator: {},
};
ctx.window = ctx; ctx.self = ctx;
ctx.ADMIN = () => "admin";
ctx.SCRIPT_URL = "https://example.test/exec";
ctx.todayStr = () => "24.12.2026";
ctx.shortDate = s => String(s).slice(0, 5);
ctx.e = s => String(s ?? "");
ctx.DELIV = {};
ctx.DROWS = [];
vm.createContext(ctx);
vm.runInContext(read("config.js") + "\n" + read("dealers.js").replace(/^applyDealerAccess.*$/m, "") + "\n" + read("couriers.js") +
  "\n;globalThis.__t = {transferFocusView, transferRequests, setRows: (deliv, dl) => { DELIV = deliv; DROWS = dl; }, setCouriers: v => { COURIERS = v; }};", ctx);

const T = ctx.__t;
T.setCouriers([
  {id: "rashad", name: "Рашад", main: true, color: "#3B63F0", active: true},
  {id: "c2", name: "Михаил", color: "#8B5CF6", active: true},
]);
const tr = reason => "Запрос передачи: " + JSON.stringify({at: "24.12 10:00", reason});
const oz = {posting: "1001-1-1", cb: "ЦБ-1001", status: "Согласован", courier: "Рашад", courier_id: "rashad", courier_comment: tr("далеко")};
const dl = {posting: "DL-0007", cb: "УУЦБ-7", status: "Согласован", courier: "Михаил", courier_id: "c2", courier_comment: tr("ставка")};
const ret = {posting: "1001-1-1-R", cb: "ЦБ-1001", status: "Согласован", courier: "Рашад", courier_id: "rashad", comment: 'Возврат: {"of":"1001-1-1"}', courier_comment: tr("другое")};

T.setRows({[oz.posting]: oz}, []);
assert.strictEqual(T.transferRequests("all").length, 1);
assert.strictEqual(T.transferFocusView(), "orders");

T.setRows({[dl.posting]: dl}, [dl]);
assert.strictEqual(T.transferRequests("oz").length, 0);
assert.strictEqual(T.transferRequests("dl").length, 1);
assert.strictEqual(T.transferFocusView(), "dealers", "дилерский запрос не должен вести на вкладку Ozon");

T.setRows({[oz.posting]: oz, [dl.posting]: dl}, [dl]);
assert.strictEqual(T.transferFocusView(), "courier");

T.setRows({[ret.posting]: ret}, []);
assert.strictEqual(T.transferRequests("all").length, 0, "возврат с строкой передачи не считается запросом");
assert.strictEqual(T.transferFocusView(), "orders");

console.log("test-transfer-view: ok");
