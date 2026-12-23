// Накладные ЦБ / УУЦБ: номер документа, upload_doc / delete_doc / get_doc (права и владение), MC_attachOrderDoc_ для бота Макса,
// замена файла (старый — в корзину), формат и размер, чистка через 60 дней, синтаксис всех JS / встроенных скриптов / .gs.
// Поддельный Apps Script в памяти: Диск, листы и свойства — без сети, без пушей, Ozon не трогаем. Данные вымышленные.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ADMIN = "A".repeat(30), RASHAD = "R".repeat(30), MISHA = "M".repeat(30), DEALER = "D".repeat(30);
const KEYS = ["sent", "cb", "posting", "status", "courier", "date", "address", "phone", "ext", "packs", "unload", "delivery", "lift", "pay",
  "comment", "courier_comment", "delivered_at", "lat", "lon"];
const FBS_WH = "1020005035230080";

function fakeSheet(head, name) {
  const data = [head.slice()];
  const rng = (r, c, nr = 1, nc = 1) => ({
    getValues: () => { const o = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((data[r - 1 + i] || [])[c - 1 + j]) ?? ""); o.push(row); } return o; },
    getDisplayValues() { return this.getValues().map(x => x.map(v => String(v))); },
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { while (data.length < r + i) data.push([]); data[r - 1 + i][c - 1 + j] = x; })); return this; },
    setValue(x) { return this.setValues([[x]]); },
    setNumberFormat() { return this; }, setFontWeight() { return this; },
    getDataValidation: () => null, setDataValidation() { return this; },
  });
  return {
    data, name,
    getName: () => name,
    getLastRow: () => { let n = data.length; while (n > 1 && !(data[n - 1] || []).some(x => String(x ?? "") !== "")) n--; return n; },
    getLastColumn: () => Math.max(...data.map(r => r.length)),
    getMaxRows: () => 1000,
    getRange: (r, c, nr, nc) => rng(r, c, nr, nc),
    deleteRow: n => { data.splice(n - 1, 1); },
    setFrozenRows() {}, hideSheet() {},
  };
}
function fakeDrive() {
  const files = {}, folders = {};
  let seq = 0;
  const mkFolder = name => { const id = "fold" + (++seq); const f = {id, name, trashed: false, getId: () => id, getName: () => name, isTrashed: () => f.trashed,
    createFile: blob => { const fid = "file" + (++seq); files[fid] = {id: fid, bytes: blob.getBytes(), name: blob.getName(), mime: blob.getContentType(), trashed: false, folder: id}; return {getId: () => fid}; }}; folders[id] = f; return f; };
  return {
    files, folders, calls: 0,
    api: {
      getFolderById: id => { if (!folders[id]) throw new Error("no folder"); return folders[id]; },
      getFoldersByName: name => { const l = Object.values(folders).filter(f => f.name === name && !f.trashed); return {hasNext: () => l.length > 0, next: () => l.shift()}; },
      createFolder: name => mkFolder(name),
      getFileById: id => { const f = files[id]; if (!f) throw new Error("no file"); return {setTrashed: t => { f.trashed = !!t; },
        getBlob: () => blobOf(f.bytes, f.mime, f.name)}; },
    },
  };
}
function blobOf(bytes, mime, name) {
  let b = Array.from(bytes), m = mime, n = name;
  return {getBytes: () => b.slice(), getContentType: () => m, getName: () => n, setName(x) { n = x; return this; }, setContentType(x) { m = x; return this; }};
}

