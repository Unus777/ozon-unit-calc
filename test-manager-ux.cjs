// Объединение PR #7 + «Назначить дату» у дилеров, геопозиция курьеров у менеджера, «Согласовал» на карточках курьера.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = f => fs.readFileSync(__dirname + "/" + f, "utf8");
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAIL: " + name); throw e; } };

const ctx = {};
vm.createContext(ctx);
vm.runInContext(read("config.js"), ctx);
vm.runInContext(read("fbs.js"), ctx);
const NOW = Date.parse("2026-12-12T11:05:00Z");  // 14:05 МСК

(async () => {
  // ---------- геопозиция у менеджера: коротко «N мин назад» ----------
  await t("geoFresh: только возраст, цвета по свежести", () => {
    const f5 = ctx.geoFresh({ts: NOW - 5 * 60e3}, NOW);
    assert.equal(f5.stamp, "5 мин назад");
    assert.equal(f5.short, "5 мин назад");
    assert.equal(f5.level, "fresh");
    assert.equal(ctx.geoFresh({ts: NOW}, NOW).stamp, "только что");
    assert.equal(ctx.geoFresh({ts: NOW - 10 * 60e3}, NOW).level, "fresh");
    assert.equal(ctx.geoFresh({ts: NOW - 11 * 60e3}, NOW).level, "stale");
    assert.equal(ctx.geoFresh({ts: NOW - 60 * 60e3}, NOW).level, "stale");
    const old = ctx.geoFresh({ts: NOW - 95 * 60e3}, NOW);
    assert.equal(old.level, "old");
    assert.match(old.stamp, /^1 ч 35 мин назад$/);
    assert.equal(ctx.geoFresh({ts: NOW - 3 * 864e5}, NOW).age, "3 дн назад");
    const none = ctx.geoFresh(null, NOW);
    assert.equal(none.level, "none");
    assert.equal(none.stamp, "нет GPS");
    assert.equal(none.short, "нет GPS");
    assert.match(ctx.geoDotHtml("stale"), /gf-dot gf-stale/);
  });
  await t("courierActivity: на месте / в пути / счётчики остановок", () => {
    const list = [{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил"}];
    const today = "12.12.2026";
    const base = {status: "Согласован", courier_id: "rashad", courier: "Рашад"};
    const rows = [
      {...base, posting: "A", cb: "ЦБ-1", date: today, address: "Россия, 143900, Московская область, Балашиха, ул. Ленина, 5", courier_comment: ""},
      {...base, posting: "B", cb: "ЦБ-2", date: "", address: "Москва, Тверская, 1", courier_comment: ""},
      {...base, posting: "C", cb: "ЦБ-3", date: "13.12.2026", address: "Москва, Арбат, 2", courier_comment: ""},
      {...base, posting: "D", cb: "ЦБ-4", date: today, status: "Доставлен", address: "x", courier_comment: ""},
      {status: "Новый", courier_id: "c2", courier: "Михаил", posting: "E", cb: "ЦБ-5", date: today, address: "Химки, Ленинградская, 9", courier_comment: ""},
    ];
    const idle = ctx.courierActivity(rows, "rashad", list, today);
    assert.equal(idle.kind, "stops");
    assert.equal(idle.todayN, 1); assert.equal(idle.undatedN, 1); assert.equal(idle.total, 3);
    assert.match(idle.text, /Остановки: сегодня 1 · без даты 1 · всего 3/);
    // «В пути»
    const way = rows.map(r => r.posting === "A" ? {...r, courier_comment: ctx.courierComment({enroute: {at: "12.12 13:50"}})} : r);
    const w = ctx.courierActivity(way, "rashad", list, today);
    assert.equal(w.kind, "enroute"); assert.equal(w.text, "В пути к ул. Ленина, 5"); assert.equal(w.short, "в пути");
    // «На месте» приоритетнее «в пути»
    const here = way.map(r => r.posting === "B" ? {...r, courier_comment: ctx.courierComment({enroute: {at: "12.12 13:10"}, onsite: {at: "12.12 13:55"}})} : r);
    const h = ctx.courierActivity(here, "rashad", list, today);
    assert.equal(h.kind, "onsite"); assert.match(h.text, /^На месте у Москва, Тверская, 1$|^На месте у /);
    // у второго курьера свои заказы; без заказов — «Нет активных заказов»
    assert.equal(ctx.courierActivity(rows, "c2", list, today).total, 1);
    const free = ctx.courierActivity([], "c2", list, today);
    assert.equal(free.kind, "idle"); assert.equal(free.text, "Нет активных заказов");
  });
  await t("менеджер: метки на карте, чипах и карточке курьера", () => {
    const idx = read("index.html"), cs = read("couriers.js");
    assert.match(idx, /geoFresh\(l, now\)/);
    assert.match(idx, /courierActivity\(rows, c\.id, list, today\)/);
    assert.match(idx, /class="m-rchip gf-\$\{fr\.level\}/);
    assert.match(idx, /fr\.stamp/);
    assert.match(idx, /rashad-m cc gf-/);
    assert.match(idx, /fr\.age/);
    assert.match(cs, /geoFresh\(latest, Date\.now\(\)\)/);
    assert.match(cs, /courierActivity\(/);
    // Счётчики соответствуют выбранной вкладке.
    assert.match(cs, /aria-label="Курьер"/);
    assert.ok(cs.includes('Все<em>${rows.length}</em>'));
    assert.match(idx, /Остановки у \$\{who\}: сегодня/);
    assert.match(read("config.js"), /delivery_default: "Стандартная доставка"/);
    const css = read("manager.css");
    for (const c of [".gf-dot.gf-fresh", ".gf-dot.gf-stale", ".rashad-m.gf-stale .rm-tag", ".rashad-m.gf-old .rm-tag"]) assert.ok(css.includes(c), c);
  });
  await t("курьерское приложение без текстов про отслеживание", () => {
    const cr = read("courier.html");
    assert.doesNotMatch(cr, /GPS|трекинг|отслеж|Геопозиция: |geoFresh|courierActivity|geoSeenText|менеджер[а-я]* вид|владелец видит, где/i);
    assert.doesNotMatch(cr, /Где вы на смене|Местоположение передаётся/);
    assert.doesNotMatch(cr, /gf-dot|gf-fresh|gf-stale/);
  });

  // ---------- «Согласовал» / «Изменить» на карточке заказа и на карте, накладная и главный шаг ----------
  await t("курьер: «Согласовал» на карточке и на карте, главный шаг, «Открыть накладную»", () => {
    const cr = read("courier.html");
    const card = cr.slice(cr.indexOf("function card("), cr.indexOf("// «Согласовал доставку»"));
    assert.match(card, /btn-agree" data-agree=/);
    assert.match(card, /data-agree=.*aria-label="Изменить согласование"/);
    assert.match(card, /btn-agree.*Согласовал доставку/);
    assert.match(card, /nextDeliveryAction\(r\)/);
    assert.match(card, /docBtnHtml\(r, "ghost btn-doc"\)/);
    assert.match(card, /rd-pair/);
    assert.match(card, /btn-route/);
    const mc = cr.slice(cr.indexOf("function mcardHtml("), cr.indexOf("function stopHtml("));
    assert.match(mc, /const agreeBtn = .*data-agree=.*"Изменить" : "Согласовал"/);
    assert.match(mc, /<div class="mc-a2">\$\{agreeBtn\}\$\{nextDeliveryAction\(r\)\}<\/div>/);
    assert.match(mc, /docBtnHtml\(r, "ghost mc-doc"\)/);
    // «Согласовал» остаётся и в строках списка/«…»-меню, а «Доставлено»-кнопки без шага нет
    assert.doesNotMatch(card + mc, /data-done=/);
    for (const l of ["Принять заказ", "Я выехал", "Я на месте", "Подтвердить вручение"]) assert.ok(cr.includes(l), l);
    assert.match(cr, /<span class="crow-act">.*crow-doc/);  // 📄 в свёрнутой строке
    assert.match(cr, /docBtnHtml\(r, "ghost full doc-done"\)/);  // и у доставленных
    for (const c of [".docv", ".rd-pair", ".btn-doc", ".mc-doc"]) assert.ok(read("style.css").includes(c), c);
    assert.ok(read("manager.css").includes(".m-doc"));
  });
  await t("номера ЦБ / УУЦБ + защита от двойного клика сохранены", () => {
    const idx = read("index.html");
    const save = idx.slice(idx.indexOf("async function saveEditCbModal"), idx.indexOf("async function commitFbsCb"));
    assert.match(save, /normalizeCb\(raw\)/);
    assert.match(save, /\$\("modal-cb-save"\)\.disabled\) return/);
    assert.match(save, /Номер не сохранён/);
    assert.doesNotMatch(save, /closeEditCbModal\(\);\s*\n\s*if \(order && isFbs/);
    assert.match(idx, /Номер документа 1С \(ЦБ или УУЦБ\)/);
    assert.equal(ctx.normalizeCb("975"), "ЦБ-975");
    assert.equal(ctx.normalizeCb("ууцб-000123"), "УУЦБ-000123");
    assert.match(idx, /canScheduleDate/);
  });

  // ---------- «Назначить дату» у дилерских заказов ----------
  await t("дилеры: быстрый «Назначить дату»", async () => {
    const src = read("dealers.js");
    const code = src.slice(src.indexOf("const dlCanQuickDate"), src.indexOf("function dlCard("));
    assert.ok(code.length > 200);
    assert.match(src, /data-dquick="\$\{e\(r\.posting\)\}"/);
    assert.match(src, /form\[data-dlquick\]/);
    assert.match(src, /dlQuickDateSubmit\(f\)/);
    const calls = [], sheet = {innerHTML: "", querySelector: () => ({focus() {}})};
    const toasts = [], put = [], pushes = [];
    const box = Object.assign(Object.create(null), {
      SCRIPT_URL: "https://x", DKEY: () => "k", ADMIN: () => "adm",
      dlActive: r => r.status === "Новый" || r.status === "Согласован",
      dlDay: () => "12.12.2026", dlIso: d => d.split(".").reverse().join("-"), dlFromIso: d => d ? d.split("-").reverse().join(".") : "",
      e: s => String(s ?? ""), ic: () => "", $: () => sheet, sheetShow() {}, closeSheet() { box.closed = true; },
      toast: (m, bad) => toasts.push([m, !!bad]), isOldScript: () => false, isAssigned: r => !!String(r.courier || "").trim() && r.courier !== "Без курьера",
      DROWS: [], DELIV: {}, deliveryDetails: ctx.deliveryDetails, deliveryComment: ctx.deliveryComment,
      dlPut: row => put.push(row), notifyCourier: (p, m) => pushes.push([p, m]),
      sheetApi: async req => { calls.push(req); return {...box.DROWS[0], ...req.data, posting: req.posting}; },
    });
    vm.createContext(box);
    vm.runInContext(code + "\nthis.dlCanQuickDate = dlCanQuickDate;", box);
    const ok = {posting: "DL-0090", cb: "ЦБ-77", status: "Новый", date: "", courier: "Рашад", comment: ctx.deliveryComment({note: "Позвонить"}), address: "Москва"};
    box.DROWS.push(ok);
    assert.equal(box.dlCanQuickDate(ok), true);
    assert.equal(box.dlCanQuickDate({...ok, date: "13.12.2026"}), false);
    assert.equal(box.dlCanQuickDate({...ok, status: "Доставлен"}), false);
    assert.equal(box.dlCanQuickDate({...ok, posting: "1234-5678-1"}), false);
    box.openDlQuickDate("DL-0090");
    assert.match(sheet.innerHTML, /data-dlquick="DL-0090"/);
    assert.match(sheet.innerHTML, /min="2026-12-12"/);
    const btn = {disabled: false, innerHTML: "Сохранить дату", set textContent(v) { this.innerHTML = v; }};
    const form = {dataset: {dlquick: "DL-0090"}, elements: {date: {value: "2026-12-15"}, time: {value: "10:00–12:00"}}, querySelector: () => btn};
    await box.dlQuickDateSubmit(form);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "update"); assert.equal(calls[0].key, "k"); assert.equal(calls[0].posting, "DL-0090");
    assert.deepEqual(Object.keys(calls[0].data).sort(), ["comment", "date"]);  // другие поля заказа не отправляются
    assert.equal(calls[0].data.date, "15.12.2026");
    const info = ctx.deliveryDetails(calls[0].data.comment);
    assert.equal(info.time, "10:00–12:00"); assert.equal(info.note, "Позвонить");  // пометка для курьера не потеряна
    assert.equal(put.length, 1); assert.equal(box.closed, true);
    assert.equal(pushes.length, 1); assert.match(pushes[0][1], /15\.12\.2026 · 10:00–12:00/);
    // без времени: комментарий не трогаем; повторный клик по заблокированной кнопке игнорируется
    calls.length = 0; box.closed = false;
    const form2 = {dataset: {dlquick: "DL-0090"}, elements: {date: {value: "2026-12-16"}, time: {value: ""}}, querySelector: () => btn};
    btn.disabled = false;
    await box.dlQuickDateSubmit(form2);
    assert.deepEqual(Object.keys(calls[0].data), ["date"]);
    btn.disabled = true;
    await box.dlQuickDateSubmit(form2);
    assert.equal(calls.length, 1);
    // дилер (без ключа владельца): уведомление курьеру не шлём
    box.ADMIN = () => ""; pushes.length = 0; btn.disabled = false;
    await box.dlQuickDateSubmit(form2);
    assert.equal(pushes.length, 0);
    // ошибка сервера: кнопка снова доступна, форма открыта
    box.sheetApi = async () => { throw new Error("нет сети"); };
    btn.disabled = false; box.closed = false;
    await box.dlQuickDateSubmit(form2);
    assert.equal(btn.disabled, false); assert.equal(box.closed, false);
    assert.deepEqual(toasts.at(-1), ["нет сети", true]);
  });

  // ---------- кеш ----------
  await t("кеш: sw.js v65 и ?v= у изменённых файлов", () => {
    assert.match(read("sw.js"), /SW_VERSION = "v76-/);
    assert.match(read("sw.js"), /config\.js\?v=57/);
    const idx = read("index.html"), cr = read("courier.html");
    for (const s of ["config.js?v=57", "style.css?v=64", "manager.css?v=24", "dealers.js?v=14", "couriers.js?v=11", "map-boot.js?v=2"]) assert.ok(idx.includes(s), s);
    for (const s of ["config.js?v=57", "style.css?v=64", "map-boot.js?v=2"]) assert.ok(cr.includes(s), s);
  });
  await t("метки курьеров на карте: «Имя · N мин назад», без времени и «в пути»", () => {
    assert.match(read("index.html"), /rm-tag">\$\{e\(c\.name \+ " · " \+ fr\.age\)\}/);
    assert.doesNotMatch(read("config.js"), /Геопозиция: " \+ clock/);
  });
  console.log("test-manager-ux: ok (" + n + " проверок)");
})().catch(e => { console.error(e); process.exit(1); });
