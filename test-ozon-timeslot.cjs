// Тест apps-script/OzonTimeslot.gs и разбора «Дата в Ozon» в config.js. Реальных запросов в Ozon нет: UrlFetchApp — заглушка.
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const SRC = fs.readFileSync(__dirname + "/apps-script/OzonTimeslot.gs", "utf8");
const WH = "1020005023272100";

function env(o) {
  const calls = [];
  const rows = o.rows || [{posting: "111-222-1", status: "Согласован", address: "Мытищи", unload: "Лифт"}];
  const ctx = {
    console, JSON, Date, Math, String, Number, Error, Object, RegExp,
    PropertiesService: {getScriptProperties: () => ({getProperty: k => (o.props || {OZON_CLIENT_ID: "1", OZON_API_KEY: "k"})[k] || null})},
    Utilities: {formatDate: (d, tz, fmt) => {
      const x = new Date(d.getTime() + 3 * 3600e3), p = n => String(n).padStart(2, "0");
      return fmt.replace("yyyy", x.getUTCFullYear()).replace("MM", p(x.getUTCMonth() + 1)).replace("dd", p(x.getUTCDate()))
        .replace("HH", p(x.getUTCHours())).replace("mm", p(x.getUTCMinutes()));
    }},
    listRows: () => rows,
    UrlFetchApp: {fetch: (url, opt) => {
      const path = url.replace("https://api-seller.ozon.ru", ""), body = JSON.parse(opt.payload);
      calls.push({path, body, headers: opt.headers});
      const h = (o.http || {})[path] || {};
      return {getResponseCode: () => h.code || 200, getContentText: () => JSON.stringify(h.data || {})};
    }},
  };
  vm.createContext(ctx); vm.runInContext(SRC, ctx);
  return {ctx, calls};
}
const posting = (wh, b, e) => ({code: 200, data: {result: {status: "delivering", delivery_method: {warehouse_id: wh}, analytics_data: {delivery_date_begin: b, delivery_date_end: e}}}});
const restr = (b, e, n) => ({code: 200, data: {delivery_interval: {begin: b, end: e}, remaining_changes_count: n}});
const base = n => ({
  "/v3/posting/fbs/get": posting(WH, "2026-12-04T09:00:00Z", "2026-12-04T11:00:00Z"),
  "/v1/posting/fbs/timeslot/change-restrictions": restr("2026-12-05T00:00:00Z", "2026-12-12T00:00:00Z", n),
  "/v1/posting/fbs/timeslot/set": {code: 200, data: {result: true}},
});
const sets = c => c.filter(x => x.path.endsWith("/set"));
const fails = (fn, re) => assert.throws(fn, e => re.test(e.message), String(re));

