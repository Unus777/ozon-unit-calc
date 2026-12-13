// Рендер списков на вымышленных заказах без сетевых запросов и рабочего кабинета.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ctx = vm.createContext({});
const run = code => vm.runInContext(code, ctx);
const read = file => fs.readFileSync(__dirname + "/" + file, "utf8");
function part(file, start, end) {
  const source = read(file), a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, start);
  run(source.slice(a, b));
}
for (const f of ["config.js", "fbs.js", "days.js"]) run(read(f));
const html = "index.html";
part(html, "const e = s =>", "const stage =");
part(html, "function srcOfPosting(", "// Тот же вызов");
part(html, "function compareWork(", "function cardHeader(");
part(html, "function retLists(", "function retMakeBtn(");
part(html, "function retSection(", "function showReturn(");
part("dealers.js", "let DL_TABLE", "const isOldScript");
part("dealers.js", "const DL_FILTERS", "function dlFlags(");
part("dealers.js", "function drawDealers(", "function openDealer(");
part("couriers.js", "let CF =", "function courierGen(");
part("couriers.js", "function validCourierFilter(", "function rowOf(");
run(`
  const store = {get: () => null}, ADMIN = () => true, SRC_OF = {}, DELIV = {};
  const document = {body:{dataset:{}}, querySelectorAll:()=>[]}, els = {};
  const $ = id => els[id] ||= {classList:{toggle() {}}};
  const noop = () => {}, drawOwnerDash = noop, drawOwnerMap = noop, drawCourier = noop, selPaint = noop;
  const isFbs = isAlmalyFbs, orderCard = (p,i) => '[' + i + ']', retCardM = r => '[' + r.posting + ']';
  const dlKpis = noop, dlCard = r => '[' + r.posting + ']', money = String, ozPayCache = () => ({}), PRICES = {};
  let OTAB = 'fresh', FIND = '', searchAllDates = true, searchLimit = 40;
  COURIERS = [{id:'a', name:'Антон', main:true}, {id:'b', name:'Борис'}];
  const ORDERS = ['101', '102', '103', '104'].map((posting_number, i) =>
    ({posting_number, _source:i%2 ? 'ozon_remi' : 'ozon_almaly', status:'delivering'}));
  ORDERS.forEach((p,i) => DELIV[p.posting_number] = {
    posting:p.posting_number, courier_id:i%2?'b':'a', cb:'УУЦБ-00'+i, status:'Новый', date:i>1?'01.01.2020':''
  });
`);
part(html, "const OTABS =", "// Сводка дня:");
const oz = state => run(state + '; drawOrders(); $("orders").innerHTML');
const dl = state => run(state + '; drawDealers(); $("dList").innerHTML');
const matches = (q, row, p) => ctx.orderMatcher(q)(row, p);
assert.ok(matches("цб 122", {cb:"УУЦБ-122"}));
assert.ok(matches("89996553355", {phone:"+7 (999) 655-33-55"}));
assert.ok(matches("елочная   москва", {address:"Москва, ул. Ёлочная, 4"}));
assert.ok(matches("vhp123", {}, {products:[{offer_id:"VHP123"}]}));
assert.ok(!matches("123456", {cb:"ЦБ-123", posting:"456"}));
const initial = oz('');
assert.match(initial, /У курьеров без даты<\/span><em>2/);
assert.match(initial, /Антон<em>1/);
assert.match(initial, /\[0\]\[1\]/);
const narrowed = oz('SF="ozon_remi"');
assert.match(narrowed, /Антон<em>0/);
assert.match(narrowed, /\[1\]/);
assert.doesNotMatch(narrowed, /\[0\]/);
assert.match(run('$("otabs").innerHTML'), /Новые<em>1/);
const none = oz('CF="a"');
assert.equal(none.match(/class="m-empty"/g).length, 1);
assert.match(none, /data-clear-filters="oz"/);
assert.doesNotMatch(none, /Всё разобрано/);
assert.match(oz('FIND="цб001"'), /Ничего не нашли/);
assert.match(oz('CF="b"'), /Найдено<\/span><em>1/);
assert.match(oz('searchAllDates=false'), /\[1\]/);
assert.doesNotMatch(oz('OTAB="today"'), /\[1\]/);
run(`
  DL_LOADED = true;
  DROWS = [{posting:'DL-1', status:'Новый', cb:'УУЦБ-123', courier:'Антон', courier_id:'a', date:''},
    {posting:'DL-2', status:'Доставлен', cb:'УУЦБ-124', courier:'Борис', courier_id:'b', date:''}];
`);
assert.match(dl('DL_FIND="ууцб123"'), /\[DL-1\]/);
assert.doesNotMatch(dl('DL_FILTER="history"'), /\[DL-1\]/);
assert.match(dl('DL_FIND="ууцб124"'), /\[DL-2\]/);
assert.match(dl('DL_CF="a"'), /Ничего не нашли/);
assert.equal(run("CF"), "b");
assert.match(oz('OTAB="archive"; ARCH.preset="all"; FIND=""; ORDERS[2].status=ORDERS[3].status="delivered"'), /Доставлено<\/span><b>1/);
assert.match(oz('FIND="цб";searchAllDates=true;CF=SF="all";searchLimit=2'), /Показать ещё 2/);
console.log("test-order-filters: ok");
