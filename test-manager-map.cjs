// Карта менеджера. Локальные данные, подменённые сеть и часы анимации.
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const ctx = vm.createContext({AbortController});
const run = code => vm.runInContext(code,ctx);
const read = file => fs.readFileSync(__dirname + "/" + file, "utf8");
function part(file, start, end) {
  const src = read(file), a = src.indexOf(start), b = src.indexOf(end,a+1);
  assert.ok(a >= 0 && b > a,start);
  run(src.slice(a,b));
}
for (const f of ["config.js","days.js","fbs.js"]) run(read(f));
const idx = "index.html";
part(idx,"function srcOfPosting(","// Тот же вызов");
part(idx,"function otabCategory(","// Ozon меняет");
part(idx,"let WHERE =", "const mapVisible");
part(idx,"const omRoutes =","function fitAll(");
part("couriers.js","function allKnownRows(","function courierPicker(");
run(`
  const list = [{id:"a",name:"Иван",main:true},{id:"b",name:"Пётр"}];
  const courierList = () => list, todayIso = () => "2026-12-15", todayStr = () => "15.12.2026";
  const isFbs = isAlmalyFbs, isLiveRow = r => ["Согласован","Новый"].includes(r.status);
  const stage = () => ["way"], document = {body:{dataset:{view:"map"}}};
  let OME=null, CF="a",SF="ozon_remi",FIND="", SRC_OF={};
  const base = {posting:"101",cb:"УУЦБ-1101",courier_id:"a",date:todayStr(),status:"Новый",lat:55.71,lon:37.51};
  const dealer = {...base,posting:"DL-11",cb:"ЦБ-005",courier:"Пётр",courier_id:"b",date:"",status:"Согласован",
    comment:deliveryComment({dealer:{cash:2900}}),phone:"+7 (999) 123-45-67"};
  const DROWS=[dealer,{...dealer,posting:"DL-12",cb:"ЦБ-006",courier:"",courier_id:"",phone:"",lon:" "}];
  const rows = [base, dealer,{...base,posting:"102",cb:"ЦБ-1102",lon:37.52,source:"ozon_remi"},
    {...base,posting:"YM-441",date:"16.12.2026"},
    {...base,posting:"104-R",date:"14.12.2026"},
    {...base,posting:"105",status:"Доставлен",delivered_at:"15.12.2026 13:04"},
    {...base,posting:"106",status:"Доставлен",delivered_at:"15.12.2025 13:04"},
    {...base,posting:"107",status:"Отменён"},{...base,posting:"108",address:"ППЗ"}];
  const DELIV=Object.fromEntries(rows.map(r=>[r.posting,r]));
  const ORDERS=[{posting_number:"109",status:"delivering",customer:{address:{latitude:55,longitude:37}}},
    {posting_number:"110",status:"delivering",delivery_method:{warehouse_id:FBS_WAREHOUSE_ID}}];
  const initial=JSON.stringify([DELIV,ORDERS,DROWS]);
`);
const pick = state => run(state+';mapPoints().visible.map(x=>x.id).sort().join()');
assert.equal(pick(''),"101,102,105,109,DL-11,DL-12");
assert.equal(run('mapPoints().missing[0].id'),"DL-12");
assert.equal(run('mapPoints().toSend[0].id'),"109");
assert.equal(pick('MAPF="b";omFilter.kind="cash";omFilter.q="89991234567"'),"DL-11");
assert.equal(pick('omFilter.state="wait"'),"");
assert.equal(run('mapPoints().count("state","agreed")'),1);
assert.equal(pick('omFilter={...omDefaults,source:"ozon_remi"};MAPF="a"'),"102");
assert.equal(run('mapPoints().stops[0].n'),2);
assert.equal(pick('omFilter={...omDefaults,day:"tomorrow",source:"ym_remi"}'),"YM-441");
assert.equal(pick('omFilter={...omDefaults,day:"past",kind:"ret"}'),"104-R");
assert.equal(pick('omFilter={...omDefaults};MAPF="none"'),"109,DL-12");
assert.equal(run('mapPoints().stops.length'),0);
assert.equal(pick('document.body.dataset.view="orders"'),"102");
assert.equal(run('JSON.stringify([DELIV,ORDERS,DROWS])===initial'),true);
assert.equal(run('omPoint(55,192)'),null);
assert.equal(run('omPoint(0,0)'),null);
run(`
  let callback, frame, data, resolve;
  const layer={setData:d=>data=d}, OMAP={getSource:()=>layer}, REDUCED=()=>false;
  const mapVisible=()=>true, performance={now:()=>0},requestAnimationFrame=f=>frame=f;
  const setTimeout=f=>callback=f,clearTimeout=()=>{};
  const fetch=()=>new Promise(ok=>resolve=()=>ok({json:async()=>({routes:[{geometry:{coordinates:[[37,55],[38,55],[39,55]]}}]})}));
  omRoute("a",[[55,37],[55,39]]);
  const pending=callback();
  omRoute("a",[]);
  resolve();
`);
(async()=>{
  await run("pending");
  assert.equal(run("frame"),undefined,"запоздалый маршрут не рисуется");
  await run('omRoute("b",[[55,37],[55,39]]);const second=callback();resolve();second');
  run('frame(210);const old=frame;omRoute("b",[]);old(800)');
  assert.equal(run("data.features.length"),0,"кадр старой линии не возвращается");
  console.log("test-manager-map: ok");
})().catch(err=>{console.error(err);process.exitCode=1});
