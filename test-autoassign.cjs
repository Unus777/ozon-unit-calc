// Автораспределение (apps-script/Couriers.gs → MC_choose) и подсказка менеджеру (config.js → recommendCourier) — одни правила:
// 1) столбец E таблицы дилеров → 2) «по пути» (Ozon + дилеры того же дня, без перегруза) → 3) свободен в этот день →
// 4) меньше точек → меньше упаковок → ближе → меньше заказов → основной. Плюс замки «вручную», журнал, права на ставку.
// Чистые функции, без Apps Script: пушей и записей в Ozon здесь нет. Данные вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const M = require("./apps-script/Couriers.gs.cjs-shim.js");
const reg = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "m".repeat(30), "Рашад");
const D = "10.12.2026";
let seq = 0;
const R = (o) => Object.assign({posting: "P" + (++seq), status: "Новый", date: D, packs: "1 уп", address: "Москва, ул. Тестовая, 1"}, o);
let n = 0; const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const pick = (r, rows, rg = reg, opt) => M.MC_choose(r, rows, rg, opt);
const cw = x => x && {cid: x.cid, why: x.why};

// ---------- кто считается новым без курьера ----------
t("Ozon «Новый» без ID и без имени — новый", () => assert.strictEqual(M.MC_aaKind(R({courier: ""}), ""), "ozon"));
t("с ID курьера — не трогаем", () => assert.strictEqual(M.MC_aaKind(R({courier: ""}), "rashad"), ""));
t("с именем курьера — не трогаем", () => assert.strictEqual(M.MC_aaKind(R({courier: "Рашад"}), ""), ""));
t("доставлен / отменён / согласован — не трогаем", () => ["Доставлен", "Отменён", "Согласован"].forEach(s => assert.strictEqual(M.MC_aaKind(R({status: s}), ""), "")));
t("FBS 1020005035230080 и «ППЗ» — никогда", () => {
  assert.strictEqual(M.MC_aaKind(R({comment: "Склад 1020005035230080"}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({address: "ППЗ Алмалы"}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({warehouse_id: "1020005035230080"}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({posting: "1020005035230080-1", warehouse: "FBS Алмалы"}), ""), "");
});
t("дилерский «Не назначен» — новый; снятый менеджером (meta.sent) — нет", () => {
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0001", courier: "Не назначен", comment: 'Дилер: {"id":"DL-0001"}'}), ""), "dealer");
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0002", courier: "Не назначен", comment: 'Дилер: {"sent":"05.12.2026 10:00"}'}), ""), "");
  assert.strictEqual(M.MC_aaKind(R({posting: "DL-0003", courier: "Михаил"}), ""), "");
});

// ---------- выбор курьера ----------
const on = (cid, o) => R(Object.assign({courier_id: cid}, o));
const KH = {address: "Химки, ул. А, 1", lat: "55.89", lon: "37.44"}, BA = {address: "Балашиха, ул. Б, 2", lat: "55.80", lon: "37.95"};
const PO = {address: "Подольск, ул. В, 3", lat: "55.43", lon: "37.55"}, KH2 = {address: "Химки, ул. Г, 5", lat: "55.91", lon: "37.42"};
const KHx = (k, o) => on(k, Object.assign({}, KH, o));

t("1) столбец E «Михаил доставит» → Михаилу, даже если Рашаду по пути и Михаил загружен", () => {
  const dl = R({posting: "DL-0042", courier: "Не назначен", comment: 'Дилер: {"want":"Михаил"}'}, KH);
  const rows = [KHx("rashad"), on("c2", BA), on("c2", BA), on("c2", BA)];
  assert.deepStrictEqual(pick(Object.assign(dl, KH), rows), {cid: "c2", why: "dealer", label: "выбран в таблице дилеров"});
});
t("1) «Миша доставит» = Михаил; «Михааил» тоже; отключённого — обычный выбор", () => {
  const dl = w => R({posting: "DL-0043", courier: "Не назначен", comment: 'Дилер: {"want":"' + w + '"}'});
  assert.strictEqual(pick(dl("Миша"), []).cid, "c2");
  assert.strictEqual(pick(dl("Михааил"), []).cid, "c2");
  assert.strictEqual(M.MC_byName(reg, "миша").id, "c2");
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: "k".repeat(30), active: false}], "m".repeat(30));
  assert.strictEqual(pick(dl("Михаил"), [on("rashad")], off).cid, "rashad");
});
t("2) по пути важнее «свободен»: Рашад уже в Химках, Михаил свободен → второй заказ в Химках Рашаду", () => {
  const ch = pick(R(KH2), [KHx("rashad", {cb: "ЦБ-1445"}), KHx("rashad"), on("c2", Object.assign({date: "11.12.2026"}, BA))]);
  assert.deepStrictEqual(cw(ch), {cid: "rashad", why: "route"});
  assert.ok(/^по пути с ЦБ-1445 \(2,5 км\)$/.test(ch.label), ch.label);
});
t("2) Ozon ↔ дилер: новый Ozon рядом с дилерским заказом Михаила → Михаилу", () => {
  const ch = pick(R(KH2), [on("c2", Object.assign({posting: "DL-0078", cb: "ЦБ-1418", status: "Согласован"}, KH)), on("rashad", BA)]);
  assert.deepStrictEqual(cw(ch), {cid: "c2", why: "route"});
  assert.ok(/ЦБ-1418/.test(ch.label));
});
t("2) дилер ↔ Ozon: новый дилерский рядом с Ozon-заказом Рашада → Рашаду (Михаил свободен)", () => {
  const dl = R(Object.assign({posting: "DL-0079", courier: "Не назначен", comment: 'Дилер: {"id":"DL-0079"}'}, KH2));
  assert.deepStrictEqual(cw(pick(dl, [KHx("rashad", {cb: "ЦБ-1500"})])), {cid: "rashad", why: "route"});
});
t("2) без координат — тот же город МО (подпись с городом)", () => {
  const rows = [on("rashad", {address: "Московская область, г. Химки, ул. А, 1"}), on("c2", {posting: "DL-0078", address: "Одинцово, ул. Б, 2"})];
  const ch = pick(R({address: "г. Одинцово, мкр. Новый"}), rows);
  assert.deepStrictEqual(ch, {cid: "c2", why: "route", label: "по пути с DL-0078 (Одинцово)"});
});
t("2) «Москва» без координат — не «по пути» (слишком общее)", () => {
  const ch = pick(R({address: "Москва, ул. Лесная, 1"}), [on("rashad", {address: "Москва, ул. Тверская, 1"})]);
  assert.deepStrictEqual(cw(ch), {cid: "c2", why: "idle"});
});
t("2) в ту же сторону от склада (≤ 18 км, азимут ≤ 34°) — по пути", () => {
  const far = {address: "Солнечногорск", lat: "56.05", lon: "37.10"}, mid = {address: "Зеленоград", lat: "55.99", lon: "37.21"};
  assert.deepStrictEqual(cw(pick(R(far), [on("c2", mid)])), {cid: "c2", why: "route"});
});
t("2) оба по пути: ближе выигрывает; ближайшие точки в пределах 2 км → меньше точек", () => {
  const near = {lat: "55.892", lon: "37.442"}, farther = {lat: "55.95", lon: "37.35"};
  assert.strictEqual(pick(R(KH), [on("rashad", farther), on("c2", near)]).cid, "c2");
  const a = {lat: "55.895", lon: "37.44"}, b = {lat: "55.885", lon: "37.44"};
  assert.strictEqual(pick(R(KH), [on("rashad", a), on("c2", b), on("c2", b)]).cid, "rashad", "≈ одинаково близко → у кого меньше точек");
  assert.strictEqual(pick(R(KH), [on("rashad", Object.assign({packs: "9 уп"}, a)), on("c2", Object.assign({packs: "2 уп"}, b))]).cid, "c2", "точек поровну → меньше упаковок");
  assert.strictEqual(pick(R(KH), [on("rashad", KH), on("c2", KH)]).cid, "rashad", "всё поровну → основной");
});
t("2) перегруз: у Рашада 6 точек в Химках, Михаил свободен → Михаилу, в подписи причина", () => {
  const rows = [1, 2, 3, 4, 5, 6].map(() => KHx("rashad"));
  const ch = pick(R(KH2), rows);
  assert.deepStrictEqual(cw(ch), {cid: "c2", why: "idle"});
  assert.ok(/у Рашада уже 6 т\./.test(ch.label), ch.label);
});
t("2) перегруз по упаковкам: 30 + 30 уп у Рашада, новый 4 уп → Михаилу; влезает (≤ 60) → Рашаду", () => {
  const rows = [KHx("rashad", {packs: "30 уп"}), KHx("rashad", {packs: "26 уп"})];
  assert.strictEqual(pick(R(Object.assign({packs: "5 уп"}, KH2)), rows).cid, "c2");
  assert.strictEqual(pick(R(Object.assign({packs: "4 уп"}, KH2)), rows).cid, "rashad");
});
t("2) перегружены все → ограничение не действует, по пути", () => {
  const rows = [1, 2, 3, 4, 5, 6].map(() => KHx("rashad")).concat([1, 2, 3, 4, 5, 6].map(() => on("c2", BA)));
  assert.deepStrictEqual(cw(pick(R(KH2), rows)), {cid: "rashad", why: "route"});
});
t("3) новое направление → свободному в этот день", () => {
  assert.deepStrictEqual(pick(R(PO), [KHx("rashad"), KHx("rashad")]), {cid: "c2", why: "idle", label: "свободен в этот день"});
});
t("3) свободны оба → меньше открытых заказов за неделю → ближе → основной", () => {
  const rows = [KHx("rashad", {date: "11.12.2026"}), KHx("rashad", {date: "12.12.2026"}), on("c2", Object.assign({date: "09.12.2026"}, BA))];
  assert.deepStrictEqual(cw(pick(R(KH2), rows)), {cid: "c2", why: "idle"}, "у Михаила меньше заказов");
  const eq = [KHx("rashad", {date: "11.12.2026"}), on("c2", Object.assign({date: "09.12.2026"}, BA))];
  assert.strictEqual(pick(R({lat: "55.79", lon: "37.93"}), eq).cid, "c2", "поровну → ближе к его точкам на другие дни");
  assert.strictEqual(pick(R({lat: "55.88", lon: "37.45"}), eq).cid, "rashad");
  assert.deepStrictEqual(cw(pick(R(), [])), {cid: "rashad", why: "idle"}, "сравнивать не с чем → основной");
});
t("4) все заняты, никому не по пути → меньше точек в этот день", () => {
  const ch = pick(R(PO), [KHx("rashad"), KHx("rashad"), KHx("rashad"), on("c2", BA)]);
  assert.deepStrictEqual(ch, {cid: "c2", why: "stops", label: "меньше точек в этот день"});
});
t("4) точек поровну → меньше упаковок → ближе → основной", () => {
  assert.deepStrictEqual(cw(pick(R(PO), [KHx("rashad", {packs: "3 уп"}), on("c2", Object.assign({packs: "9 уп"}, BA))])), {cid: "rashad", why: "packs"});
  assert.deepStrictEqual(cw(pick(R(Object.assign({}, PO, {lat: "55.45", lon: "37.80"})), [KHx("rashad"), on("c2", BA)])), {cid: "c2", why: "near"});
});
t("доставленные, отменённые и FBS — не точки: FBS Рашада в Химках не делает ему «по пути»", () => {
  const rows = [KHx("rashad", {comment: "Склад 1020005035230080"}), on("c2", {status: "Доставлен"}), on("c2", {status: "Отменён"}), on("c2", BA)];
  assert.deepStrictEqual(cw(pick(R(KH2), rows)), {cid: "rashad", why: "idle"});
});
t("без даты → по пути к точкам без даты и на сегодня; иначе меньше заказов → меньше упаковок → основной", () => {
  const today = "09.12.2026";
  assert.deepStrictEqual(cw(pick(R(Object.assign({date: ""}, KH2)), [on("c2", Object.assign({date: today}, KH)), on("rashad", BA)], reg, {today})), {cid: "c2", why: "route"});
  assert.deepStrictEqual(cw(pick(R({date: ""}), [on("rashad", {date: ""}), on("rashad", {date: "11.12.2026"}), on("c2")], reg, {today})), {cid: "c2", why: "orders"});
  assert.deepStrictEqual(cw(pick(R({date: ""}), [on("rashad", {packs: "2 уп"}), on("c2", {packs: "8 уп"})], reg, {today})), {cid: "rashad", why: "packs_all"});
});
t("отключённые не получают; единственный — ему; никого — null", () => {
  const off = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}, {id: "c2", name: "Михаил", key: "k".repeat(30)}], "m".repeat(30));
  assert.strictEqual(pick(R(), [on("c2"), on("c2"), on("c2")], off).cid, "c2");
  const none = M.MC_normalize([{id: "rashad", name: "Рашад", main: true, active: false}], "m".repeat(30));
  assert.strictEqual(pick(R(), [], none), null);
});