function env() {
  const props = {};
  const deliv = fakeSheet(KEYS.map(k => k), "Доставки");
  const sheets = {};
  const drive = fakeDrive();
  const ctx = {
    console: {log() {}, error() {}}, Math, JSON, Number, String, Array, Object, RegExp, Date, Error, isFinite, isNaN, unescape, encodeURIComponent, decodeURIComponent,
    KEYS, STATUSES: ["Новый", "Согласован", "Доставлен", "Отменён"], COURIER_FIELDS: ["date", "status", "courier_comment"], TZ: "Europe/Moscow",
    PAY_KEYS: ["date", "amount", "comment", "id", "created"],
    CONFIG: {COURIER_KEY: RASHAD},
    role: k => { if (k === ADMIN) return "admin"; throw new Error("no"); },
    sheet: () => deliv, paySheet: () => fakeSheet(["date", "amount", "comment", "id", "created"]),
    cell: (k, v) => v == null ? "" : v, unq: v => v, now: () => "12.12.2026 10:00",
    setNotice() {}, push: () => 1, subscribe() {}, subs: () => [], props: () => ctx.PropertiesService.getScriptProperties(),
    PropertiesService: {getScriptProperties: () => ({getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; }})},
    LockService: {getScriptLock: () => ({waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => false})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    Session: {getEffectiveUser: () => ({getEmail: () => "bot@test"})},
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = fakeSheet([], n))}),
      openById: () => ({getSheetByName: () => null, getSheets: () => []}),
    },
    DriveApp: drive.api,
    ScriptApp: {getProjectTriggers: () => [], newTrigger: () => ({timeBased() { return this; }, everyMinutes() { return this; }, create() {}})},
    Utilities: {formatDate: (d, tz, f) => f === "yyyy-MM-dd HH:mm" ? ctx.__now : f === "yyyy-MM-dd" ? "2026-12-12" : "12.12.2026",
      getUuid: () => "u-" + Math.random().toString(36).slice(2),
      base64Decode: s => Array.from(Buffer.from(s, "base64")).map(x => x > 127 ? x - 256 : x),
      base64Encode: b => Buffer.from(b.map(x => x & 255)).toString("base64"),
      newBlob: (bytes, mime, name) => blobOf(bytes, mime, name)},
    __now: "2026-12-12 10:00",
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync("apps-script/Couriers.gs", "utf8").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  vm.runInContext(fs.readFileSync("apps-script/Dealers.gs", "utf8").replace(/if \(typeof module[\s\S]*$/, ""), ctx);
  props.COURIERS = JSON.stringify([{id: "rashad", name: "Рашад", main: true}, {id: "c2", name: "Михаил", key: MISHA}]);
  props.DEALER_KEY = DEALER;
  props.AUTO_ASSIGN = "off";
  props.DOC_CLEAN_AT = String(Date.now());  // чистку проверяем отдельно
  const api = req => { const d = vm.runInContext("dealerRoute", ctx)(req); return d !== undefined ? d : vm.runInContext("courierRoute", ctx)(req); };
  const addRow = o => {
    const row = Object.assign({sent: "", status: "Новый", courier: "", date: "12.12.2026", address: "Химки, ул. А, 1", packs: "2 уп", comment: "", courier_comment: "", lat: "", lon: ""}, o);
    const ext = vm.runInContext("MC_ext_", ctx)(deliv, true);
    const n = deliv.getLastRow() + 1;
    deliv.getRange(n, 1, 1, KEYS.length).setValues([KEYS.map(k => row[k] ?? "")]);
    deliv.getRange(n, ext.cid, 1, 2).setValues([[o.courier_id || "", "1"]]);
  };
  const docsSheet = () => sheets._docs;
  return {ctx, props, deliv, drive, api, addRow, docsSheet, run: s => vm.runInContext(s, ctx)};
}
const same = (a, b, m) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), m);
let n = 0; const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ": " + e.message; throw e; } };
const throwsMsg = (f, re) => assert.throws(f, err => re.test(err.message), "ожидали ошибку " + re);
const PDF = Buffer.from("%PDF-1.4 test накладная").toString("base64");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64");

function seeded() {
  const E = env();
  E.addRow({posting: "11111111-0001-1", cb: "ЦБ-1445", courier: "Рашад", courier_id: "rashad", status: "Согласован"});
  E.addRow({posting: "22222222-0002-1", cb: "УУЦБ-000123", courier: "Михаил", courier_id: "c2", status: "Новый"});
  E.addRow({posting: "DL-0001", cb: "ЦБ-1500", courier: "Михаил", courier_id: "c2", status: "Согласован", comment: 'Дилер: {"id":"DL-0001","h":"x","e":""}'});
  E.addRow({posting: "DL-0002", cb: "ЦБ-1501", courier: "Рашад", courier_id: "rashad", status: "Новый", comment: 'Дилер: {"id":"DL-0002","h":"y","e":""}'});
  E.addRow({posting: "33333333-0003-1", cb: "ЦБ-1600", courier: "Рашад", courier_id: "rashad", status: "Новый", comment: "FBS склад " + FBS_WH});
  return E;
}

