// Себестоимость закупки: 890 ₽/м² (60×60), 1 050 ₽/м² (60×120). Запуск: node test-cost.cjs
const assert = require("assert");
const {calc} = require("./calc.js");
const mk = (offer, name, qty, price) => ({posting_number: "T-1", products: [{offer_id: offer, name, quantity: qty, price: String(price)}],
  delivery_method: {warehouse_id: 1}, tpl_integration_type: "non_integrated"});
const PR = o => ({[o]: {commissions: {sales_percent_rfbs: 51}}});

let [lines, t] = calc(mk("VHP600813", "Керамогранит Минерал Браун 60x60", 10, 3861), PR("VHP600813"));
assert.equal(lines[0].cost, 1602 * 10);                  // 890 ₽/м² × 1,8 м² = 1 602 ₽ за упаковку
const sales = 3861 * 10, commission = sales * .51, cost = 1602 * 10;
const vat = Math.max(0, (sales - commission - cost - sales * .06 - sales * .008) * .22 / 1.22);   // в #14: входной НДС и с рекламы 6%, и с прочего 0,8%
assert.ok(Math.abs(t.vat - vat) < 1e-6);                 // НДС считается по прежней формуле, но от новой закупки
assert.ok(Math.abs(t.profit - (t.payout - cost)) < 1e-6);

[lines] = calc(mk("VHF612122", "Керамогранит Травертин 60x120", 10, 3500), PR("VHF612122"));
assert.equal(lines[0].cost, 1512 * 10);                  // 1 050 ₽/м² × 1,44 м² = 1 512 ₽ за упаковку
console.log("test-cost: OK");
