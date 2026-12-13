// Источники заказов: Ozon «Рэми Керамик» и Яндекс Маркет (DBS) в программе доставки.
// apps-script/Sources.gs (маппинг ЯМ, verifyEac + DELIVERED, прокси Рэми), apps-script/Couriers.gs (колонка «Источник» через MC_ext_,
// права ym_deliver, авто-закрытие YM-… при «Доставлен», FBS 1020005035230080), config.js / index.html / courier.html (бейджи, фильтр, ЕАС).
// Поддельный Apps Script и поддельная сеть — без настоящих запросов. Данные вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const read = f => fs.readFileSync(f, "utf8");
const S = require("./apps-script/Sources.gs.cjs-shim.js");
const M = require("./apps-script/Couriers.gs.cjs-shim.js");
let n = 0; const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const at = async (name, f) => { try { await f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const plain = x => x === undefined ? x : JSON.parse(JSON.stringify(x));  // объекты из vm — в обычные
const throwsMsg = (f, re) => assert.throws(f, err => re.test(err.message), "ожидали ошибку " + re);

const ADMIN = "A".repeat(30), RASHAD = "R".repeat(30), MISHA = "M".repeat(30);
const KEYS = ["sent", "cb", "posting", "status", "courier", "date", "address", "phone", "ext", "packs", "unload", "delivery", "lift", "pay",
  "comment", "courier_comment", "delivered_at", "lat", "lon"];
const FBS_WH = "1020005035230080";
const YM_ORDER = {
  id: 55501234, status: "PROCESSING", substatus: "STARTED", creationDate: "11-12-2026 14:05:00", currency: "RUR",
  itemsTotal: 18400, deliveryTotal: 1900, buyerTotal: 20300, notes: "Позвонить за час",
  items: [{id: 1, offerId: "ALM-6060-CALACATTA", offerName: "Керамогранит 60×60 Calacatta", price: 9200, buyerPrice: 9200, count: 2, shopSku: "ALM-6060-CALACATTA"}],
  delivery: {type: "DELIVERY", serviceName: "Собственная служба", price: 1500, deliveryPartnerType: "SHOP", deliveryServiceId: 99,
    dates: {fromDate: "14-12-2026", toDate: "14-12-2026", fromTime: "10:00", toTime: "14:00"},
    address: {city: "Балашиха", street: "ул. Тестовая", house: "5", apartment: "12", entrance: "2", floor: "7", recipient: "Иванов Иван",
      phone: "+70000000000", gps: {latitude: 55.8, longitude: 37.95}}, eacType: "CHECKING_BY_MERCHANT"},
  buyer: {id: "b1", lastName: "Иванов", firstName: "Иван", type: "PERSON"},
};

/* ================= Sources.gs: чистые функции ================= */
t("SRC_normSource: ozon_almaly по умолчанию, DL- → dealer, YM- → ym_remi, src из «Ozon: {...}»", () => {
  assert.strictEqual(S.SRC_normSource("", "12345678-0001-1", ""), "ozon_almaly");
  assert.strictEqual(S.SRC_normSource("", "DL-0007", ""), "dealer");
  assert.strictEqual(S.SRC_normSource("ozon_remi", "DL-0007", ""), "dealer");
  assert.strictEqual(S.SRC_normSource("", "YM-55501234", ""), "ym_remi");
  assert.strictEqual(S.SRC_normSource("", "YM-55501234-R", ""), "ym_remi");
  assert.strictEqual(S.SRC_normSource("ozon_remi", "12345678-0001-1", ""), "ozon_remi");
  assert.strictEqual(S.SRC_normSource("", "12345678-0001-1", 'пометка\nOzon: {"src":"ozon_remi","customer":"X"}'), "ozon_remi");
  assert.strictEqual(S.SRC_normSource("ym_remi", "12345678-0001-1", ""), "ozon_almaly");  // Ozon-номер не может быть из ЯМ
  assert.strictEqual(S.SRC_normSource("dealer", "12345678-0001-1", ""), "ozon_almaly");
  assert.strictEqual(S.SRC_normSource("мусор", "12345678-0001-1", ""), "ozon_almaly");
});
t("SRC_isYmPosting: строго YM-<orderId> и YM-<orderId>-R", () => {
  assert.ok(S.SRC_isYmPosting("YM-55501234"));
  assert.ok(S.SRC_isYmPosting("ym-55501234-R"));
  assert.ok(!S.SRC_isYmPosting("YM-"));
  assert.ok(!S.SRC_isYmPosting("YM-12a"));
  assert.ok(!S.SRC_isYmPosting("12345678-0001-1"));
  assert.ok(!S.SRC_isYmPosting("DL-0001"));
  assert.strictEqual(S.SRC_ymOrderId("YM-55501234-R"), "55501234");
});
t("SRC_isRemiFbs: склады FBS Рэми из свойства (ID или название), пустое свойство — ничего", () => {
  assert.strictEqual(S.SRC_isRemiFbs("111", "Склад", ""), false);
  assert.strictEqual(S.SRC_isRemiFbs("111", "", "111, 222"), true);
  assert.strictEqual(S.SRC_isRemiFbs("", "FBS Рэми", "222,fbs рэми"), true);
  assert.strictEqual(S.SRC_isRemiFbs("333", "Щитниково", "111,222"), false);
});
t("SRC_ymMap: DBS → формат Ozon, YM-<id>, deliveryTotal, окно, товары, ЕАС", () => {
  const p = S.SRC_ymMap(YM_ORDER, {phone: "+79990001122", firstName: "Иван", lastName: "Иванов"});
  assert.strictEqual(p.posting_number, "YM-55501234");
  assert.strictEqual(p._source, "ym_remi");
  assert.strictEqual(p._ym_order_id, "55501234");
  assert.strictEqual(p.delivery_price, "1900");  // deliveryTotal, а не устаревший delivery.price
  assert.strictEqual(p.status, "awaiting_packaging");
  assert.strictEqual(p.ym_status, "PROCESSING");
  assert.strictEqual(p.customer.phone, "+79990001122");
  assert.strictEqual(p.customer.name, "Иванов Иван");
  assert.strictEqual(p.customer.address.address_tail, "Балашиха, ул. Тестовая, д. 5, кв. 12");
  assert.strictEqual(p.customer.address.city, "Балашиха");
  assert.strictEqual(p.customer.address.latitude, 55.8);
  assert.strictEqual(p.customer.address.longitude, 37.95);
  assert.match(p.customer.address.comment, /подъезд 2, этаж 7\. Позвонить за час/);
  assert.strictEqual(p.delivery_date, "14.12.2026");
  assert.strictEqual(p.window, "10:00–14:00");
  assert.strictEqual(p.analytics_data.delivery_date_begin, "2026-12-14T10:00:00+03:00");
  assert.strictEqual(p.analytics_data.delivery_date_end, "2026-12-14T14:00:00+03:00");
  assert.strictEqual(p.in_process_at, "2026-12-11T14:05:00+03:00");
  assert.deepStrictEqual(p.products, [{offer_id: "ALM-6060-CALACATTA", name: "Керамогранит 60×60 Calacatta", quantity: 2, price: "9200", sku: "ALM-6060-CALACATTA", currency_code: "RUB"}]);
  assert.strictEqual(p.eac_required, true);
  assert.ok(!p.delivery_method.warehouse_id, "у ЯМ нет склада FBS Ozon");
  const q = S.SRC_ymMap(Object.assign({}, YM_ORDER, {deliveryTotal: 0, delivery: Object.assign({}, YM_ORDER.delivery, {eacType: "MERCHANT_TO_COURIER"})}));
  assert.strictEqual(q.delivery_price, "1500");
  assert.strictEqual(q.customer.phone, "+70000000000");
  assert.strictEqual(q.eac_required, false);  // MERCHANT_TO_COURIER — невыкуп, не доставка покупателю
  assert.strictEqual(S.SRC_ymMap(Object.assign({}, YM_ORDER, {delivery: Object.assign({}, YM_ORDER.delivery, {eacType: undefined})})).eac_required, false);
});
t("SRC_ymStatus: статусы ЯМ → этапы страницы", () => {
  assert.strictEqual(S.SRC_ymStatus("PROCESSING", "READY_TO_SHIP"), "awaiting_deliver");
  assert.strictEqual(S.SRC_ymStatus("DELIVERY", ""), "delivering");
  assert.strictEqual(S.SRC_ymStatus("DELIVERED", ""), "delivered");
  assert.strictEqual(S.SRC_ymStatus("CANCELLED", "USER_CHANGED_MIND"), "cancelled");
});
t("SRC_ymWindows: 60 дней окнами не длиннее 30 дней (ограничение getOrders), toDate — завтра", () => {
  const w = S.SRC_ymWindows(new Date("2026-12-12T09:00:00Z"), 60);
  assert.strictEqual(w.length, 2);
  assert.deepStrictEqual(w[0], {fromDate: "13-11-2026", toDate: "13-12-2026"});
  assert.deepStrictEqual(w[1], {fromDate: "14-10-2026", toDate: "13-11-2026"});
});

/* ---------- сеть: поддельный fetch ---------- */
function fakeNet(routes) {
  const calls = [];
  const fn = (url, o) => {
    calls.push({url, method: o.method, headers: o.headers, body: o.payload === undefined ? undefined : JSON.parse(o.payload)});
    for (const [re, h] of routes) if (re.test(o.method.toUpperCase() + " " + url)) return h(url, o);
    return {code: 404, text: '{"status":"ERROR"}'};
  };
  return {fn, calls};
}
const ok = body => ({code: 200, text: JSON.stringify(body)});
const CFG = {remiClient: "6346369", remiKey: "remi-test-key", remiFbs: "", ymKey: "ym-test-key", ymBusiness: "216829992", ymCampaign: "149354524"};

t("SRC_ymDeliverWith: нужен ЕАС, кода нет — в Маркет ничего не шлём", () => {
  const net = fakeNet([]);
  const r = S.SRC_ymDeliverWith(net.fn, CFG, "YM-55501234", "", {eac_required: true});
  assert.deepStrictEqual(r, {ok: false, eac_required: true, error: "Нужен код получения ЯМ (ЕАС)"});
  assert.strictEqual(net.calls.length, 0);
});
t("SRC_ymDeliverWith: код ACCEPTED → PUT verifyEac {code} → PUT status DELIVERED", () => {
  const net = fakeNet([[/PUT .*\/verifyEac$/, () => ok({status: "OK", result: {verificationResult: "ACCEPTED"}})], [/PUT .*\/status$/, () => ok({order: {id: 55501234, status: "DELIVERED"}})]]);
  const r = S.SRC_ymDeliverWith(net.fn, CFG, "YM-55501234", " 4821 ", {eac_required: true});
  assert.deepStrictEqual(r, {ok: true, delivered: true});
  assert.strictEqual(net.calls.length, 2);
  assert.strictEqual(net.calls[0].url, "https://api.partner.market.yandex.ru/v2/campaigns/149354524/orders/55501234/verifyEac");
  assert.strictEqual(net.calls[0].method, "put");
  assert.deepStrictEqual(net.calls[0].body, {code: "4821"});
  assert.strictEqual(net.calls[0].headers["Api-Key"], "ym-test-key");
  assert.strictEqual(net.calls[1].url, "https://api.partner.market.yandex.ru/v2/campaigns/149354524/orders/55501234/status");
  assert.deepStrictEqual(net.calls[1].body, {order: {status: "DELIVERED"}});
});
t("SRC_ymDeliverWith: неверный код — eac_required, статус не трогаем", () => {
  const net = fakeNet([[/PUT .*\/verifyEac$/, () => ok({status: "OK", result: {verificationResult: "REJECTED", attemptsLeft: 2}})]]);
  const r = S.SRC_ymDeliverWith(net.fn, CFG, "55501234", "0000", {});
  assert.strictEqual(r.ok, false); assert.strictEqual(r.eac_required, true);
  assert.match(r.error, /Неверный код получения ЯМ \(осталось попыток: 2\)/);
  assert.ok(!net.calls.some(c => /\/status$/.test(c.url)));
});
t("SRC_ymDeliverWith: без ЕАС — только DELIVERED; уже DELIVERED в ЯМ — ok/already; без ключа — понятная ошибка", () => {
  const net = fakeNet([[/PUT .*\/status$/, () => ok({order: {status: "DELIVERED"}})]]);
  assert.deepStrictEqual(S.SRC_ymDeliverWith(net.fn, CFG, "YM-1", "", {}), {ok: true, delivered: true});
  assert.strictEqual(net.calls.length, 1);
  const net2 = fakeNet([[/PUT .*\/status$/, () => ({code: 400, text: '{"status":"ERROR","errors":[{"code":"STATUS_NOT_ALLOWED"}]}'})], [/GET .*\/orders\/1$/, () => ok({order: {id: 1, status: "DELIVERED"}})]]);
  assert.deepStrictEqual(S.SRC_ymDeliverWith(net2.fn, CFG, "YM-1", "", {}), {ok: true, delivered: true, already: true});
  const r = S.SRC_ymDeliverWith(fakeNet([]).fn, Object.assign({}, CFG, {ymKey: ""}), "YM-1", "", {});
  assert.strictEqual(r.ok, false); assert.match(r.error, /YM_API_KEY/);
});
t("SRC_ymOrdersWith: окна, pageToken, только нужные статусы, телефон из /buyer, без ключа — пусто", () => {
  const net = fakeNet([
    [/\/orders\/\d+\/buyer$/, () => ok({status: "OK", result: {phone: "+79990001122", firstName: "Иван", lastName: "Иванов"}})],
    [/GET .*\/orders\?/, url => {
      if (/fromDate=13-11-2026/.test(url) && !/pageToken/.test(url)) return ok({orders: [YM_ORDER, Object.assign({}, YM_ORDER, {id: 2, status: "UNPAID"})], paging: {nextPageToken: "tok 2"}});
      if (/pageToken=tok%202/.test(url)) return ok({orders: [Object.assign({}, YM_ORDER, {id: 3, status: "DELIVERED"}), YM_ORDER], paging: {}});
      return ok({orders: [], paging: {}});
    }],
  ]);
  const r = S.SRC_ymOrdersWith(net.fn, CFG, new Date("2026-12-12T09:00:00Z"));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.configured, true); assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.orders.map(o => o.posting_number), ["YM-55501234", "YM-3"]);
  assert.strictEqual(r.orders[0].customer.phone, "+79990001122");
  assert.strictEqual(r.orders[0].delivery_price, "1900");
  assert.strictEqual(r.orders[1].status, "delivered");
  const list = net.calls.filter(c => /\/orders\?/.test(c.url));
  assert.ok(list.every(c => c.url.startsWith("https://api.partner.market.yandex.ru/v2/campaigns/149354524/orders?") && /limit=50/.test(c.url)));
  assert.strictEqual(net.calls.filter(c => /\/buyer$/.test(c.url)).length, 1, "телефон — только у заказа в работе");
  assert.ok(!JSON.stringify(r).includes("ym-test-key"), "ключ не уходит в ответ");
  // телефон из кеша — /buyer повторно не зовём
  const store = {}, cache = {get: k => store[k] || null, put: (k, v) => { store[k] = v; }};
  const net2 = fakeNet([[/\/buyer$/, () => ok({result: {phone: "+79990001122"}})], [/GET .*\/orders\?/, () => ok({orders: [YM_ORDER], paging: {}})]]);
  S.SRC_ymOrdersWith(net2.fn, CFG, new Date("2026-12-12T09:00:00Z"), {cache});
  const again = S.SRC_ymOrdersWith(net2.fn, CFG, new Date("2026-12-12T09:00:00Z"), {cache});
  assert.strictEqual(net2.calls.filter(c => /\/buyer$/.test(c.url)).length, 1);
  assert.strictEqual(again.orders[0].customer.phone, "+79990001122");
  const none = S.SRC_ymOrdersWith(fakeNet([]).fn, Object.assign({}, CFG, {ymKey: ""}), new Date());
  assert.deepStrictEqual([none.ok, none.configured, none.orders.length], [true, false, 0]);
});
t("SRC_remiListWith: 90 дней, cursor, FBS Рэми прочь, цены; без ключа / ошибка Ozon — пустой список без падения", () => {
  const P = (num, wh) => ({posting_number: num, status: "awaiting_deliver", products: [{offer_id: "R-1", quantity: 1, price: "1000"}], delivery_method: {warehouse_id: wh, warehouse: "W" + wh}});
  const net = fakeNet([
    [/\/v4\/posting\/fbs\/list$/, (u, o) => { const b = JSON.parse(o.payload); return b.cursor ? ok({postings: [P("2-1-1", 77)], has_next: false}) : ok({postings: [P("1-1-1", 5), P("9-9-9", 999)], has_next: true, cursor: "c2"}); }],
    [/\/v5\/product\/info\/prices$/, () => ok({items: [{offer_id: "R-1", price: {price: "1000"}}]})],
  ]);
  const r = S.SRC_remiListWith(net.fn, Object.assign({}, CFG, {remiFbs: "999"}), new Date("2026-12-12T09:00:00Z"));
  assert.deepStrictEqual(r.postings.map(p => p.posting_number), ["1-1-1", "2-1-1"]);
  assert.ok(r.postings.every(p => p._source === "ozon_remi"));
  assert.ok(r.prices["R-1"]);
  assert.strictEqual(net.calls[0].url, "https://api-seller.ozon.ru/v4/posting/fbs/list");
  assert.strictEqual(net.calls[0].headers["Client-Id"], "6346369");
  assert.strictEqual(net.calls[0].body.filter.since, "2026-09-13T09:00:00Z");
  assert.strictEqual(net.calls[1].body.cursor, "c2");
  assert.ok(!JSON.stringify(r).includes("remi-test-key"));
  const none = S.SRC_remiListWith(fakeNet([]).fn, Object.assign({}, CFG, {remiKey: ""}), new Date());
  assert.deepStrictEqual([none.ok, none.configured, none.postings.length], [true, false, 0]);
  const bad = S.SRC_remiListWith(fakeNet([[/list$/, () => ({code: 403, text: "forbidden"})]]).fn, CFG, new Date());
  assert.deepStrictEqual([bad.ok, bad.postings.length], [true, 0]); assert.match(bad.error, /403/);
});
t("SRC_remiProxyWith: только белый список путей Ozon", () => {
  const net = fakeNet([[/./, () => ok({result: [{posting_number: "1-1-1", result: true}]})]]);
  for (const p of ["/v3/posting/fbs/get", "/v4/product/info/attributes", "/v5/product/info/prices", "/v2/fbs/posting/delivered", "/v2/posting/fbs/package-label"])
    assert.ok(S.SRC_remiProxyWith(net.fn, CFG, p, {posting_number: ["1-1-1"]}));
  throwsMsg(() => S.SRC_remiProxyWith(net.fn, CFG, "/v3/finance/transaction/list", {}), /не разрешён/);
  throwsMsg(() => S.SRC_remiProxyWith(net.fn, CFG, "/v1/product/import/prices", {}), /не разрешён/);
  throwsMsg(() => S.SRC_remiProxyWith(net.fn, Object.assign({}, CFG, {remiKey: ""}), "/v3/posting/fbs/get", {}), /REMI_OZON_API_KEY/);
});
t("Sources.gs без секретов: ключи только из свойств скрипта", () => {
  const src = read("apps-script/Sources.gs");
  for (const k of ["REMI_OZON_CLIENT_ID", "REMI_OZON_API_KEY", "REMI_OZON_FBS_WAREHOUSES", "YM_API_KEY", "YM_BUSINESS_ID", "YM_CAMPAIGN_ID"]) assert.ok(src.includes('"' + k + '"'), k);
  assert.match(src, /PropertiesService\.getScriptProperties\(\)/);
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(src), "похоже на ключ Ozon");
  assert.ok(!/(Api-Key|apiKey)["']?\s*[:=]\s*["'][^"']{8,}/.test(src), "ключ в коде");
  assert.ok(!/y0_[A-Za-z0-9_-]{20,}|ACMA:[A-Za-z0-9]/.test(src), "похоже на ключ Маркета");
});