/* ---------- номер документа 1С ---------- */
const M = require("./apps-script/Couriers.gs.cjs-shim.js");
t("MC_cbNorm: ЦБ и УУЦБ", () => {
  assert.strictEqual(M.MC_cbNorm("1445"), "ЦБ-1445");
  assert.strictEqual(M.MC_cbNorm(" цб 1445 "), "ЦБ-1445");
  assert.strictEqual(M.MC_cbNorm("ЦБ—1445"), "ЦБ-1445");
  assert.strictEqual(M.MC_cbNorm("УУЦБ-000123"), "УУЦБ-000123");
  assert.strictEqual(M.MC_cbNorm("уу цб 000123"), "УУЦБ-000123");
  assert.strictEqual(M.MC_cbNorm("ууцб000123"), "УУЦБ-000123");
  assert.notStrictEqual(M.MC_cbNorm("УУЦБ-000123").indexOf("ЦБ-УУ"), 0);
  assert.strictEqual(M.MC_cbNorm("рн-77"), "РН-77");
  assert.strictEqual(M.MC_cbNorm(""), "");
});
const front = {};
vm.createContext(front);
vm.runInContext(fs.readFileSync("config.js", "utf8"), front);
vm.runInContext(fs.readFileSync("fbs.js", "utf8"), front);
t("normalizeCb в программе = MC_cbNorm в скрипте", () => {
  for (const x of ["1445", "ЦБ-1445", "цб1445", "УУЦБ-000123", "уу цб 000123", "Ууцб 77", "AB-1", "  970 "]) assert.strictEqual(front.normalizeCb(x), M.MC_cbNorm(x), x);
  assert.strictEqual(front.normalizeCb("УУЦБ-000123"), "УУЦБ-000123");
});
t("поля номера без жёсткого префикса «ЦБ-»", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.ok(!/class="pref">ЦБ-</.test(html), "в поле номера остался префикс ЦБ-");
  assert.ok(!/cb-prefix">ЦБ-/.test(html), "в окне номера остался префикс ЦБ-");
  assert.ok(!/replace\(\/\^ЦБ-\?\/i, ""\)/.test(html), "номер всё ещё обрезается до цифр");
  assert.ok(!/toUpperCase\(\)\.replace\(\/\^ЦБ/.test(html), "осталась старая нормализация номера");
});
t("фронт: формат и размер файла", () => {
  assert.strictEqual(front.docMimeOf("image/jpg"), "image/jpeg");
  assert.strictEqual(front.docMimeOf("", "скан.PDF"), "application/pdf");
  assert.strictEqual(front.docMimeOf("image/gif", "a.gif"), "");
  assert.strictEqual(front.docFileError({name: "a.pdf", type: "application/pdf", size: 1000}), "");
  assert.match(front.docFileError({name: "a.pdf", type: "application/pdf", size: 9 * 1024 * 1024}), /8 МБ/);
  assert.match(front.docFileError({name: "IMG_1.HEIC", type: "image/heic", size: 1000}), /HEIC/);
  assert.match(front.docFileError({name: "a.docx", type: "application/msword", size: 1000}), /формат/);
  assert.match(front.docFileError({name: "a.pdf", type: "application/pdf", size: 0}), /пустой/);
  assert.strictEqual(front.docAtText("2026-12-12 14:05"), "12.12 14:05");
  assert.match(front.docErrText(new Error("Неизвестное действие")), /не обновлён/);
});

/* ---------- чистые проверки скрипта ---------- */
t("MC_docCheckUpload: формат, размер, data:-префикс", () => {
  const ok = M.MC_docCheckUpload({name: "скан.pdf", mime: "application/pdf", data: "data:application/pdf;base64," + PDF}, "P1");
  assert.strictEqual(ok.mime, "application/pdf"); assert.strictEqual(ok.b64, PDF); assert.strictEqual(ok.name, "скан.pdf");
  assert.match(M.MC_docCheckUpload({name: "a.gif", mime: "image/gif", data: PNG}).error, /формат/);
  assert.match(M.MC_docCheckUpload({name: "a.pdf", mime: "application/pdf", data: ""}).error, /пустой/);
  assert.match(M.MC_docCheckUpload({name: "a.pdf", mime: "application/pdf", data: "@@@"}).error, /повреждён/);
  const big = "A".repeat(Math.ceil((M.MC_DOC_MAX + 10) / 3) * 4);
  assert.match(M.MC_docCheckUpload({name: "a.jpg", mime: "image/jpeg", data: big}).error, /8 МБ/);
  const edge = "A".repeat(M.MC_DOC_MAX / 3 * 4 - 4);  // чуть меньше 8 МБ — можно
  assert.ok(!M.MC_docCheckUpload({name: "a.jpg", mime: "image/jpeg", data: edge}).error);
  assert.strictEqual(M.MC_docCheckUpload({name: "", mime: "image/png", data: PNG}, "DL-0001").name, "Накладная DL-0001.png");
  assert.strictEqual(M.MC_docName("../../etc/x<>.pdf", "application/pdf", "1"), "x .pdf");
});
t("MC_docCan: роли", () => {
  const oz = {posting: "1-1-1", courier_id: "rashad"}, dl = {posting: "DL-0003", courier_id: "c2"}, fbs = {posting: "2-2-2", courier_id: "rashad", comment: "FBS " + FBS_WH};
  assert.strictEqual(M.MC_docCan({role: "admin"}, oz, "write"), "");
  assert.strictEqual(M.MC_docCan({role: "dealer"}, dl, "write"), "");
  assert.strictEqual(M.MC_docCan({role: "dealer"}, dl, "get"), "");
  assert.ok(M.MC_docCan({role: "dealer"}, oz, "get"));
  assert.ok(M.MC_docCan({role: "courier", c: {id: "rashad"}}, oz, "write"));
  assert.strictEqual(M.MC_docCan({role: "courier", c: {id: "rashad"}}, oz, "get"), "");
  assert.ok(M.MC_docCan({role: "courier", c: {id: "c2"}}, oz, "get"));
  assert.ok(M.MC_docCan({role: "courier", c: {id: "rashad"}}, fbs, "get"));
  assert.ok(M.MC_docCan({role: "admin"}, null, "get"));
  assert.ok(M.MC_docCan(null, oz, "get"));
});

/* ---------- сквозные проверки на поддельном Apps Script ---------- */
t("upload_doc владельцем: Диск, лист _docs, list без fileId", () => {
  const E = seeded();
  const out = E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "ЦБ-1445.pdf", mime: "application/pdf", data: "data:application/pdf;base64," + PDF});
  same(Object.keys(out.doc).sort(), ["at", "mime", "name"]);
  assert.strictEqual(out.ok, true); assert.strictEqual(out.doc.name, "ЦБ-1445.pdf");
  const sh = E.docsSheet();
  same(sh.data[0], ["posting", "fileId", "name", "mime", "at", "by"]);
  assert.strictEqual(sh.data.length, 2);
  const folder = Object.values(E.drive.folders)[0];
  assert.strictEqual(folder.name, "Алмалы — Накладные ЦБ");
  assert.strictEqual(E.props.DOC_FOLDER_ID, folder.id);
  const f = Object.values(E.drive.files)[0];
  assert.strictEqual(Buffer.from(f.bytes.map(x => x & 255)).toString("base64"), PDF);
  const rows = E.api({action: "list", key: ADMIN});
  const r = rows.find(x => x.posting === "11111111-0001-1");
  same(r.doc, out.doc);
  assert.ok(!JSON.stringify(rows).includes(f.id), "fileId утёк в list");
  assert.ok(!rows.find(x => x.posting === "22222222-0002-1").doc);
  assert.strictEqual(E.deliv.data[0].length <= KEYS.length + 3, true, "столбцы «Доставок» не менялись (служебные: ID курьера, Версия, Источник)");
});
t("замена: старый файл в корзину, одна строка _docs", () => {
  const E = seeded();
  E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "a.pdf", mime: "application/pdf", data: PDF});
  const first = Object.values(E.drive.files)[0];
  E.ctx.__now = "2026-12-12 11:00";
  const out = E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "фото.png", mime: "image/png", data: PNG});
  assert.strictEqual(out.doc.mime, "image/png"); assert.strictEqual(out.doc.at, "2026-12-12 11:00");
  assert.strictEqual(first.trashed, true);
  assert.strictEqual(Object.values(E.drive.files).filter(x => !x.trashed).length, 1);
  assert.strictEqual(E.docsSheet().data.filter(x => x[0] === "11111111-0001-1").length, 1);
});
t("upload_doc: неверный формат и размер — ошибка, на Диск ничего", () => {
  const E = seeded();
  throwsMsg(() => E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "a.gif", mime: "image/gif", data: PNG}), /формат/);
  const big = Buffer.alloc(M.MC_DOC_MAX + 1, 1).toString("base64");
  throwsMsg(() => E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "a.jpg", mime: "image/jpeg", data: big}), /8 МБ/);
  throwsMsg(() => E.api({action: "upload_doc", key: ADMIN, posting: "нет-такого", name: "a.pdf", mime: "application/pdf", data: PDF}), /не найден/);
  assert.strictEqual(Object.keys(E.drive.files).length, 0);
});
t("дилеры: свои DL-заказы — прикрепить, заменить, открыть, удалить; Ozon — нет", () => {
  const E = seeded();
  const out = E.api({action: "upload_doc", key: DEALER, posting: "DL-0001", name: "ууцб.pdf", mime: "application/pdf", data: PDF});
  assert.strictEqual(out.ok, true);
  E.api({action: "upload_doc", key: DEALER, posting: "DL-0001", name: "ууцб2.jpg", mime: "image/jpeg", data: PNG});
  assert.strictEqual(Object.values(E.drive.files).filter(x => x.trashed).length, 1);
  const got = E.api({action: "get_doc", key: DEALER, posting: "DL-0001"});
  assert.strictEqual(got.ok, true); assert.strictEqual(got.name, "ууцб2.jpg"); assert.strictEqual(got.data, PNG);
  const list = E.api({action: "list", key: DEALER});
  assert.strictEqual(list.find(x => x.posting === "DL-0001").doc.name, "ууцб2.jpg");
  throwsMsg(() => E.api({action: "upload_doc", key: DEALER, posting: "11111111-0001-1", name: "a.pdf", mime: "application/pdf", data: PDF}), /Нет доступа/);
  E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "a.pdf", mime: "application/pdf", data: PDF});
  throwsMsg(() => E.api({action: "get_doc", key: DEALER, posting: "11111111-0001-1"}), /Нет доступа/);
  throwsMsg(() => E.api({action: "delete_doc", key: DEALER, posting: "11111111-0001-1"}), /Нет доступа/);
  same(E.api({action: "delete_doc", key: DEALER, posting: "DL-0001"}), {ok: true});
  assert.ok(!E.api({action: "list", key: DEALER}).find(x => x.posting === "DL-0001").doc);
  assert.ok(E.api({action: "list", key: ADMIN}).find(x => x.posting === "11111111-0001-1").doc, "Ozon-накладная на месте");
});
t("курьер: открыть только свой заказ; прикрепить / удалить — нельзя", () => {
  const E = seeded();
  for (const p of ["11111111-0001-1", "22222222-0002-1", "DL-0001", "DL-0002", "33333333-0003-1"])
    E.api({action: "upload_doc", key: ADMIN, posting: p, name: p + ".pdf", mime: "application/pdf", data: PDF});
  // Рашад (основной ключ)
  assert.strictEqual(E.api({action: "get_doc", key: RASHAD, posting: "11111111-0001-1"}).data, PDF);
  assert.strictEqual(E.api({action: "get_doc", key: RASHAD, posting: "DL-0002"}).ok, true);
  throwsMsg(() => E.api({action: "get_doc", key: RASHAD, posting: "22222222-0002-1"}), /Нет доступа/);
  throwsMsg(() => E.api({action: "get_doc", key: RASHAD, posting: "DL-0001"}), /Нет доступа/);
  throwsMsg(() => E.api({action: "get_doc", key: RASHAD, posting: "33333333-0003-1"}), /Нет доступа/);  // FBS курьеру не уходит
  // Михаил
  assert.strictEqual(E.api({action: "get_doc", key: MISHA, posting: "22222222-0002-1"}).ok, true);
  assert.strictEqual(E.api({action: "get_doc", key: MISHA, posting: "DL-0001"}).ok, true);
  throwsMsg(() => E.api({action: "get_doc", key: MISHA, posting: "11111111-0001-1"}), /Нет доступа/);
  for (const k of [RASHAD, MISHA]) {
    throwsMsg(() => E.api({action: "upload_doc", key: k, posting: "11111111-0001-1", name: "x.pdf", mime: "application/pdf", data: PDF}), /Нет доступа/);
    throwsMsg(() => E.api({action: "delete_doc", key: k, posting: "22222222-0002-1"}), /Нет доступа/);
  }
  // list курьера: doc только у своих, без fileId
  const mine = E.api({action: "list", key: MISHA});
  same(mine.map(r => r.posting).sort(), ["22222222-0002-1", "DL-0001"]);
  assert.ok(mine.every(r => r.doc && r.doc.name && !("fileId" in r.doc)));
  // заказ передали другому — доступ пропал
  E.api({action: "assign", key: ADMIN, postings: ["22222222-0002-1"], courier_id: "rashad", expect: {}, data: {notify: false}});
  throwsMsg(() => E.api({action: "get_doc", key: MISHA, posting: "22222222-0002-1"}), /Нет доступа/);
  assert.strictEqual(E.api({action: "get_doc", key: RASHAD, posting: "22222222-0002-1"}).ok, true);
  assert.strictEqual(Object.values(E.drive.files).filter(f => f.trashed).length, 0, "курьер ничего не удалил");
});
t("delete_doc владельцем: файл в корзину, строка убрана; повтор — ok", () => {
  const E = seeded();
  E.api({action: "upload_doc", key: ADMIN, posting: "11111111-0001-1", name: "a.pdf", mime: "application/pdf", data: PDF});
  E.api({action: "upload_doc", key: ADMIN, posting: "DL-0001", name: "b.pdf", mime: "application/pdf", data: PDF});
  same(E.api({action: "delete_doc", key: ADMIN, posting: "11111111-0001-1"}), {ok: true});
  assert.strictEqual(E.docsSheet().data.filter(r => r[0]).length, 2);  // заголовок + DL-0001
  same(E.api({action: "delete_doc", key: ADMIN, posting: "11111111-0001-1"}), {ok: true});
  throwsMsg(() => E.api({action: "get_doc", key: ADMIN, posting: "11111111-0001-1"}), /не прикреплена/);
});
t("MC_attachOrderDoc_: Blob, base64, байты; замена; ошибки не ломают", () => {
  const E = seeded();
  const blob = blobOf(Array.from(Buffer.from("%PDF bot")), "application/pdf", "ЦБ-1445.pdf");
  const a = E.run("MC_attachOrderDoc_")("11111111-0001-1", blob);
  assert.strictEqual(a.name, "ЦБ-1445.pdf"); assert.strictEqual(a.mime, "application/pdf");
  assert.strictEqual(E.docsSheet().data[1][5], "бот Макса");
  const first = Object.values(E.drive.files)[0];
  const b = E.run("MC_attachOrderDoc_")("11111111-0001-1", "data:application/pdf;base64," + PDF, "новая.pdf", "", "бот");
  assert.strictEqual(b.name, "новая.pdf");
  assert.strictEqual(first.trashed, true, "старый файл в корзине");
  const c = E.run("MC_attachOrderDoc_")("22222222-0002-1", Array.from(Buffer.from([1, 2, 3])), "фото.jpg");
  assert.strictEqual(c.mime, "image/jpeg");
  assert.strictEqual(E.run("MC_attachOrderDoc_")("22222222-0002-1", PNG, "x.gif", "image/gif"), null);
  assert.strictEqual(E.run("MC_attachOrderDoc_")("", PDF), null);
  assert.strictEqual(E.run("MC_attachOrderDoc_")("1", null), null);
  E.ctx.DriveApp = {getFolderById() { throw new Error("Drive упал"); }, getFoldersByName() { throw new Error("Drive упал"); }};
  assert.strictEqual(E.run("MC_attachOrderDoc_")("11111111-0001-1", blob), null, "ошибка Диска — null, без исключения");
  assert.strictEqual(E.api({action: "list", key: ADMIN}).length, 5, "список работает");
});
t("list не ломается без листа / с ошибкой листа", () => {
  const E = seeded();
  E.ctx.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error("нет доступа"); };
  assert.strictEqual(E.api({action: "list", key: ADMIN}).length, 5);
  assert.strictEqual(E.api({action: "list", key: RASHAD}).length, 2);
});
t("чистка: доставленные / отменённые старше 60 дней, раз в сутки", () => {
  const E = seeded();
  E.addRow({posting: "44444444-0004-1", cb: "ЦБ-1", courier_id: "rashad", status: "Доставлен"});
  E.addRow({posting: "55555555-0005-1", cb: "ЦБ-2", courier_id: "rashad", status: "Отменён"});
  E.ctx.__now = "2026-09-01 10:00";
  for (const p of ["11111111-0001-1", "44444444-0004-1", "55555555-0005-1", "удалённый-заказ"])
    E.run("MC_attachOrderDoc_")(p, PDF, p + ".pdf");
  E.ctx.__now = "2026-12-11 10:00";
  E.run("MC_attachOrderDoc_")("DL-0001", PDF, "свежий.pdf");
  const res = E.run("MC_docCleanup_")({force: true});
  assert.strictEqual(res.removed, 3);
  same(E.docsSheet().data.slice(1).filter(r => r[0]).map(r => r[0]).sort(), ["11111111-0001-1", "DL-0001"]);
  assert.strictEqual(Object.values(E.drive.files).filter(f => f.trashed).length, 3);
  assert.strictEqual(E.run("MC_docCleanup_")({}), null, "второй раз в те же сутки — пропуск");
  assert.strictEqual(M.MC_docStale({at: "2026-12-01 10:00"}, {status: "Доставлен"}, Date.UTC(2026, 11, 12)), false);
  assert.strictEqual(M.MC_docStale({at: "2026-09-01 10:00"}, {status: "Согласован"}, Date.UTC(2026, 11, 12)), false);
  assert.strictEqual(M.MC_docStale({at: "2026-09-01 10:00"}, {status: "Доставлен"}, Date.UTC(2026, 11, 12)), true);
});