// ---------- создание Ozon-заказа без курьера (бот Макса) ----------
t("create: «Авто» всегда; пусто — если автораспределение вкл.; явный курьер — нет", () => {
  assert.strictEqual(M.MC_createAuto_({courier_id: "auto"}, false), true);
  assert.strictEqual(M.MC_createAuto_({courier: "  "}, true), true);
  assert.strictEqual(M.MC_createAuto_({}, false), false);
  assert.strictEqual(M.MC_createAuto_({courier_id: "rashad"}, true), false);
  assert.strictEqual(M.MC_createAuto_({courier: "Рашад"}, true), false);
});

// ---------- метки, журнал, замки ----------
t("метка «авто» с подписью из журнала — только пока заказ у того же курьера", () => {
  const log = {"1-1-1": {c: "c2", w: "route", t: 1, p: "по пути с ЦБ-1445 (4,2 км)"}, "3-3-3": {c: "c2", w: "load", t: 1}};
  const a = M.MC_aaTag({posting: "1-1-1", courier_id: "c2"}, log, {});
  assert.strictEqual(a.auto, true); assert.strictEqual(a.auto_why, "по пути с ЦБ-1445 (4,2 км)");
  assert.strictEqual(M.MC_aaTag({posting: "3-3-3", courier_id: "c2"}, log).auto_why, "меньше заказов");
  assert(!("auto" in M.MC_aaTag({posting: "1-1-1", courier_id: "rashad"}, log)));
  assert.strictEqual(M.MC_aaWhy("dealer"), "выбран в таблице дилеров");
  assert.deepStrictEqual(M.MC_aaEntry("c2", {why: "idle", label: "свободен в этот день"}, 5), {c: "c2", w: "idle", t: 5, p: "свободен в этот день"});
});
t("замок «вручную»/«таблица» важнее авто-метки и не ставит auto", () => {
  const r = M.MC_aaTag({posting: "9-9-9", courier_id: "c2"}, {"9-9-9": {c: "c2", w: "idle", t: 1}}, {"9-9-9": {c: "c2", w: "manual", t: 2}});
  assert.strictEqual(r.manual, true); assert(!("auto" in r)); assert.strictEqual(r.manual_why, "выбран менеджером");
  assert.strictEqual(M.MC_aaTag({posting: "8", courier_id: "c2"}, {}, {"8": {c: "c2", w: "sheet"}}).manual_why, "выбран в таблице дилеров");
  assert(!M.MC_aaTag({posting: "7", courier_id: "rashad"}, {}, {"7": {c: "c2", w: "manual"}}).manual, "курьер сменился — замка нет");
});
t("журнал ограничен (≤ 90 и ≤ 8,5 КБ с русскими подписями), замков в нём нет", () => {
  const log = {}, rows = [];
  for (let i = 0; i < 200; i++) { log["0123456789-0000-" + i] = {c: "c2", w: "route", t: i, p: "по пути с ЦБ-14" + i + " (4,2 км) — очень длинная подпись"}; rows.push({posting: "0123456789-0000-" + i, status: i % 2 ? "Новый" : "Доставлен"}); }
  log.GONE = {c: "c2", w: "idle", t: 999};
  log["0123456789-0000-1"] = {c: "c2", w: "manual", t: 1};
  const out = M.MC_aaPrune(log, rows), keys = Object.keys(out);
  assert(keys.length <= M.MC_AA_KEEP); assert(!out.GONE); assert(!out["0123456789-0000-1"], "замок не в журнале");
  assert(M.MC_bytes_(JSON.stringify(out)) <= 8500, "влезает в свойство скрипта");
  assert(keys.every(k => Number(k.split("-").pop()) % 2 === 1), "сначала незакрытые");
});
t("замки переживают 90+ записей журнала, снимаются у доставленных/отменённых/сменивших курьера; старые переносятся", () => {
  const rows = [{posting: "L1", status: "Новый", courier_id: "c2"}, {posting: "L2", status: "Доставлен", courier_id: "c2"},
    {posting: "L3", status: "Новый", courier_id: "rashad"}, {posting: "L4", status: "Согласован", courier_id: "rashad"}];
  const log = {L4: {c: "rashad", w: "manual", t: 3}};
  for (let i = 0; i < 150; i++) { log["X" + i] = {c: "c2", w: "idle", t: 100 + i}; rows.push({posting: "X" + i, status: "Новый", courier_id: "c2"}); }
  const man = {L1: {c: "c2", w: "manual", t: 1}, L2: {c: "c2", w: "manual", t: 1}, L3: {c: "c2", w: "sheet", t: 1}};
  const prunedLog = M.MC_aaPrune(log, rows);
  const m2 = M.MC_manualPrune(man, rows, log);
  assert.deepStrictEqual(Object.keys(m2).sort(), ["L1", "L4"]);
  assert.ok(Object.keys(prunedLog).length <= 90 && !prunedLog.L1);
  assert.strictEqual(M.MC_aaTag({posting: "L1", courier_id: "c2"}, prunedLog, m2).manual, true);
});