// 1. ozon_slots: даты и остаток
{
  const {ctx, calls} = env({http: base(2)});
  const r = ctx.otSlots("111-222-1");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), {from: "2026-12-05", to: "2026-12-12", remaining: 2, current: "2026-12-04", currentSlot: "12:00–14:00"});
  assert.strictEqual(sets(calls).length, 0, "ozon_slots ничего не меняет");
}
// 2. успешный перенос с интервалом: МСК → UTC, один вызов set
{
  const {ctx, calls} = env({http: base(2)});
  const r = ctx.otSetDate("111-222-1", "2026-12-06", "14:00–16:00");
  assert.strictEqual(r.changed, true); assert.strictEqual(r.remaining, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sets(calls)[0].body)), {posting_number: "111-222-1", new_timeslot: {from: "2026-12-06T11:00:00.000Z", to: "2026-12-06T13:00:00.000Z"}});
  assert.strictEqual(sets(calls)[0].headers["Client-Id"], "1");
}
// 3. без интервала — весь день по Москве
{
  const {ctx, calls} = env({http: base(1)});
  ctx.otSetDate("111-222-1", "2026-12-07", "");
  const b = sets(calls)[0].body.new_timeslot;
  assert.strictEqual(b.from, "2026-12-06T21:00:00.000Z"); assert.strictEqual(b.to, "2026-12-07T20:59:00.000Z");
}
// 4. лимит исчерпан — set не вызывается
{
  const {ctx, calls} = env({http: base(0)});
  fails(() => ctx.otSetDate("111-222-1", "2026-12-06", ""), /лимит/);
  assert.strictEqual(sets(calls).length, 0);
}
// 5. дата вне окна Ozon — отказ без set
{
  const {ctx, calls} = env({http: base(2)});
  fails(() => ctx.otSetDate("111-222-1", "2026-12-20", ""), /только на даты с 05\.12\.2026 по 12\.12\.2026/);
  fails(() => ctx.otSetDate("111-222-1", "2026-12-04", ""), /только на даты/);
  assert.strictEqual(sets(calls).length, 0);
}
// 6. уже стоит эта дата и интервал — перенос не тратим
{
  const h = base(2); h["/v1/posting/fbs/timeslot/change-restrictions"] = restr("2026-12-01T00:00:00Z", "2026-12-12T00:00:00Z", 2);
  const {ctx, calls} = env({http: h});
  const r = ctx.otSetDate("111-222-1", "2026-12-04", "12:00–14:00");
  assert.strictEqual(r.unchanged, true); assert.strictEqual(sets(calls).length, 0);
}
// 7. чужой склад (FBS) — отказ, restrictions и set не вызываются
{
  const h = base(2); h["/v3/posting/fbs/get"] = posting("1020005035230080", "", "");
  const {ctx, calls} = env({http: h});
  fails(() => ctx.otSetDate("111-222-1", "2026-12-06", ""), /не со склада rFBS/);
  fails(() => ctx.otSlots("111-222-1"), /не со склада rFBS/);
  assert.strictEqual(calls.filter(x => !x.path.endsWith("/get")).length, 0);
}
// 8. строки листа: нет в таблице, ППЗ, возврат, доставлен, отменён, кривой номер — до Ozon не доходим
{
  for (const [row, re] of [[{posting: "111-222-1", status: "Доставлен", address: "X"}, /уже доставлен/], [{posting: "111-222-1", status: "Отменён", address: "X"}, /уже отменён/],
    [{posting: "111-222-1", status: "Новый", address: "Реутов ППЗ"}, /FBS/]]) {
    const {ctx, calls} = env({rows: [row], http: base(2)});
    fails(() => ctx.otSetDate("111-222-1", "2026-12-06", ""), re); assert.strictEqual(calls.length, 0);
  }
  const {ctx, calls} = env({http: base(2)});
  fails(() => ctx.otSetDate("999-999-1", "2026-12-06", ""), /не найден/);
  fails(() => ctx.otSetDate("111-222-1-R", "2026-12-06", ""), /Некорректный номер/);
  assert.strictEqual(calls.length, 0);
}
// 9. ошибки Ozon — русские тексты, не молчим
{
  for (const [code, data, re] of [[403, {message: "Access denied"}, /нет прав/], [429, {}, /подождать/], [500, {}, /не отвечает/], [400, {code: 3, message: "HAS_INCORRECT_STATUS"}, /нельзя менять дату/]]) {
    const h = base(2); h["/v1/posting/fbs/timeslot/set"] = {code, data};
    const {ctx} = env({http: h});
    fails(() => ctx.otSetDate("111-222-1", "2026-12-06", ""), re);
  }
  const h = base(2); h["/v1/posting/fbs/timeslot/set"] = {code: 200, data: {result: false}};
  fails(() => env({http: h}).ctx.otSetDate("111-222-1", "2026-12-06", ""), /не принял/);
  fails(() => env({props: {}}).ctx.otSlots("111-222-1"), /не заданы ключи Ozon/);
}
// 10. Ключ записи приоритетнее ключа чтения
{
  const {ctx, calls} = env({props: {OZON_CLIENT_ID: "1", OZON_API_KEY: "ro", OZON_WRITE_API_KEY: "rw"}, http: base(2)});
  ctx.otSlots("111-222-1"); assert.strictEqual(calls[0].headers["Api-Key"], "rw");
}
// 11. config.js: «Дата в Ozon» переживает цикл курьерского комментария и не попадает в текст
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + "/config.js", "utf8"), ctx);
  const c = ctx.courierComment({text: "привет", agreed: {who: "клиент", at: "04.12 10:15", slot: "12:00–14:00"}, ozdate: {date: "05.12.2026"}});
  assert.ok(c.includes("Дата в Ozon: 05.12.2026"));
  const n = ctx.courierNotes(c);
  assert.strictEqual(n.ozdate.date, "05.12.2026"); assert.strictEqual(n.text, "привет"); assert.strictEqual(n.agreed.who, "клиент");
  assert.strictEqual(ctx.courierComment({...n}), c);
  assert.strictEqual(ctx.courierNotes("Дата в Ozon: плохо").ozdate, null);
}
console.log("ok test-ozon-timeslot");