/* ---------- интерфейс ---------- */
t("курьер: кнопка «Открыть накладную» рядом с маршрутом, get_doc по ключу курьера, без слежки", () => {
  const html = fs.readFileSync("courier.html", "utf8");
  assert.match(html, /rd-pair"><a class="btn ghost btn-route"[^\n]*docBtnHtml\(r, "ghost btn-doc"\)/);
  assert.match(html, /aria-label="Открыть накладную">.*ic\("note"\).*Накладная/);
  assert.match(html, /docOpenFor\(KEY, /);
  assert.ok(!/трек|отслеж|слежк|tracking/i.test(html), "в приложении курьера не должно быть текста про отслеживание");
  const cfg = fs.readFileSync("config.js", "utf8");
  assert.match(cfg, /action: "get_doc"/);
  assert.match(cfg, /URL\.createObjectURL/);
  assert.match(cfg, /Открыть PDF/); assert.match(cfg, /Скачать/);
});
t("менеджер и дилеры: блок «Документ 1С» и загрузка в «Новом заказе»", () => {
  const dl = fs.readFileSync("dealers.js", "utf8"), idx = fs.readFileSync("index.html", "utf8");
  assert.match(dl, /Документ 1С/); assert.match(dl, /Прикрепить PDF \/ фото/); assert.match(dl, /Заменить PDF/); assert.match(dl, /Удалить/);
  assert.match(dl, /accept="application\/pdf,image\/\*"/);
  assert.match(dl, /docBlockHtml\(r\.posting, r\.cb, "dl"\)/, "блок в карточке дилерского заказа");
  assert.match(dl, /name="docfile"/); assert.match(dl, /docUpload\(row\.posting, docFile/);
  assert.match(dl, /docKey = p => docIsDl\(p\) \? DKEY\(\) : ADMIN\(\)/, "дилеры работают своим ключом");
  assert.match(idx, /docBlockHtml\(p\.posting_number, d\.cb, "ozon"\)/);
  assert.match(idx, /docMark\(p\.posting_number\)/);
  // в режиме дилеров кнопки не прячутся: условие — только наличие ключа
  const ctx = {SCRIPT_URL: "x", ADMIN: () => null, DEALER_KEY: () => DEALER, e: s => String(s), ic: () => "", docIsPdf: d => d && d.mime === "application/pdf", docAtText: x => x,
    document: {addEventListener() {}}, DKEY: () => DEALER};
  vm.createContext(ctx);
  const part = dl.slice(dl.indexOf("let DOCS = {};"), dl.indexOf("function docRedraw"));
  vm.runInContext(part.replace(/^let /m, "var ").replace(/\nconst /g, "\nvar "), ctx);
  const empty = ctx.docBlockHtml("DL-0007", "ЦБ-1", "dl");
  assert.match(empty, /Прикрепить PDF \/ фото/); assert.match(empty, /data-doc-file="DL-0007"/);
  ctx.docSync([{posting: "DL-0007", doc: {name: "a.pdf", mime: "application/pdf", at: "2026-12-12 10:00"}}]);
  const full = ctx.docBlockHtml("DL-0007", "ЦБ-1", "dl");
  assert.match(full, /Открыть/); assert.match(full, /Заменить PDF/); assert.match(full, /Удалить/);
  const oz = ctx.docBlockHtml("1-1-1", "ЦБ-2", "ozon");
  assert.ok(!/data-doc-pick/.test(oz), "дилеры не прикрепляют к Ozon-заказам");
});
t("кеш: sw.js v65, новые ?v=", () => {
  assert.match(fs.readFileSync("sw.js", "utf8"), /SW_VERSION = "v74-/);
  const idx = fs.readFileSync("index.html", "utf8"), cr = fs.readFileSync("courier.html", "utf8");
  for (const s of ["config.js?v=57", "fbs.js?v=43", "style.css?v=63", "manager.css?v=23", "dealers.js?v=14", "map-boot.js?v=1"]) assert.ok(idx.includes(s), s);
  for (const s of ["config.js?v=57", "fbs.js?v=43", "style.css?v=63", "map-boot.js?v=1"]) assert.ok(cr.includes(s), s);
});

/* ---------- синтаксис ---------- */
t("синтаксис: JS, встроенные скрипты HTML, .gs", () => {
  const files = fs.readdirSync(".").filter(f => /\.(js|cjs)$/.test(f)).concat(fs.readdirSync("apps-script").filter(f => /\.(gs|js)$/.test(f)).map(f => "apps-script/" + f));
  for (const f of files) {
    let src = fs.readFileSync(f, "utf8");
    if (src.startsWith("#!")) src = "//" + src;
    try { new vm.Script(src, {filename: f}); } catch (e) { throw new Error(f + ": " + e.message); }
  }
  for (const f of fs.readdirSync(".").filter(f => f.endsWith(".html"))) {
    const html = fs.readFileSync(f, "utf8"), re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;
    let m, i = 0;
    while ((m = re.exec(html))) {
      if (/type="(?!text\/javascript|module)[^"]+"/.test(m[1])) continue;
      i++;
      try { new vm.Script(m[2], {filename: f + "#" + i}); } catch (e) { throw new Error(f + " скрипт №" + i + ": " + e.message); }
    }
  }
});
console.log("test-docs: ok (" + n + " проверок)");
