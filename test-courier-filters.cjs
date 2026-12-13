// Проверка списка курьера без ключей, сети и отправки событий.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const read = file => fs.readFileSync(__dirname + "/" + file, "utf8");
const source = read("courier.html");
const ctx = vm.createContext({});
const run = code => vm.runInContext(code, ctx);
function part(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + 1);
  assert.ok(i >= 0 && j > i, start);
  run(source.slice(i, j));
}
for (const file of ["config.js", "fbs.js"]) run(read(file));
part("const e = s =>", "// ?admin");
part("const toIso =", "const api =");
run(`
  const todayStr = () => "31.12.2026", FOCUS = null, BADGE = {}, IS_ADMIN = false, ME = null;
  const yandexMaps = () => "#", appleMaps = () => "#";
  const elements = {}, $ = id => elements[id] ||= {
    hidden:true, value:"", querySelector:()=>null, contains:()=>false, classList:{toggle(){}}
  };
  const document = {addEventListener(){},body:{classList:{toggle(){}}}};
  let TAB = "today", OPEN = null, PAYS = [], PAYS_ERR = "";
  const row = {posting:"101", cb:"УУЦБ-001", date:todayStr(), status:"Согласован", pay:1200, packs:"2 уп",
    courier_comment:courierComment({enroute:{at:"31.12 08:40"}})};
  const ROWS = [row,
    {...row, posting:"DL-2", cb:"ЦБ-002", date:"", status:"Новый", phone:"+7 (999) 123-45-67",
      courier_comment:"", comment:deliveryComment({dealer:{cash:2500}})},
    {...row, posting:"YM-333", cb:"ЦБ-003", date:"01.01.2027"},
    {...row, posting:"123-R", cb:"ЦБ-004", date:"02.01.2027"},
    {...row, posting:"105", cb:"ЦБ-005", status:"Доставлен", delivered_at:"31.12.2026 18:00"},
    {...row, posting:"106", status:"Доставлен", delivered_at:"31.12.2025 18:00"},
    {...row, posting:"107", status:"Отменён"},
    {...row, posting:"108", address:"ППЗ", status:"Доставлен", delivered_at:"31.12.2026 19:00"}
  ];
`);
part("function telOf(", "// ---------- карта доставок:");
const list = state => run(state + ';draw();$("list").innerHTML');
const snapshot = run('JSON.stringify(ROWS)');
assert.match(list(''), /data-posting="101"/);
assert.equal(run('doneTodayRows().length'), 1);
assert.match(list('OPEN="YM-333"'), /data-posting="YM-333"/);
assert.match(list('OPEN="105"'), /data-posting="105"/);
assert.match(list('tripFilter.day="none";tripFilter.source="dealer";tripFilter.kind="cash";$("tripFind").value="89991234567"'), /data-posting="DL-2"/);
assert.equal(run('$("tripFound").textContent'), "Показано 1 из 5 · Без даты · Дилер · Наличные");
assert.match(run('$("list").innerHTML'), /class="next-n st-n" [^>]*>2</);
assert.doesNotMatch(run('$("list").innerHTML'), /is-next/);
assert.match(list('tripFilter.source="ym_remi"'), /Нет подходящих заказов/);
assert.equal(run('tripSelection(workRows(),"active","",tripFilter).facets.find(f=>f.key==="source").options.find(o=>o.value==="dealer").count'), 1);
assert.match(list('resetTripFilters();tripFilter.day="tomorrow"'), /data-posting="YM-333"/);
assert.equal(run('tripSelection(workRows(),"active","",{kind:"ret"}).visible.size'), 1);
assert.equal(run('tripSelection(workRows(),"active","",{state:"moving",day:"today"}).visible.size'), 1);
assert.match(list('resetTripFilters();TAB="done";tripFilter.state="cancel"'), /data-posting="107"/);
assert.doesNotMatch(list('resetTripFilters()'), /data-row="108"/);
assert.equal(run('JSON.stringify(ROWS)'), snapshot);
console.log("test-courier-filters: ok");
