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
  const todayStr = () => "31.12.2026", FOCUS = null, BADGE = {}, IS_ADMIN = false;
  let ME = null;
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

// Карта с тем же набором данных. Имитируем только карту, таймеры и окружение браузера.
part("const km = (a, b)", "const loadLib =");
part("const stCls =", "function locate(");
part("const motion =", "function fitAll(");
part("function stopHtml(", "// шторка остановок:");
run(`
  let SEL = null, MS_STATE = "peek", FIT_KEY = "", ROUTE_KEY = "", reduced = false;
  let frame, geometry, pending = [], renders = 0;
  const performance = {now: () => 0}, requestAnimationFrame = fn => frame = fn, cancelAnimationFrame = () => frame = null;
  const matchMedia = () => ({matches:reduced}), EMPTY = {features:[]};
  const src = {setData: data => geometry = data};
  const MAP = {getSource: () => src, resize() { renders++; }};
  const GEO_ASKED = true;
  const initMap = () => ({then(fn) {pending.push(fn);return {catch(){}};}});
  const clearTimeout = () => {}, setTimeout = () => {};
  const legend = {offsetTop:68, offsetHeight:96};
  $("map").clientHeight = 830;
  Object.assign($("mapTray"), {offsetTop:190, offsetHeight:564});
  $("msheet").querySelector = () => ({offsetHeight:64});
  $("mapbox").style = {setProperty(){},getPropertyValue(){return "46px"}};
  $("mapbox").querySelector = () => legend;
  $("msheet").dataset = {};
  $("mnav").removeAttribute = key => delete $("mnav")[key];
  Object.assign(ROWS[0], {lat:"55.1",lon:"37.1"});
  Object.assign(ROWS[1], {lat:"55.3",lon:"37.3"});
  Object.assign(ROWS[2], {lat:"55.2",lon:"37.2"});
  Object.assign(ROWS[3], {lat:" ",lon:"37.4"});
  TAB = "map";
  draw();
`);
const mapRows = run("JSON.stringify(ROWS)");
assert.equal(run('mapPadding().bottom'), 166, "остановки и навигация поверх карты");
assert.equal(run('mapPadding().top'), 220, "метки ниже кнопок карты");
assert.equal(run('$("mlist").inert'), true, "закрытый список не перехватывает фокус");
run('SEL="101";$("mapFilters").offsetTop=12;$("mapFilters").offsetHeight=96;$("mcard").offsetTop=230');
assert.equal(run('mapOffset()[1]+415-36'), 169, "центр значка между поиском и карточкой");
run('SEL=null');
assert.equal(run("MAP_ORDER.map(p=>p.r.posting).join()"), "101,YM-333,DL-2");
assert.equal(run('$("mnav").href'), "https://yandex.ru/maps/?rtext=~55.1,37.1~55.2,37.2~55.3,37.3&rtt=auto");
assert.match(run('$("msum").innerHTML'), /Без координат · 1/);
assert.equal(run('pointOf({lat:91,lon:30})'), null);
assert.equal(run('pointOf({lat:0,lon:0})'), null);
run('SEL="101"; tripFilter.kind="cash";tripFilter.source="dealer";$("tripFind").value="89991234567";draw()');
assert.equal(run('SEL'), null);
assert.equal(run('$("mnav").href'), "https://yandex.ru/maps/?rtext=~55.3,37.3&rtt=auto");
assert.match(run('$("mlist").innerHTML'), /data-mpick="DL-2"[^>]*>\s*<span class="mn">3</);
assert.equal(run('pending.shift()();renders'), 0, "поздняя загрузка прежней карты игнорируется");
run('resetTripFilters();tripFilter.kind="ret";draw()');
assert.match(run('$("mlist").innerHTML'), /data-mmore="123-R"/);
assert.equal(run('$("mnav").hidden && !$("mnav").href'), true);
run('$("tripFind").value="нет такого адреса";draw()');
assert.match(run('$("msum").innerHTML'), /Нет подходящих заказов/);
assert.equal(run("MAP_ORDER.length"), 0);
run('resetTripFilters();ME=[55,37];tripFilter.day="tomorrow";draw()');
assert.equal(run('routeInfo(MAP_ORDER).lls.join(";")'), "55,37;55.2,37.2");
assert.equal(run('JSON.stringify(ROWS)'), mapRows);

// Линия движется по расстоянию, отменяется при смене фильтра и не стартует повторно.
run(`
  const road = {key:"a",data:{road:true,line:[[55,37],[55,37.01],[55,38]]}};
  drawRoute(road);
  frame(360);
  const oldFrame = frame;
`);
assert.ok(Math.abs(run('geometry.geometry.coordinates.at(-1)[0]') - 37.75) < .001);
assert.equal(run('drawRoute(road); frame === oldFrame'), true);
run('drawRoute(routeInfo([]));oldFrame(720)');
assert.equal(run('geometry === EMPTY'), true);
run('reduced=true;drawRoute(road)');
assert.equal(run('frame'), null);
assert.equal(run('geometry.geometry.coordinates.at(-1).join()'), '38,55');
run('drawRoute(routeInfo(MAP_ORDER))');
assert.equal(run('geometry.properties.road'), false);
console.log("test-courier-filters: ok");