/* ================= Couriers.gs ================= */
t("MC_srcOf / MC_isYm / MC_ymCan / FBS-изоляция / MC_choose для YM-…", () => {
  assert.strictEqual(M.MC_SRC_HEAD, "Источник");
  assert.strictEqual(M.MC_srcOf("", "YM-1", ""), "ym_remi");
  assert.strictEqual(M.MC_srcOf("", "DL-0001", ""), "dealer");
  assert.strictEqual(M.MC_srcOf("", "1-1-1", ""), "ozon_almaly");
  assert.ok(M.MC_isYm("YM-55501234")); assert.ok(!M.MC_isYm("YM-55501234-R"));
  const row = {posting: "YM-1", courier_id: "c2"};
  assert.ok(M.MC_ymCan({role: "admin"}, row));
  assert.ok(M.MC_ymCan({role: "courier", c: {id: "c2"}}, row));
  assert.ok(!M.MC_ymCan({role: "courier", c: {id: "rashad"}}, row));
  assert.ok(!M.MC_ymCan({role: "admin"}, {posting: "1-1-1"}));
  assert.ok(M.MC_isFbs({posting: "1-1-1", comment: "склад " + FBS_WH}));
  assert.ok(!M.MC_isFbs({posting: "YM-1", comment: 'Ozon: {"src":"ym_remi"}', address: "Балашиха"}));
  assert.strictEqual(M.MC_aaKind({posting: "YM-1", status: "Новый", courier: ""}, ""), "ozon", "YM-… — в автораспределение наравне с Ozon");
  assert.strictEqual(M.MC_aaKind({posting: "1-1-1", status: "Новый", comment: FBS_WH}, ""), "", "FBS — никогда");
  const reg = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "x".repeat(30)}], "k".repeat(30), "Рашад");
  const busy = {posting: "1-1-1", status: "Новый", courier_id: "rashad", date: "14.12.2026", address: "Москва, ул. Б, 1", lat: "55.7", lon: "37.6", packs: "10 уп"};
  const pick = M.MC_choose({posting: "YM-1", status: "Новый", date: "14.12.2026", address: "Балашиха, ул. Тестовая, 5", lat: "55.8", lon: "37.95", packs: "2 уп"}, [busy], reg, {today: "12.12.2026"});
  assert.ok(pick && ["rashad", "c2"].includes(pick.cid), "YM-заказ получает курьера по общим правилам");
});

