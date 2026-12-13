// Проверка реальных шаблонов на локальных заказах без доступа к таблицам.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = name => fs.readFileSync(__dirname + "/" + name, "utf8");
const index = read("index.html"), courier = read("courier.html"), dealers = read("dealers.js");
const ctx = vm.createContext({});
const run = src => vm.runInContext(src, ctx);
const part = (text, start, end) => {
  const i = text.indexOf(start), j = text.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  run(text.slice(i, j));
};
for (const file of ["config.js", "fbs.js", "days.js"]) run(read(file));
part(index, "const e = s =>", "const stage =");
run('const BADGE = {}, FOCUS = null, toIso = () => "", yandexMaps = () => "#", appleMaps = () => "#"; let OPEN = "DL-20";');
part(courier, "function telOf(", "\nfunction draw(");
const packs = "2 уп · VHP600001 Лилия Беж; 3 уп · VHFZ612001 Бетон; Клей (количество уточнить) | Всего упаковок: 5 | Вес 1С: 158,4 кг";
const row = Object.freeze({
  posting: "DL-20", cb: "УУЦБ-20", address: "Москва, ул. Примерная, 5", courier: "Михаил", date: "10.12.2099",
  status: "Согласован", comment: ctx.deliveryComment({time: "12–14", dealer: {price: 3500, cash: 900}}),
  courier_comment: ctx.courierComment({enroute: {at: "10.12 11:55"}}),
  packs, unload: "4-й этаж", pay: 2200, phone: "+70000000000", doc: {name: "demo.pdf"}
});
const view = ctx.cargoView(packs);
assert.equal(view.summary, "5 уп. · 158,4 кг по 1С · 3 позиции");
assert.equal(ctx.cargoView("2 уп · VHP600001 | Вес 1С: 72 кг").summary, "2 уп. · 72 кг по 1С");
assert.equal(ctx.cargoView("2 уп 60×60 + 3 уп 60×120").amount, "5 уп.");
assert.equal(ctx.cargoView("без коробок").summary, "без коробок");
assert.equal(ctx.cargoView("").summary, "—");
assert.equal(ctx.cargoDetails(ctx.cargoView("1 уп")), "");
assert.match(ctx.cargoDetails(ctx.cargoView("1 уп · <img>")), /&lt;img&gt;/);
const html = ctx.card(row, true, 1);
assert.match(html, /Вес 1С<\/span><b>158,4 кг/);
assert.match(html, /data-step="here"/);
assert.match(html, /Взять наличными/);
assert.match(html, /data-mmore="DL-20"/);
assert.match(html, /data-doc="DL-20"/);
assert.match(html, /Уточните количество/);
assert.doesNotMatch(html, /Всего упаковок:|3 500|3500/);
for (const name of ["VHP600001", "VHFZ612001", "Клей"]) {
  assert.equal(html.split(name).length, 2);
  assert.ok(html.indexOf(name) > html.indexOf("<details") && html.indexOf(name) < html.indexOf("</details>"));
}
const compact = ctx.card({...row, posting: "DL-21"});
assert.match(compact, /5 уп\. · 158,4 кг/);
assert.doesNotMatch(compact, /VHP600001/);
const cancelled = ctx.card({...row,status: "Отменён"});
assert.match(cancelled, /Отменён/);
assert.doesNotMatch(cancelled, /data-step|Доставлен/);
const manual = ctx.card({...row, packs: "3 уп 60×120"});
assert.doesNotMatch(manual, /Вес 1С/);
assert.match(manual, /~\d+ кг/);

run('let admin = false; const ADMIN = () => admin, DKEY = () => "demo", rowCourierName = r => r.courier, cChip = r => e(r.courier), DOCS = {"DL-20":{name:"demo.pdf"}};');
part(dealers,"const dlActive =", "const dlFromIso");
part(dealers,"function dlState(", "function openDlQuickDate(");
part(dealers,"const docOf =", "// how:");
part(dealers,"function dlCard(", "function dlKpis(");
part(index,"function compareWork(", "function orderCard(");
const dealer = ctx.dlCard(row, 0);
assert.equal(dealer.split("Михаил").length, 2);
assert.match(dealer, /В пути/);
assert.match(dealer, /5 уп\. · 158,4 кг/);
assert.match(dealer, /data-doc-open="DL-20"/);
assert.doesNotMatch(dealer, /VHP600001|Курьеру|2 200/);
run("admin = true");
assert.match(ctx.dlCard(row,0), /Курьеру/);
const late = {...row, posting:"DL-21", date:"01.01.2001"};
const undated = {...row, posting:"DL-22", date:"", courier:""};
const unaccepted = {...row, posting:"DL-23", status:"Новый", courier_comment:""};
assert.deepEqual(ctx.dlSort([row,undated,late,unaccepted],false),[late,undated,unaccepted,row]);
assert.match(ctx.dlCard(undated,1), /data-dquick/);
assert.match(ctx.dlCard(undated,1), /data-dsend/);
assert.match(ctx.dlCard(late,0), /Дата прошла/);
assert.equal(ctx.dlSort([row,late],true)[0],row);
ctx.DELIV = {a:row,b:unaccepted,c:late};
const work = ["a","b","c"].map(k=>[{posting_number:k},0,{late:k==="c"}]);
assert.equal(work.sort(ctx.compareWork).map(x=>x[0].posting_number).join(""),"cba");
console.log("Карточки курьера и менеджера, состав 1С, приоритеты, доступ к суммам — OK");
