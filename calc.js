// Расчёт юнит-экономики — копия calc() из ../app.py (формула 5 окт 2026). Меняешь одно — меняй и другое.
// cost — цена закупки за упаковку; в calc() берётся из настроек (RATES.cost6060M2 / cost60120M2, ₽ за м²) через packCost()
const FORMATS = {
  "60×60": { m2: 1.80, cost: 1602, floor: 1000, floorOpt: 1000 },
  "60×120": { m2: 1.44, cost: 1512, floor: 1300, floorOpt: 1265 },
};
const OPT_FROM_PACKS = 20, POSTING_FEE = 20, VAT = 0.22, EDGE_RUB_M2 = 50;

// Ставки расчёта «руб м2»: обновляются раз в месяц в Настройки → «Ставки расчёта ₽/м²» (localStorage "oz_rates").
// Проценты — от цены продавца (products[].price). Реклама ноября 2026 ≈ 6% от цены продавца (9,8% от реализации).
const RATES_KEY = "oz_rates";
const DEFAULT_RATES = {
  adPct: 3.0,           // реклама, % от цены продавца (после урезания CPC 15.12.2026: 72k -> 34k/нед)
  otherPct: 0.8,        // прочие удержания (логистика, штрафы, Premium…), % от цены продавца
  acquiringPct: 1.24,   // эквайринг, % от цены продавца
  minMarginPct: 5,      // минимальная маржа с м² после всех удержаний и закупки, % от цены продавца за м²
  cost6060M2: 890,      // закупка 60×60, ₽ за м² (1 602 ₽ за упаковку 1,8 м²)
  cost60120M2: 1050,    // закупка 60×120, ₽ за м² (1 512 ₽ за упаковку 1,44 м²)
};
let RATES = Object.assign({}, DEFAULT_RATES);
function cleanRates(o) {
  const out = Object.assign({}, DEFAULT_RATES);
  for (const k of Object.keys(DEFAULT_RATES)) {
    const v = o && o[k] !== "" && o[k] != null ? Number(String(o[k]).replace(",", ".")) : NaN;
    if (Number.isFinite(v) && v >= 0) out[k] = v;
  }
  return out;
}
function getRates() { return Object.assign({}, RATES); }
function setRates(o, persist = true) {
  RATES = cleanRates(o);
  if (persist) { try { localStorage.setItem(RATES_KEY, JSON.stringify(RATES)); } catch {} }
  return getRates();
}
function resetRates() {
  RATES = Object.assign({}, DEFAULT_RATES);
  try { localStorage.removeItem(RATES_KEY); } catch {}
  return getRates();
}
try { const saved = JSON.parse(localStorage.getItem(RATES_KEY) || "null"); if (saved) RATES = cleanRates(saved); } catch {}
const pctText = x => String(Math.round(x * 100) / 100).replace(".", ",");
// Закупка за упаковку из настройки «₽ за м²»
function packCost(fmt) {
  const f = FORMATS[fmt], perM2 = fmt === "60×120" ? RATES.cost60120M2 : RATES.cost6060M2;
  return Math.round(perM2 * f.m2 * 100) / 100;
}

function tileFormat(offerId, name) {
  const text = `${offerId} ${name}`.toLowerCase().replace(/[xх]/g, "×");
  if (offerId.includes("612") || text.includes("60×120")) return "60×120";
  if (offerId.includes("600") || text.includes("60×60")) return "60×60";
  return null;
}

function isFbsPosting(posting) {
  return !!(posting && (posting.tpl_integration_type === "ozon" ||
    (posting.delivery_method || {}).warehouse_id === 1020005035230080 ||
    (posting.delivery_method || {}).tpl_provider === "Доставка Ozon"));
}