// ---------- запрос на передачу: кто решает ----------
t("transfer_resolve: ставку — только admin; курьер — никогда; дилер — отклонить только дилерский", () => {
  const admin = {role: "admin"}, courier = {role: "courier", c: reg[1]}, dealer = {role: "dealer"};
  assert.strictEqual(M.MC_resolveCheck(admin, {decision: "rate"}, false), "");
  assert.strictEqual(M.MC_resolveCheck(admin, {decision: "decline"}, false), "");
  assert.strictEqual(M.MC_resolveCheck(courier, {decision: "rate"}, false), "Нет доступа");
  assert.strictEqual(M.MC_resolveCheck(courier, {decision: "decline"}, true), "Нет доступа");
  assert.strictEqual(M.MC_resolveCheck(null, {decision: "rate"}, true), "Нет доступа");
  assert.strictEqual(M.MC_resolveCheck(dealer, {decision: "rate"}, true), "Нет доступа");
  assert.strictEqual(M.MC_resolveCheck(dealer, {decision: "decline"}, false), "Нет доступа");
  assert.strictEqual(M.MC_resolveCheck(dealer, {decision: "decline"}, true), "");
  assert.ok(M.MC_resolveCheck(admin, {decision: "whatever"}, true));
});
t("запрос передачи в комментарии курьера: разбор и очистка без потери остальных строк", () => {
  const cc = "Принял: 09.12 10:00\nЗапрос передачи: {\"at\":\"09.12 11:00\",\"reason\":\"Не устраивает ставка\",\"note\":\"нужно 3000\"}\nСвой текст";
  assert.strictEqual(M.MC_parseTransfer(cc).note, "нужно 3000");
  assert.strictEqual(M.MC_stripTransfer(cc), "Принял: 09.12 10:00\nСвой текст");
});
t("пуш владельцу: курьер стёр комментарий — сообщаем; служебные строки и отзыв запроса — без пуша", () => {
  const base = {posting: "1", cb: "ЦБ-1", status: "Новый", date: D, packs: "1 уп", address: "А"};
  const cleared = M.MC_ownerNotice(Object.assign({}, base, {courier_comment: "Принял: 1\nКлиент просит после 18"}), Object.assign({}, base, {courier_comment: "Принял: 1"}), "Михаил");
  assert.ok(cleared && /убрал комментарий/.test(cleared.title) && /после 18/.test(cleared.text));
  assert.ok(/после 19/.test(M.MC_ownerNotice(Object.assign({}, base, {courier_comment: "после 18"}), Object.assign({}, base, {courier_comment: "после 19"}), "Михаил").text));
  assert.strictEqual(M.MC_ownerNotice(Object.assign({}, base, {courier_comment: ""}), Object.assign({}, base, {courier_comment: "Принял: 1"}), "Михаил"), null);
  const tr = "Запрос передачи: {\"at\":\"1\",\"reason\":\"далеко\"}";
  assert.strictEqual(M.MC_ownerNotice(Object.assign({}, base, {courier_comment: "Принял: 1\n" + tr}), Object.assign({}, base, {courier_comment: "Принял: 1"}), "Михаил"), null);
  assert.strictEqual(M.MC_ownerNotice(Object.assign({}, base, {courier_comment: ""}), Object.assign({}, base, {courier_comment: tr}), "Михаил").type, "transfer");
});

