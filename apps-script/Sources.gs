/**
 * Sources.gs — источники заказов для программы доставки (кроме Ozon ООО «Алмалы-Керамик», который страница
 * менеджера читает сама своим ключом):
 *   ozon_almaly — Ozon ООО «Алмалы-Керамик» (по умолчанию для старых и пустых не-дилерских строк);
 *   ozon_remi   — Ozon «Рэми Керамик» (ИП Гусейнова Э. Л.), Client-Id 6346369 — ключ только здесь, в браузер не уходит;
 *   ym_remi     — Яндекс Маркет «Рэми Керамик», кампания 149354524 (DBS), номер в листе «Доставки» — YM-<orderId>;
 *   dealer      — дилерские DL-0001.
 *
 * Секретов в файле нет: всё из свойств скрипта (Файл → Настройки проекта → Свойства скрипта):
 *   REMI_OZON_CLIENT_ID, REMI_OZON_API_KEY, REMI_OZON_FBS_WAREHOUSES (необязательно: ID/названия складов FBS через запятую —
 *   такие отправления курьеру не уходят), YM_API_KEY, YM_BUSINESS_ID (216829992), YM_CAMPAIGN_ID (149354524).
 *
 * Действия (подключены в courierRoute из Couriers.gs):
 *   sources_meta, remi_ozon_list, remi_ozon_proxy, ym_orders — только ключ менеджера (admin);
 *   ym_deliver — менеджер или курьер, у которого этот YM-заказ; update со статусом «Доставлен» по YM-… закрывает заказ в ЯМ сам.
 * Курьеры, склад Щитниково и автораспределение (MC_choose) — общие для всех источников. FBS 1020005035230080 курьеру — никогда.
 */

var SRC_IDS = ["ozon_almaly", "ozon_remi", "ym_remi", "dealer"];
var SRC_LABELS = {ozon_almaly: "Алмалы Ozon", ozon_remi: "Рэми Ozon", ym_remi: "Яндекс Маркет", dealer: "Дилер"};
var SRC_DEFAULT = "ozon_almaly";
var SRC_OZON_API = "https://api-seller.ozon.ru";
var SRC_YM_API = "https://api.partner.market.yandex.ru";
var SRC_YM_BUSINESS_DEFAULT = "216829992";
var SRC_YM_CAMPAIGN_DEFAULT = "149354524";
var SRC_REMI_CLIENT_DEFAULT = "6346369";
/** Что страница менеджера может спросить у Ozon «Рэми Керамик» через скрипт — больше ничего */
var SRC_REMI_PROXY_PATHS = ["/v3/posting/fbs/get", "/v4/product/info/attributes", "/v5/product/info/prices",
  "/v2/fbs/posting/delivered", "/v2/posting/fbs/package-label"];
var SRC_REMI_DAYS = 90;
var SRC_YM_DAYS = 60;
var SRC_YM_KEEP = ["PROCESSING", "DELIVERY", "PICKUP", "DELIVERED", "CANCELLED"];
/** Типы ЭАПП, при которых для передачи заказа нужен код (OrderDeliveryEacType). MERCHANT_TO_COURIER — невыкуп, не доставка. */
var SRC_YM_EAC_NEED = ["COURIER_TO_MERCHANT", "CHECKING_BY_MERCHANT"];

/* ================= Чистые функции (проверяются в Node) ================= */

function SRC_isYmPosting(posting) { return /^YM-\d+(-R)?$/i.test(String(posting || "").trim()); }
function SRC_isDlPosting(posting) { return /^DL-\d+$/.test(String(posting || "").trim()); }
function SRC_ymOrderId(posting) { var m = /^YM-(\d+)/i.exec(String(posting || "").trim()); return m ? m[1] : ""; }