function fakeSheet(head) {
  const data = [head.slice()];
  const rng = (r, c, nr = 1, nc = 1) => ({
    getValues: () => { const o = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((data[r - 1 + i] || [])[c - 1 + j]) ?? ""); o.push(row); } return o; },
    getDisplayValues() { return this.getValues().map(x => x.map(v => String(v))); },
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { while (data.length < r + i) data.push([]); data[r - 1 + i][c - 1 + j] = x; })); return this; },
    setValue(x) { return this.setValues([[x]]); },
    setNumberFormat() { return this; }, setFontWeight() { return this; },
  });
  return {data, getLastRow: () => { let k = data.length; while (k > 1 && !(data[k - 1] || []).some(x => String(x ?? "") !== "")) k--; return k; },
    getLastColumn: () => Math.max(...data.map(r => r.length)), getMaxRows: () => 1000, getRange: (r, c, nr, nc) => rng(r, c, nr, nc)};
}
function env(propsInit, routes) {
  const props = Object.assign({}, propsInit);
  const deliv = fakeSheet(KEYS);
  const net = fakeNet(routes || []);
  const ctx = {
    console: {log() {}, error() {}}, Math, JSON, Number, String, Array, Object, RegExp, Date, Error, isFinite, isNaN, unescape, encodeURIComponent, decodeURIComponent,
    KEYS, STATUSES: ["Новый", "Согласован", "Доставлен", "Отменён"], COURIER_FIELDS: ["date", "status", "courier_comment"], TZ: "Europe/Moscow",
    PAY_KEYS: ["date", "amount", "comment", "id", "created"], CONFIG: {COURIER_KEY: RASHAD},
    role: k => { if (k === ADMIN) return "admin"; throw new Error("no"); },
    sheet: () => deliv, cell: (k, v) => v == null ? "" : v, unq: v => v, now: () => "12.12.2026 10:00",
    setNotice() {}, push: () => 1, subscribe() {},
    PropertiesService: {getScriptProperties: () => ({getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; }})},
    LockService: {getScriptLock: () => ({waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => false})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    UrlFetchApp: {fetch: (url, p) => { const r = net.fn(url, {method: p.method, headers: p.headers, payload: p.payload}); return {getResponseCode: () => r.code, getContentText: () => r.text}; }},
    Utilities: {formatDate: () => "12.12.2026", getUuid: () => "u-" + Math.random().toString(36).slice(2)},
  };
  vm.createContext(ctx);
  vm.runInContext(read("apps-script/Couriers.gs").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  vm.runInContext(read("apps-script/Sources.gs").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  props.COURIERS = JSON.stringify([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: MISHA}]);
  props.AUTO_ASSIGN = props.AUTO_ASSIGN || "off";
  props.DOC_CLEAN_AT = String(Date.now());
  const api = req => plain(vm.runInContext("courierRoute", ctx)(req));
  const addRow = o => {
    const row = Object.assign({sent: "", status: "Новый", courier: "", date: "14.12.2026", address: "Балашиха, ул. А, 1", packs: "2 уп", comment: "", courier_comment: "", lat: "", lon: ""}, o);
    const ext = vm.runInContext("MC_ext_", ctx)(deliv, true);
    const k = deliv.getLastRow() + 1;
    deliv.getRange(k, 1, 1, KEYS.length).setValues([KEYS.map(x => row[x] ?? "")]);
    deliv.getRange(k, ext.cid, 1, 2).setValues([[o.courier_id || "", "1"]]);
  };
  const rowOf = posting => deliv.data.find(r => r[2] === posting);
  return {props, deliv, net, api, addRow, rowOf};
}
const YM_PROPS = {YM_API_KEY: "ym-test-key"};
const EAC_COMMENT = 'Ozon: {"customer":"Иванов Иван","src":"ym_remi","eac_required":true}';

t("лист «Доставки»: служебная колонка «Источник» справа, 19 столбцов COLS не тронуты, list отдаёт source", () => {
  const E = env(YM_PROPS);
  E.addRow({posting: "11111111-0001-1", cb: "ЦБ-1", courier: "Рашад", courier_id: "rashad"});
  E.addRow({posting: "DL-0001", cb: "ЦБ-2", courier: "Михаил", courier_id: "c2", comment: 'Дилер: {"id":"DL-0001"}'});
  E.addRow({posting: "YM-55501234", cb: "ЦБ-3", courier: "Михаил", courier_id: "c2", comment: EAC_COMMENT});
  E.addRow({posting: "22222222-0002-1", cb: "ЦБ-4", courier: "Рашад", courier_id: "rashad", comment: 'Ozon: {"src":"ozon_remi"}'});
  const head = E.deliv.data[0];
  assert.deepStrictEqual(head.slice(0, KEYS.length), KEYS);
  assert.deepStrictEqual(head.slice(KEYS.length), ["ID курьера", "Версия", "Источник"]);
  const rows = E.api({action: "list", key: ADMIN});
  const by = Object.fromEntries(rows.map(r => [r.posting, r.source]));
  assert.deepStrictEqual(by, {"11111111-0001-1": "ozon_almaly", "DL-0001": "dealer", "YM-55501234": "ym_remi", "22222222-0002-1": "ozon_remi"});
});
t("create: source в колонку «Источник»; FBS 1020005035230080 и FBS Рэми — курьеру нельзя; YM-… — автораспределение", () => {
  const E = env(Object.assign({REMI_OZON_FBS_WAREHOUSES: "777"}, YM_PROPS));
  const r = E.api({action: "create", key: ADMIN, data: {posting: "33333333-0003-1", cb: "ЦБ-5", courier_id: "c2", source: "ozon_remi", address: "Москва", comment: ""}});
  assert.strictEqual(r.source, "ozon_remi");
  const srcCol = E.deliv.data[0].indexOf("Источник");
  assert.strictEqual(E.rowOf("33333333-0003-1")[srcCol], "ozon_remi");
  throwsMsg(() => E.api({action: "create", key: ADMIN, data: {posting: "44444444-0004-1", cb: "ЦБ-6", comment: "склад " + FBS_WH}}), /FBS/);
  throwsMsg(() => E.api({action: "create", key: ADMIN, data: {posting: "55555555-0005-1", cb: "ЦБ-7", source: "ozon_remi", warehouse_id: "777"}}), /FBS-склад «Рэми Керамик»/);
  const y = E.api({action: "create", key: ADMIN, data: {posting: "YM-55501234", cb: "ЦБ-8", courier_id: "auto", address: "Балашиха, ул. Тестовая, 5", lat: "55.8", lon: "37.95",
    delivery: "1900", comment: EAC_COMMENT, date: "14.12.2026"}});
  assert.strictEqual(y.source, "ym_remi");
  assert.ok(["rashad", "c2"].includes(y.courier_id));
  assert.strictEqual(E.rowOf("YM-55501234")[srcCol], "ym_remi");
  assert.strictEqual(String(E.rowOf("YM-55501234")[KEYS.indexOf("delivery")]), "1900", "оплата курьеру — deliveryTotal из ЯМ");
});
t("update «Доставлен» по YM-…: нужен ЕАС — без кода строка не меняется и Маркет не трогаем", () => {
  const E = env(YM_PROPS, [[/PUT .*\/verifyEac$/, () => ok({result: {verificationResult: "ACCEPTED"}})], [/PUT .*\/status$/, () => ok({order: {status: "DELIVERED"}})]]);
  E.addRow({posting: "YM-55501234", cb: "ЦБ-3", courier: "Михаил", courier_id: "c2", status: "Согласован", comment: EAC_COMMENT});
  throwsMsg(() => E.api({action: "update", key: MISHA, posting: "YM-55501234", data: {status: "Доставлен"}}), /^EAC_REQUIRED: Нужен код получения ЯМ \(ЕАС\)/);
  assert.strictEqual(E.rowOf("YM-55501234")[KEYS.indexOf("status")], "Согласован");
  assert.strictEqual(E.net.calls.length, 0);
  const out = E.api({action: "update", key: MISHA, posting: "YM-55501234", data: {status: "Доставлен", eac_code: "4821"}});
  assert.strictEqual(out.status, "Доставлен");
  assert.strictEqual(out.ym_delivered, true);
  assert.strictEqual(out.ym_eac_required, false);
  assert.deepStrictEqual(E.net.calls.map(c => c.method + " " + c.url.replace(/^.*\/campaigns\//, "")), ["put 149354524/orders/55501234/verifyEac", "put 149354524/orders/55501234/status"]);
  assert.deepStrictEqual(E.net.calls[0].body, {code: "4821"});
  assert.deepStrictEqual(E.net.calls[1].body, {order: {status: "DELIVERED"}});
  assert.strictEqual(E.rowOf("YM-55501234")[KEYS.indexOf("status")], "Доставлен");
});
t("update «Доставлен» по YM-…: неверный код — ошибка, строка не меняется", () => {
  const E = env(YM_PROPS, [[/PUT .*\/verifyEac$/, () => ok({result: {verificationResult: "REJECTED", attemptsLeft: 1}})]]);
  E.addRow({posting: "YM-55501234", cb: "ЦБ-3", courier: "Михаил", courier_id: "c2", status: "Согласован", comment: EAC_COMMENT});
  throwsMsg(() => E.api({action: "update", key: MISHA, posting: "YM-55501234", data: {status: "Доставлен", eac_code: "1"}}), /^EAC_REQUIRED: Неверный код получения ЯМ/);
  assert.strictEqual(E.rowOf("YM-55501234")[KEYS.indexOf("status")], "Согласован");
});
t("update менеджером без ЕАС: сразу DELIVERED; ym_synced — Маркет не дёргаем; ошибка ЯМ — в ответе; Ozon в Маркет не ходит", () => {
  const E = env(YM_PROPS, [[/PUT .*\/status$/, () => ok({order: {status: "DELIVERED"}})]]);
  E.addRow({posting: "YM-1", cb: "ЦБ-1", courier: "Рашад", courier_id: "rashad", status: "Согласован", comment: 'Ozon: {"src":"ym_remi"}'});
  E.addRow({posting: "YM-2", cb: "ЦБ-2", courier: "Рашад", courier_id: "rashad", status: "Согласован"});
  const a = E.api({action: "update", key: ADMIN, posting: "YM-1", data: {status: "Доставлен"}});
  assert.strictEqual(a.ym_delivered, true);
  assert.strictEqual(E.net.calls.length, 1);
  const b = E.api({action: "update", key: ADMIN, posting: "YM-2", data: {status: "Доставлен", ym_synced: true}});
  assert.strictEqual(b.status, "Доставлен"); assert.strictEqual(b.ym_delivered, undefined);
  assert.strictEqual(E.net.calls.length, 1);
  const E2 = env({});
  E2.addRow({posting: "YM-3", cb: "ЦБ-3", courier: "Рашад", courier_id: "rashad", status: "Согласован"});
  const c = E2.api({action: "update", key: ADMIN, posting: "YM-3", data: {status: "Доставлен"}});
  assert.strictEqual(c.status, "Доставлен"); assert.strictEqual(c.ym_delivered, false); assert.match(c.ym_error, /YM_API_KEY/);
  const E3 = env(YM_PROPS);
  E3.addRow({posting: "11111111-0001-1", cb: "ЦБ-9", courier: "Рашад", courier_id: "rashad", status: "Согласован"});
  const d = E3.api({action: "update", key: ADMIN, posting: "11111111-0001-1", data: {status: "Доставлен"}});
  assert.strictEqual(d.ym_delivered, undefined); assert.strictEqual(E3.net.calls.length, 0);
});
t("права: sources_meta / remi_ozon_* / ym_orders — только менеджер; ym_deliver — менеджер или свой курьер", () => {
  const E = env(Object.assign({REMI_OZON_CLIENT_ID: "6346369", REMI_OZON_API_KEY: "remi-test-key"}, YM_PROPS), [[/PUT .*\/status$/, () => ok({order: {status: "DELIVERED"}})]]);
  E.addRow({posting: "YM-1", cb: "ЦБ-1", courier: "Михаил", courier_id: "c2", status: "Доставлен"});
  for (const a of ["sources_meta", "remi_ozon_list", "remi_ozon_proxy", "ym_orders"]) throwsMsg(() => E.api({action: a, key: MISHA}), /Нет доступа/);
  throwsMsg(() => E.api({action: "ym_deliver", key: RASHAD, posting: "YM-1"}), /Нет доступа/);
  assert.deepStrictEqual(E.api({action: "ym_deliver", key: MISHA, posting: "YM-1"}), {ok: true, delivered: true});
  assert.deepStrictEqual(E.api({action: "ym_deliver", key: ADMIN, posting: "YM-1"}), {ok: true, delivered: true});
  throwsMsg(() => E.api({action: "ym_deliver", key: ADMIN, posting: "11111111-0001-1"}), /не заказ Яндекс Маркета/);
  throwsMsg(() => E.api({action: "remi_ozon_proxy", key: ADMIN, path: "/v3/finance/transaction/list", payload: {}}), /не разрешён/);
  const meta = E.api({action: "sources_meta", key: ADMIN});
  assert.deepStrictEqual(meta.sources.map(s => s.id), ["ozon_almaly", "ozon_remi", "ym_remi", "dealer"]);
  assert.deepStrictEqual([meta.ozon_remi.configured, meta.ozon_remi.client_id, meta.ym_remi.configured, meta.ym_remi.business_id, meta.ym_remi.campaign_id],
    [true, "6346369", true, "216829992", "149354524"]);
  assert.ok(!/remi-test-key|ym-test-key/.test(JSON.stringify(meta)), "ключи не уходят на страницу");
  const E2 = env({});
  assert.deepStrictEqual(E2.api({action: "remi_ozon_list", key: ADMIN}).postings, []);
  assert.deepStrictEqual(E2.api({action: "ym_orders", key: ADMIN}).orders, []);
});
t("курьер не видит FBS 1020005035230080, YM-… видит", () => {
  const E = env(YM_PROPS);
  E.addRow({posting: "66666666-0006-1", cb: "ЦБ-1", courier: "Михаил", courier_id: "c2", comment: "склад " + FBS_WH});
  E.addRow({posting: "YM-7", cb: "ЦБ-2", courier: "Михаил", courier_id: "c2"});
  const list = E.api({action: "list", key: MISHA});
  assert.deepStrictEqual(list.map(r => r.posting), ["YM-7"]);
  assert.strictEqual(list[0].source, "ym_remi");
});

/* ================= config.js ================= */
const front = {console, setTimeout, clearTimeout, URLSearchParams, Intl, Date};
vm.createContext(front);
vm.runInContext(read("config.js"), front);
t("config.js: sourceMeta, sourceBadge, deliveryComment с src и eac_required", () => {
  const m = id => vm.runInContext("sourceMeta", front)(id.s, id.p, id.c);
  assert.deepStrictEqual(plain(m({s: "", p: "1-1-1"})), {id: "ozon_almaly", label: "Алмалы Ozon", short: "Алмалы", cls: "oz"});
  assert.deepStrictEqual(plain(m({s: "ozon_remi", p: "1-1-1"})), {id: "ozon_remi", label: "Рэми Ozon", short: "Рэми", cls: "remi"});
  assert.deepStrictEqual(plain(m({s: "", p: "YM-1"})), {id: "ym_remi", label: "Яндекс Маркет", short: "ЯМ", cls: "ym"});
  assert.deepStrictEqual(plain(m({s: "", p: "DL-0001"})), {id: "dealer", label: "Дилер", short: "Дилер", cls: "dl"});
  assert.strictEqual(m({s: "", p: "1-1-1", c: 'Ozon: {"src":"ozon_remi"}'}).id, "ozon_remi");
  assert.strictEqual(vm.runInContext("sourceMeta", front)({source: "ozon_remi", posting: "1-1-1"}).id, "ozon_remi");
  assert.match(vm.runInContext("sourceBadge", front)("ym_remi"), /class="src-b s-ym"[^>]*>Яндекс Маркет</);
  assert.deepStrictEqual(Array.from(vm.runInContext("SOURCE_FILTERS", front)), ["ozon_almaly", "ozon_remi", "ym_remi"]);
  const dc = vm.runInContext("deliveryComment", front), dd = vm.runInContext("deliveryDetails", front);
  const c = dc({note: "звонить", ozon: {customer: "Иван"}, src: "ym_remi", eac_required: true});
  assert.deepStrictEqual(plain(dd(c).ozon), {customer: "Иван", src: "ym_remi", eac_required: true});
  assert.ok(!dc({note: "x"}).includes("Ozon:"), "без данных Ozon и src — строки нет");
  assert.strictEqual(vm.runInContext("isYmPosting", front)("YM-123-R"), true);
});
(async () => {
  await at("config.js: sheetApi помечает EAC_REQUIRED (err.eac_required, текст без метки)", async () => {
    front.fetch = async () => ({json: async () => ({ok: false, error: "EAC_REQUIRED: Нужен код получения ЯМ (ЕАС)"})});
    await assert.rejects(vm.runInContext("sheetApi", front)({action: "update"}), err => err.eac_required === true && err.message === "Нужен код получения ЯМ (ЕАС)");
    front.fetch = async () => ({json: async () => ({ok: false, error: "Нет доступа"})});
    await assert.rejects(vm.runInContext("sheetApi", front)({action: "update"}), err => !err.eac_required && err.message === "Нет доступа");
  });

  /* ================= index.html ================= */
  const idx = read("index.html");
  await at("index.html: ozonFor — Рэми через remi_ozon_proxy, ЯМ из загруженного заказа, Алмалы — свой ключ", async () => {
    const block = idx.slice(idx.indexOf("let SRC_OF = {}"), idx.indexOf("async function getPosting("));
    const ctx = {console, setTimeout, clearTimeout, URLSearchParams, Intl, Date, calls: [], DELIV: {}, ADMIN: () => "ADM", SCRIPT_URL: "x", ozStatus: p => p.status};
    vm.createContext(ctx);
    vm.runInContext(read("config.js"), ctx);
    vm.runInContext("var ORDERS = [];", ctx);
    vm.runInContext("sheetApi = undefined", ctx);
    ctx.sheetApi = async p => { ctx.calls.push(["sheet", p.action, p.path || ""]); if (p.action === "remi_ozon_list") return {ok: true, configured: true, postings: [{posting_number: "7-7-7", status: "awaiting_deliver", products: []}], prices: {}}; if (p.action === "ym_orders") return {ok: true, configured: false, orders: []}; return {result: {}}; };
    ctx.ozon = async path => { ctx.calls.push(["ozon", path]); return {result: {}}; };
    vm.runInContext(block, ctx);
    const extra = await vm.runInContext("loadExtraSources", ctx)(false);
    assert.deepStrictEqual(plain(extra.postings.map(p => [p.posting_number, p._source])), [["7-7-7", "ozon_remi"]]);
    vm.runInContext("ORDERS = [{posting_number: 'YM-9', _source: 'ym_remi', customer: {phone: '+79990001122'}}, {posting_number: '1-1-1'}]", ctx);
    const ozonFor = vm.runInContext("ozonFor", ctx);
    await ozonFor("7-7-7", "/v3/posting/fbs/get", {posting_number: "7-7-7"});
    await ozonFor("1-1-1", "/v3/posting/fbs/get", {posting_number: "1-1-1"});
    const ym = await ozonFor("YM-9", "/v3/posting/fbs/get", {posting_number: "YM-9"});
    assert.strictEqual(ym.result.customer.phone, "+79990001122");
    assert.deepStrictEqual(Array.from((await ozonFor("YM-9", "/v5/product/info/prices", {})).items), []);
    await assert.rejects(ozonFor("YM-9", "/v2/fbs/posting/delivered", {}), /через таблицу/);
    assert.deepStrictEqual(ctx.calls.slice(2).map(x => Array.from(x)), [["sheet", "remi_ozon_proxy", "/v3/posting/fbs/get"], ["ozon", "/v3/posting/fbs/get"]]);
    ctx.sheetApi = async () => { throw new Error("Неизвестное действие"); };
    const none = await vm.runInContext("loadExtraSources", ctx)(false);
    assert.strictEqual(none.postings.length, 0);
  });
  t("index.html: загрузка, фильтр «Магазин», бейджи, отправка курьеру с source и ЕАС", () => {
    for (const s of ['action: "remi_ozon_list"', 'action: "ym_orders"', 'action: "remi_ozon_proxy"', 'action: "ym_deliver"', "loadExtraSources(silent === true)",
      'data-sf="${id}"', '["all", "Все"', "SOURCE_FILTERS.map", "srcBar(stores) + courierBar(\"oz\", rows)", "${srcBadgeOf(p)}", "eac_code: code",
      "source, warehouse_id", "src: courierInfo || source !== \"ozon_almaly\" ? source : \"\", eac_required", "ym_synced: true", "markDeliveredYm(posting, order)",
      "Код получения Яндекс Маркета (ЕАС)"]) assert.ok(idx.includes(s), s);
    assert.strictEqual((idx.match(/\$\{srcBadgeOf\(p\)\}/g) || []).length, 2, "бейдж на карточке и в шторке");
    assert.ok(!/\.filter\(cfPass\)/.test(idx.slice(idx.indexOf("function drawOrders("), idx.indexOf("const fbsLink"))), "фильтр магазина применяется к спискам");
    assert.ok(!/REMI_OZON_API_KEY|remi_key|store\.get\("remi/.test(idx), "ключ Рэми не хранится в браузере");
  });
  t("manager.css / style.css: бейдж не растягивает экран, чипы магазина переносятся", () => {
    const mc = read("manager.css"), sc = read("style.css");
    assert.match(mc, /\.src-b\{[^}]*max-width:100%[^}]*text-overflow:ellipsis/);
    assert.match(mc, /\.o-srcbar \.sf-chips\{flex-wrap:wrap;overflow:visible/);
    assert.match(sc, /\.src\.remi\{/); assert.match(sc, /\.src\.ym\{/);
    assert.match(sc, /\.ym-eac-card\{[^}]*max-width:420px[^}]*min-width:0/);
  });

  /* ================= courier.html ================= */
  const cr = read("courier.html");
  t("courier.html: бейдж магазина без денег и без GPS, модалка кода ЕАС, eac_code в update", () => {
    const part = cr.slice(cr.indexOf("// Бейдж магазина"), cr.indexOf("function cashBlock("));
    assert.ok(part.includes("sourceMeta(r && r.source"));
    assert.ok(part.includes("Код получения Яндекс Маркета (ЕАС)"));
    assert.ok(part.includes("eac_code: code"));
    assert.ok(!/gps|геопоз|трекинг|местополож|отслеж/i.test(part), "ни слова про геопозицию");
    assert.ok(!/\bGPS\b/.test(cr), "в курьерском приложении нет текста GPS");
    assert.ok(!/delivery_price|payout|deliveryTotal|financial/i.test(part), "без финансов магазина");
    assert.ok(cr.includes("if (err && err.eac_required) { askEac(posting, data, el, err.message); return false; }"), "ЕАС не уходит в офлайн-очередь");
    assert.ok(cr.includes('if (data.status === "Доставлен" && !data.eac_code && ymEacNeed(row0)'));
    const ctx = {console, Intl, Date};
    vm.createContext(ctx);
    vm.runInContext(read("config.js"), ctx);
    vm.runInContext(cr.match(/^const e = .*;$/m)[0], ctx);
    vm.runInContext(cr.slice(cr.indexOf("function srcTag("), cr.indexOf("const ymEacNeed")), ctx);
    const tag = vm.runInContext("srcTag", ctx);
    assert.strictEqual(tag({posting: "YM-1"}), '<span class="src ym">Яндекс Маркет</span>');
    assert.strictEqual(tag({posting: "1-1-1", source: "ozon_remi"}), '<span class="src remi">Рэми Ozon</span>');
    assert.strictEqual(tag({posting: "1-1-1"}), '<span class="src oz">Алмалы Ozon</span>');
    assert.strictEqual(tag({posting: "DL-0001"}), '<span class="src dl">Дилер</span>');
  });
  t("кеш: sw.js v67-courier-filters и новые ?v=", () => {
    const sw = read("sw.js");
    assert.match(sw, /SW_VERSION = "v67-courier-filters"/);
    assert.match(sw, /config\.js\?v=56/);
    for (const s of ["config.js?v=56", "style.css?v=58", "manager.css?v=19"]) assert.ok(idx.includes(s), s);
    for (const s of ["config.js?v=56", "style.css?v=58"]) assert.ok(cr.includes(s), s);
  });
  console.log("test-sources: ok (" + n + " проверок)");
})().catch(err => { console.error(err); process.exit(1); });