// adRub: null/undefined — реклама по ставке из настроек (RATES.adPct от цены продавца); число — явная сумма в рублях
function calc(posting, prices, adRub = null, ppzFee = 0) {
  const lines = [];
  const t = { sales: 0, commission: 0, acquiring: 0, other: 0, cost: 0, m2: 0, packs: 0 };
  const fbs = isFbsPosting(posting);
  for (const p of posting.products) {
    const fmt = tileFormat(p.offer_id, p.name);
    if (!fmt) throw new Error(`Не плитка 60×60/60×120: ${p.offer_id} — расчёт ₽/м² не применим`);
    // /v3/posting/fbs/get отдаёт цену строкой, /v4/posting/fbs/list — объектом {amount, currency}
    const f = FORMATS[fmt], qty = p.quantity, price = parseFloat(p.price?.amount ?? p.price);
    const info = prices[p.offer_id] || {};
    const comms = info.commissions || {};
    const pct = (fbs ? comms.sales_percent_fbs : comms.sales_percent_rfbs) || comms.sales_percent_rfbs || comms.sales_percent_fbs || 51;
    const boost = ((info.marketing_actions || {}).actions || [])
      .some(a => (a.title || "").toLowerCase().includes("бустинг"));
    const sales = price * qty;
    const line = { offer_id: p.offer_id, name: p.name, fmt, qty, price, m2: f.m2 * qty, price_m2: price / f.m2,
      pct, boost, sales, commission: sales * pct / 100, acquiring: sales * RATES.acquiringPct / 100, other: sales * RATES.otherPct / 100, cost: packCost(fmt) * qty };
    lines.push(line);
    for (const k of ["sales", "commission", "acquiring", "other", "cost", "m2"]) t[k] += line[k];
    t.packs += qty;
  }
  t.fee = POSTING_FEE;
  t.ad = adRub == null ? t.sales * RATES.adPct / 100 : Number(adRub) || 0;
  t.balance = t.sales - t.commission - t.acquiring - t.other - t.ad - POSTING_FEE;
  t.vat_out = t.sales * VAT / (1 + VAT);
  t.vat_in_commission = t.commission * VAT / (1 + VAT);
  t.vat_in_cost = t.cost * VAT / (1 + VAT);
  // входной НДС 22/122 — с комиссии, закупки, рекламы и прочих удержаний (подтверждено владельцем 15.12.2026); эквайринг и сбор за отправление — без НДС
  t.vat_in_ad = t.ad * VAT / (1 + VAT);
  t.vat_in_other = t.other * VAT / (1 + VAT);
  t.vat = Math.max(0, t.vat_out - t.vat_in_commission - t.vat_in_cost - t.vat_in_ad - t.vat_in_other);
  t.payout = t.balance - t.vat;
  t.ppz_fee = Number(ppzFee) || 0;
  t.profit = t.payout - t.cost - t.ppz_fee;
  t.payout_clean = t.payout - t.ppz_fee;
  t.payout_m2 = t.payout_clean / t.m2;
  t.profit_m2 = t.profit / t.m2;
  // «руб м2» = на руки с м² после комиссии, эквайринга, прочих удержаний, рекламы и НДС, до закупки.
  // Маржа с м² = «руб м2» − закупка за м². Флаги: убыток / ниже минимума (RATES.minMarginPct от цены продавца за м²).
  t.cost_m2 = t.cost / t.m2;
  t.margin_m2 = t.payout_m2 - t.cost_m2;
  t.min_margin_m2 = t.sales / t.m2 * RATES.minMarginPct / 100;
  t.margin_flag = t.margin_m2 < 0 ? ["loss", "⚠️ убыток"]
    : t.margin_m2 < t.min_margin_m2 ? ["low", `⚠️ маржа ниже ${pctText(RATES.minMarginPct)}%`] : null;

  const fmts = new Set(lines.map(l => l.fmt));
  const opt = t.packs >= OPT_FROM_PACKS;
  t.floor = Math.max(...[...fmts].map(x => opt ? FORMATS[x].floorOpt : FORMATS[x].floor));
  t.opt = opt && fmts.has("60×120");
  t.status = t.payout_m2 < t.floor ? ["red", "🔴 Ниже порога"]
    : t.payout_m2 < t.floor + EDGE_RUB_M2 ? ["yellow", "🟡 На грани порога"] : ["green", "🟢 Выше порога"];

  const prr = posting.prr_option || {};
  t.delivery = parseFloat(posting.delivery_price || 0);
  t.lift = parseFloat(prr.price || 0);
  t.lift_note = ({ lift: "лифт", stairs: "без лифта" })[prr.code] || prr.code || "";
  if (prr.floor) t.lift_note += `, этаж ${prr.floor}`;
  t.is_fbs = fbs;
  return [lines, t];
}

// «Керамогранит Джозефина Полиш 60х60 глянцевый…» → «Керамогранит Джозефина Полиш 60х60»
function shortName(name) {
  const m = name.match(/^.*?60\s*[xх×]\s*(?:120|60)/i);
  return m ? m[0] : name;
}

// Текст для кнопки «Скопировать»: блок на каждый товар отправления.
// ponytail: товар считается как отдельное отправление (сбор 20 ₽ на каждый) — расхождение копейки на м² в смешанных заказах
function copyText(posting, prices) {
  return posting.products.map(p => {
    const [, t] = calc({ ...posting, products: [p] }, prices);
    const flag = t.margin_flag ? "\n" + t.margin_flag[1] : "";
    return `${p.quantity} уп, ${p.offer_id}\n${shortName(p.name)}\n${Math.round(t.payout_m2)} руб м2 (после НДС)${flag}\nпродажа озон`;
  }).join("\n\n");
}

if (typeof module !== "undefined") module.exports = { calc, tileFormat, shortName, copyText, isFbsPosting, getRates, setRates, resetRates, DEFAULT_RATES, FORMATS };