/** JSON из строки «Ozon: {...}» комментария (там же src и eac_required) */
function SRC_commentMeta(comment) {
  var lines = String(comment || "").split("\n");
  for (var i = 0; i < lines.length; i++) if (lines[i].indexOf("Ozon: ") === 0) {
    try { var o = JSON.parse(lines[i].slice(6)); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; }
  }
  return {};
}
function SRC_alias_(s) {
  s = String(s || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "";
  if (SRC_IDS.indexOf(s) >= 0) return s;
  if (/^(ym|yandex|ям|яндекс|ym_remi|market)/.test(s)) return "ym_remi";
  if (/remi|рэми|реми/.test(s)) return "ozon_remi";
  if (/almal|алмал|^ozon$/.test(s)) return "ozon_almaly";
  if (/^(dl|dealer|дилер)/.test(s)) return "dealer";
  return "";
}
/** Источник строки: DL-… → dealer, YM-… → ym_remi, иначе колонка «Источник» / src в «Ozon: {...}», по умолчанию ozon_almaly */
function SRC_normSource(source, posting, comment) {
  if (SRC_isDlPosting(posting)) return "dealer";
  if (SRC_isYmPosting(posting)) return "ym_remi";
  var s = SRC_alias_(source) || SRC_alias_(SRC_commentMeta(comment).src);
  if (s === "dealer" || s === "ym_remi") s = "";  // не DL- и не YM- номер не может быть дилерским или из ЯМ
  return s || SRC_DEFAULT;
}
function SRC_label(id) { return SRC_LABELS[id] || SRC_LABELS[SRC_DEFAULT]; }
function SRC_list_(raw) { return String(raw || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean); }
/** Склад FBS магазина «Рэми Керамик» (свойство REMI_OZON_FBS_WAREHOUSES)? Такие отправления курьеру не уходят. */
function SRC_isRemiFbs(warehouseId, warehouseName, listRaw) {
  var list = SRC_list_(listRaw !== undefined ? listRaw : SRC_prop_("REMI_OZON_FBS_WAREHOUSES"));
  if (!list.length) return false;
  var id = String(warehouseId == null ? "" : warehouseId).trim(), name = String(warehouseName || "").trim().toLowerCase();
  return list.some(function (x) { return (id && x === id) || (name && x.toLowerCase() === name); });
}

function SRC_pad_(n) { return (n < 10 ? "0" : "") + n; }
/** Date → «ДД-ММ-ГГГГ» по Москве (формат дат API Маркета) */
function SRC_ymDate(d) {
  var m = new Date(d.getTime() + 3 * 3600e3);
  return SRC_pad_(m.getUTCDate()) + "-" + SRC_pad_(m.getUTCMonth() + 1) + "-" + m.getUTCFullYear();
}
/** «ДД-ММ-ГГГГ[ ЧЧ:ММ[:СС]]» (МСК) → ISO с +03:00; пусто — "" */
function SRC_ymIso(dmy, hm) {
  var m = /^(\d\d)-(\d\d)-(\d{4})(?:\s+(\d\d):(\d\d)(?::(\d\d))?)?/.exec(String(dmy || "").trim());
  if (!m) return "";
  var t = /^(\d\d):(\d\d)/.exec(String(hm || "")) || (m[4] ? [0, m[4], m[5]] : [0, "00", "00"]);
  return m[3] + "-" + m[2] + "-" + m[1] + "T" + t[1] + ":" + t[2] + ":" + (m[6] && !hm ? m[6] : "00") + "+03:00";
}
/** Окна по 30 дней (ограничение getOrders) на последние days дней; toDate — не включительно, поэтому до завтра */
function SRC_ymWindows(now, days) {
  var out = [], day = 864e5, end = new Date(now.getTime() + day), left = days || SRC_YM_DAYS;
  while (left > 0) {
    var span = Math.min(30, left), from = new Date(end.getTime() - span * day);
    out.push({fromDate: SRC_ymDate(from), toDate: SRC_ymDate(end)});
    end = from; left -= span;
  }
  return out;
}
/** Статус ЯМ → статус в духе Ozon, который понимает страница (STAGES в index.html) */
function SRC_ymStatus(status, substatus) {
  var s = String(status || "").toUpperCase(), sub = String(substatus || "").toUpperCase();
  if (s === "DELIVERED") return "delivered";
  if (s === "CANCELLED" || s === "RETURNED" || s === "PARTIALLY_RETURNED") return "cancelled";
  if (s === "DELIVERY" || s === "PICKUP") return "delivering";
  if (s === "PROCESSING") return sub === "READY_TO_SHIP" || sub === "SHIPPED" ? "awaiting_deliver" : "awaiting_packaging";
  return "awaiting_packaging";
}
function SRC_ymEacRequired(order) {
  var t = String(((order || {}).delivery || {}).eacType || "").toUpperCase();
  return SRC_YM_EAC_NEED.indexOf(t) >= 0;
}
function SRC_ymAddress_(ad) {
  ad = ad || {};
  var bits = [ad.city, ad.street, ad.house && "д. " + ad.house, ad.block && "к. " + ad.block,
    ad.building && "стр. " + ad.building, ad.estate && "вл. " + ad.estate, ad.apartment && "кв. " + ad.apartment];
  return bits.filter(function (x) { return x && String(x).trim(); }).join(", ");
}
/**
 * Заказ ЯМ (OrderDTO из GET /v2/campaigns/{campaignId}/orders) → отправление в формате Ozon для index.html.
 * buyer — необязательно, ответ /buyer (OrderBuyerInfoDTO: phone, firstName, lastName…).
 */
function SRC_ymMap(order, buyer) {
  order = order || {}; buyer = buyer || {};
  var d = order.delivery || {}, ad = d.address || {}, gps = ad.gps || {}, dates = d.dates || {}, ob = order.buyer || {};
  var name = [buyer.lastName || ob.lastName, buyer.firstName || ob.firstName].filter(Boolean).join(" ") || ad.recipient || "";
  var phone = String(buyer.phone || ad.phone || "").trim();
  var extra = [ad.entrance && "подъезд " + ad.entrance, ad.entryphone && "домофон " + ad.entryphone, ad.floor && "этаж " + ad.floor]
    .filter(Boolean).join(", ");
  var comment = [extra, String(order.notes || "").trim()].filter(Boolean).join(". ");
  var begin = SRC_ymIso(dates.fromDate, dates.fromTime), end = SRC_ymIso(dates.toDate || dates.fromDate, dates.toTime);
  var deliveryPrice = Number(order.deliveryTotal || d.price || 0) || 0;
  var products = (order.items || []).map(function (it) {
    var price = it.buyerPrice != null ? it.buyerPrice : it.price;
    return {offer_id: String(it.offerId || ""), name: String(it.offerName || it.offerId || ""), quantity: Number(it.count) || 0,
      price: String(price != null ? price : 0), sku: String(it.shopSku || it.offerId || ""), currency_code: "RUB"};
  });
  return {
    posting_number: "YM-" + order.id,
    order_number: String(order.id || ""),
    order_id: String(order.id || ""),
    _source: "ym_remi",
    _ym_order_id: String(order.id || ""),
    status: SRC_ymStatus(order.status, order.substatus),
    substatus: "",
    ym_status: String(order.status || ""),
    ym_substatus: String(order.substatus || ""),
    in_process_at: SRC_ymIso(order.creationDate),
    shipment_date: begin,
    delivery_date: String(dates.fromDate || "").replace(/-/g, "."),
    window: dates.fromTime ? String(dates.fromTime).slice(0, 5) + (dates.toTime ? "–" + String(dates.toTime).slice(0, 5) : "") : "",
    delivery_price: String(deliveryPrice),
    lift_price: d.liftPrice != null ? String(d.liftPrice) : "",
    lift_type: String(d.liftType || ""),
    eac_required: SRC_ymEacRequired(order),
    eac_type: String(d.eacType || ""),
    customer: {name: name, phone: phone, address: {address_tail: SRC_ymAddress_(ad), city: String(ad.city || ""), comment: comment,
      latitude: gps.latitude != null ? gps.latitude : "", longitude: gps.longitude != null ? gps.longitude : ""}},
    addressee: {name: name, phone: phone},
    delivery_method: {name: "Яндекс Маркет · DBS" + (d.serviceName ? " · " + d.serviceName : ""), warehouse: "Яндекс Маркет"},
    analytics_data: {delivery_date_begin: begin, delivery_date_end: end, city: String(ad.city || ""), region: String((d.region || {}).name || "")},
    products: products,
  };
}

/** Мета Ozon-отправления «Рэми Керамик»: свой источник, FBS-склады из свойства — прочь */
function SRC_remiPrepare(postings, fbsRaw) {
  return (postings || []).filter(function (p) {
    var dm = (p && p.delivery_method) || {};
    return p && !SRC_isRemiFbs(dm.warehouse_id, dm.warehouse || dm.warehouse_name, fbsRaw);
  }).map(function (p) { p._source = "ozon_remi"; return p; });
}

/* ================= Сеть: fetchFn(url, {method, headers, payload}) → {code, text} ================= */

function SRC_json_(text) { try { return JSON.parse(text || "null"); } catch (e) { return null; } }
function SRC_call_(fetchFn, url, method, headers, body) {
  var res = fetchFn(url, {method: method, headers: headers, payload: body === undefined ? undefined : JSON.stringify(body)});
  return {code: Number(res && res.code) || 0, text: String(res && res.text || ""), body: SRC_json_(res && res.text)};
}
function SRC_ozonWith(fetchFn, cfg, path, payload) {
  if (!cfg.remiKey || !cfg.remiClient) throw new Error("Ozon «Рэми Керамик» не подключён: задайте REMI_OZON_CLIENT_ID и REMI_OZON_API_KEY");
  var r = SRC_call_(fetchFn, SRC_OZON_API + path, "post", {"Client-Id": cfg.remiClient, "Api-Key": cfg.remiKey}, payload || {});
  if (r.code < 200 || r.code >= 300) throw new Error("Ozon Рэми " + path + ": " + r.code + " " + r.text.slice(0, 200));
  return r.body || {};
}
/** Список отправлений Рэми за 90 дней (как loadOrders в index.html) + цены; без ключа — пустой список, без ошибки */
function SRC_remiListWith(fetchFn, cfg, now) {
  var out = {ok: true, configured: !!(cfg.remiKey && cfg.remiClient), source: "ozon_remi", client_id: cfg.remiClient || "", postings: [], prices: {}};
  if (!out.configured) return out;
  try {
    var to = now || new Date(), filter = {since: new Date(to.getTime() - SRC_REMI_DAYS * 864e5).toISOString().slice(0, 19) + "Z",
      to: to.toISOString().slice(0, 19) + "Z"};
    var cursor = "", guard = 0, all = [];
    do {
      var req = {filter: filter, limit: 100, sort_dir: "DESC"};
      if (cursor) req.cursor = cursor;
      var r = SRC_ozonWith(fetchFn, cfg, "/v4/posting/fbs/list", req);
      all = all.concat(r.postings || (r.result && r.result.postings) || []);
      cursor = r.has_next ? r.cursor || "" : "";
    } while (cursor && ++guard < 30);
    out.postings = SRC_remiPrepare(all, cfg.remiFbs);
    var offers = [];
    out.postings.forEach(function (p) { (p.products || []).forEach(function (x) { if (x.offer_id && offers.indexOf(x.offer_id) < 0) offers.push(x.offer_id); }); });
    for (var i = 0; i < offers.length; i += 100) {
      try {
        var pr = SRC_ozonWith(fetchFn, cfg, "/v5/product/info/prices", {filter: {offer_id: offers.slice(i, i + 100), visibility: "ALL"}, limit: 100});
        (pr.items || []).forEach(function (it) { out.prices[it.offer_id] = it; });
      } catch (e) { /* цены необязательны */ }
    }
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
}
function SRC_remiProxyWith(fetchFn, cfg, path, payload) {
  path = String(path || "");
  if (SRC_REMI_PROXY_PATHS.indexOf(path) < 0) throw new Error("Запрос к Ozon Рэми не разрешён: " + path);
  return SRC_ozonWith(fetchFn, cfg, path, payload || {});
}

function SRC_ymHeaders_(cfg) { return {"Api-Key": cfg.ymKey}; }
function SRC_ymUrl_(cfg, tail) { return SRC_YM_API + "/v2/campaigns/" + encodeURIComponent(cfg.ymCampaign) + tail; }
/** Заказы кампании DBS за 60 дней (окна по 30 дней, пагинация pageToken) → формат Ozon. Телефон — из /buyer у заказов в работе. */
function SRC_ymOrdersWith(fetchFn, cfg, now, opt) {
  opt = opt || {};
  var out = {ok: true, configured: !!cfg.ymKey, source: "ym_remi", business_id: cfg.ymBusiness, campaign_id: cfg.ymCampaign, orders: []};
  if (!out.configured) return out;
  try {
    var seen = {}, raw = [];
    SRC_ymWindows(now || new Date(), SRC_YM_DAYS).forEach(function (w) {
      var token = "", guard = 0;
      do {
        var q = "?fromDate=" + w.fromDate + "&toDate=" + w.toDate + "&limit=50" + (token ? "&pageToken=" + encodeURIComponent(token) : "");
        var r = SRC_call_(fetchFn, SRC_ymUrl_(cfg, "/orders" + q), "get", SRC_ymHeaders_(cfg));
        if (r.code < 200 || r.code >= 300) throw new Error("Яндекс Маркет /orders: " + r.code + " " + r.text.slice(0, 200));
        ((r.body || {}).orders || []).forEach(function (o) {
          if (!o || o.id == null || seen[o.id] || SRC_YM_KEEP.indexOf(String(o.status)) < 0) return;
          seen[o.id] = 1; raw.push(o);
        });
        token = ((r.body || {}).paging || {}).nextPageToken || "";
      } while (token && ++guard < 40);
    });
    var budget = opt.buyerLimit != null ? opt.buyerLimit : 30;
    out.orders = raw.map(function (o) {
      var buyer = null;
      if (o.status === "PROCESSING" || o.status === "DELIVERY") {
        var ck = "ym_buyer_" + o.id, hit = null;
        try { hit = opt.cache ? opt.cache.get(ck) : null; } catch (e) { hit = null; }
        if (hit) buyer = SRC_json_(hit);
        else if (budget > 0) {
          budget--;
          try {
            var b = SRC_call_(fetchFn, SRC_ymUrl_(cfg, "/orders/" + encodeURIComponent(o.id) + "/buyer"), "get", SRC_ymHeaders_(cfg));
            if (b.code >= 200 && b.code < 300) buyer = (b.body || {}).result || null;
            if (buyer && opt.cache) opt.cache.put(ck, JSON.stringify(buyer), 21600);  // 6 ч: фоновая сверка не дёргает /buyer заново
          } catch (e) { buyer = null; }
        }
      }
      return SRC_ymMap(o, buyer);
    });
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
}
/**
 * Закрыть заказ ЯМ: (код ЕАС → PUT …/verifyEac) → PUT …/status {order: {status: "DELIVERED"}}.
 * opt.eac_required и нет кода — ничего не шлём, просим код. Уже DELIVERED в ЯМ — ok, already.
 */
function SRC_ymDeliverWith(fetchFn, cfg, orderId, eacCode, opt) {
  opt = opt || {};
  orderId = String(orderId || "").replace(/^YM-/i, "").replace(/-R$/i, "");
  if (!/^\d+$/.test(orderId)) return {ok: false, error: "Неверный номер заказа ЯМ"};
  if (!cfg.ymKey) return {ok: false, error: "Яндекс Маркет не подключён: задайте YM_API_KEY"};
  var code = String(eacCode == null ? "" : eacCode).trim();
  if (!code && opt.eac_required) return {ok: false, eac_required: true, error: "Нужен код получения ЯМ (ЕАС)"};
  var base = "/orders/" + encodeURIComponent(orderId);
  if (code) {
    var v = SRC_call_(fetchFn, SRC_ymUrl_(cfg, base + "/verifyEac"), "put", SRC_ymHeaders_(cfg), {code: code});
    var verdict = String((((v.body || {}).result) || {}).verificationResult || "");
    if (v.code < 200 || v.code >= 300 || verdict !== "ACCEPTED") {
      var left = (((v.body || {}).result) || {}).attemptsLeft;
      return {ok: false, eac_required: true, verdict: verdict || String(v.code),
        error: verdict === "NEED_UPDATE" ? "Попытки кончились — Маркет пришлёт покупателю новый код" : "Неверный код получения ЯМ" + (left != null ? " (осталось попыток: " + left + ")" : "")};
    }
  }
  var s = SRC_call_(fetchFn, SRC_ymUrl_(cfg, base + "/status"), "put", SRC_ymHeaders_(cfg), {order: {status: "DELIVERED"}});
  if (s.code >= 200 && s.code < 300) return {ok: true, delivered: true};
  var cur = SRC_call_(fetchFn, SRC_ymUrl_(cfg, base), "get", SRC_ymHeaders_(cfg));
  if (cur.code >= 200 && cur.code < 300 && String(((cur.body || {}).order || {}).status) === "DELIVERED") return {ok: true, delivered: true, already: true};
  if (!code && /eac|код подтвержд|verification code/i.test(s.text)) return {ok: false, eac_required: true, error: "Нужен код получения ЯМ (ЕАС)"};
  return {ok: false, error: "Яндекс Маркет: " + s.code + " " + s.text.slice(0, 200)};
}

/* ================= Apps Script ================= */

function SRC_prop_(k) {
  try { return typeof PropertiesService !== "undefined" ? String(PropertiesService.getScriptProperties().getProperty(k) || "").trim() : ""; }
  catch (e) { return ""; }
}
function SRC_cfg_() {
  return {remiClient: SRC_prop_("REMI_OZON_CLIENT_ID"), remiKey: SRC_prop_("REMI_OZON_API_KEY"), remiFbs: SRC_prop_("REMI_OZON_FBS_WAREHOUSES"),
    ymKey: SRC_prop_("YM_API_KEY"), ymBusiness: SRC_prop_("YM_BUSINESS_ID") || SRC_YM_BUSINESS_DEFAULT,
    ymCampaign: SRC_prop_("YM_CAMPAIGN_ID") || SRC_YM_CAMPAIGN_DEFAULT};
}
function SRC_fetch_(url, o) {
  var params = {method: o.method, headers: o.headers || {}, muteHttpExceptions: true};
  if (o.payload !== undefined) { params.payload = o.payload; params.contentType = "application/json"; }
  var r = UrlFetchApp.fetch(url, params);
  return {code: r.getResponseCode(), text: r.getContentText()};
}
function SRC_meta_() {
  var cfg = SRC_cfg_();
  return {sources: SRC_IDS.map(function (id) { return {id: id, label: SRC_label(id)}; }),
    ozon_remi: {configured: !!(cfg.remiKey && cfg.remiClient), client_id: cfg.remiClient || SRC_REMI_CLIENT_DEFAULT, fbs_warehouses: SRC_list_(cfg.remiFbs)},
    ym_remi: {configured: !!cfg.ymKey, business_id: cfg.ymBusiness, campaign_id: cfg.ymCampaign, model: "DBS"}};
}
function SRC_remiList_() { return SRC_remiListWith(SRC_fetch_, SRC_cfg_(), new Date()); }
function SRC_remiProxy_(path, payload) { return SRC_remiProxyWith(SRC_fetch_, SRC_cfg_(), path, payload); }
function SRC_ymOrders_() {
  var cache = null;
  try { cache = typeof CacheService !== "undefined" ? CacheService.getScriptCache() : null; } catch (e) { cache = null; }
  return SRC_ymOrdersWith(SRC_fetch_, SRC_cfg_(), new Date(), {cache: cache});
}
function SRC_ymDeliver_(orderId, eacCode, opt) { return SRC_ymDeliverWith(SRC_fetch_, SRC_cfg_(), orderId, eacCode, opt); }

/** Сухая проверка в редакторе: что подключено и сколько заказов видно (ключи не печатаются) */
function sourcesTest() {
  var meta = SRC_meta_(), remi = SRC_remiList_(), ym = SRC_ymOrders_();
  var info = {meta: meta, remi: {configured: remi.configured, postings: remi.postings.length, error: remi.error || ""},
    ym: {configured: ym.configured, orders: ym.orders.length, error: ym.error || ""}};
  console.log(JSON.stringify(info, null, 2));
  return info;
}

if (typeof module !== "undefined") module.exports = {SRC_IDS: SRC_IDS, SRC_LABELS: SRC_LABELS, SRC_REMI_PROXY_PATHS: SRC_REMI_PROXY_PATHS,
  SRC_isYmPosting: SRC_isYmPosting, SRC_ymOrderId: SRC_ymOrderId, SRC_commentMeta: SRC_commentMeta, SRC_normSource: SRC_normSource,
  SRC_label: SRC_label, SRC_isRemiFbs: SRC_isRemiFbs, SRC_ymDate: SRC_ymDate, SRC_ymIso: SRC_ymIso, SRC_ymWindows: SRC_ymWindows,
  SRC_ymStatus: SRC_ymStatus, SRC_ymEacRequired: SRC_ymEacRequired, SRC_ymMap: SRC_ymMap, SRC_remiPrepare: SRC_remiPrepare,
  SRC_remiListWith: SRC_remiListWith, SRC_remiProxyWith: SRC_remiProxyWith, SRC_ymOrdersWith: SRC_ymOrdersWith,
  SRC_ymDeliverWith: SRC_ymDeliverWith};
