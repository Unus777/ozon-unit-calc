const assert = require("node:assert/strict");

(async () => {
  const {parsePacking} = await import("./packing.mjs");
  const cells = [
    "Упаковочный лист № УУЦБ-0017", "Вес",
    "1", "VHP600001 60x60", "3,600", "2,000", "72,000",
    "2", "VHFZ612001 60x120", "4,320", "3,000", "86,400",
    "ИТОГО:", "Всего наименований 2, паллет 0, упаковок 5, штук 0, вес 158,4 кг"
  ];
  const data = parsePacking(cells);
  assert.equal(data.cb, "УУЦБ-0017");
  assert.equal(data.kg, 158.4);
  assert.equal(data.count, 5);
  assert.match(data.packs, /Всего упаковок: 5 \| Вес 1С: 158,4 кг$/);
  assert.match(data.packs, /2 уп · VHP600001.*3 уп · VHFZ612001/);
  assert.equal(parsePacking(["ЦБ-1", ...cells]), null);
  assert.deepEqual(parsePacking(["Накладная № ЦБ-102"]), {cb: "ЦБ-102"});
  for (const [a,b] of [["158,4", "159"], ["упаковок 5","упаковок 6"], ["паллет 0","паллет 1"]]) {
    assert.equal(parsePacking(cells.map(x => x.replace(a,b))).packs, undefined);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

async function testUpload() {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const src = fs.readFileSync("dealers.js","utf8");
  const calls = [];
  const result = {cb: "УУЦБ-0017", count: 2, kg: 72, items: [], packs: "2 уп · VHP600001 | Вес 1С: 72 кг"};
  const ctx = {
    inspectPacking: async () => result, docBusy() {}, docRedraw() {}, toast() {},
    docPrepare: async () => ({name: "sample.pdf"}), docKey: () => "demo",
    DOCS: {}, DELIV: {}, rowOf: () => ({cb: "ЦБ-99"}), confirm: () => true,
    document: {querySelectorAll: () => []}, docIsDl: p => p.startsWith("DL-"),
    dlPut: row => { ctx.saved = row; },
    sheetApi: async req => { calls.push(req.action); return {...req.data, posting: req.posting}; }
  };
  vm.runInNewContext(src.slice(src.indexOf("function packingSummary"),src.indexOf('document.addEventListener("change", async ev',src.indexOf("function packingSummary"))), ctx);
  for (const posting of ["1-2-3", "DL-7"]) {
    assert.equal(await ctx.docUpload(posting, {}), true);
    const row = ctx.DELIV[posting] || ctx.saved;
    assert.equal(row.cb, result.cb);
    assert.equal(row.packs, result.packs);
  }
  const full = "2 уп · VHP600001; 3 уп · VHFZ612001 | Всего упаковок: 5 | Вес 1С: 158,4 кг";
  ctx.rowOf = () => ({packs: "2 уп"});
  assert.equal(await ctx.docUpload("DL-8", {}, true, full), true);
  assert.equal(ctx.saved.packs, full);
  ctx.rowOf = () => ctx.saved;
  assert.equal(await ctx.docUpload("DL-8", {}, true, full), true);
  assert.deepEqual(calls.splice(4), ["upload_doc", "update", "upload_doc"]);
  ctx.confirm = () => false;
  assert.equal(await ctx.docUpload("1-2-3", {}), false);
  ctx.inspectPacking = async () => null;
  assert.equal(await ctx.docUpload("DL-7", {}), true);
  assert.deepEqual(calls, ["upload_doc","update","upload_doc","update","upload_doc"]);
}
testUpload().catch(error => { console.error(error); process.exitCode = 1; });