// ---------- config.js → recommendCourier совпадает с сервером ----------
const ctx = {console, Math, JSON, Number, String, Array, Object, RegExp, Date, Intl, Set, Map, URL, Promise, setTimeout, clearTimeout,
  document: {addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: {dataset: {}, classList: {add() {}, remove() {}, toggle() {}}}, body: {classList: {toggle() {}}, dataset: {}}},
  localStorage: {getItem: () => null, setItem() {}}, location: {hash: "", search: ""}, navigator: {}, addEventListener() {}, matchMedia: () => ({matches: false, addEventListener() {}})};
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync("config.js", "utf8") + "\n;globalThis.__rec = recommendCourier;", ctx);
const list = [{id: "rashad", name: "Рашад", main: true, active: true}, {id: "c2", name: "Михаил", active: true}];
const toUi = rows => rows.map(o => Object.assign({}, o, {courier: o.courier_id === "c2" ? "Михаил" : o.courier_id === "rashad" ? "Рашад" : (o.courier || "")}));
const cases = [
  [R(KH2), [KHx("rashad", {cb: "ЦБ-1445"}), KHx("rashad")]],
  [R(PO), [KHx("rashad"), KHx("rashad")]],
  [R(KH2), [1, 2, 3, 4, 5, 6].map(() => KHx("rashad"))],
  [R(Object.assign({packs: "5 уп"}, KH2)), [KHx("rashad", {packs: "30 уп"}), KHx("rashad", {packs: "26 уп"})]],
  [R(PO), [KHx("rashad"), KHx("rashad"), KHx("rashad"), on("c2", BA)]],
  [R({address: "г. Одинцово, мкр. Новый"}), [on("rashad", {address: "Химки, ул. А, 1"}), on("c2", {posting: "DL-0078", address: "Одинцово, ул. Б, 2"})]],
  [R(KH2), [KHx("rashad", {comment: "Склад 1020005035230080"}), on("c2", BA)]],
  [R(KH2), [KHx("rashad", {date: "11.12.2026"}), KHx("rashad", {date: "12.12.2026"}), on("c2", Object.assign({date: "09.12.2026"}, BA))]],
  [R(PO), [KHx("rashad", {packs: "3 уп"}), on("c2", Object.assign({packs: "9 уп"}, BA))]],
  [R(Object.assign({}, PO, {lat: "55.45", lon: "37.80"})), [KHx("rashad"), on("c2", BA)]],
  [R({date: ""}), [on("rashad", {date: ""}), on("rashad", {date: "11.12.2026"}), on("c2")]],
  [R(Object.assign({posting: "DL-0050", courier: "Не назначен", comment: 'Дилер: {"want":"Миша"}'}, KH2)), [KHx("rashad")]],
];
t("подсказка менеджеру = выбор сервера (" + cases.length + " случаев)", () => {
  cases.forEach(([r, rows], i) => {
    const s = pick(r, rows, reg, {today: "09.12.2026"}), u = ctx.__rec(r, toUi(rows), list, {today: "09.12.2026"});
    assert.strictEqual(u.cid, s.cid, "случай " + i + ": " + u.label + " / " + s.label);
    assert.strictEqual(u.why, s.why, "случай " + i);
    assert.strictEqual(u.label.replace(/Рашада/g, "Рашад"), s.label.replace(/Рашада/g, "Рашад"), "случай " + i);
  });
});
console.log("test-autoassign: " + n + " проверок пройдено");
