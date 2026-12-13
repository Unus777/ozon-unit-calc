/* Алмалы Доставка — прототип v3. Только демо-данные в памяти: ничего не пишет ни в Ozon, ни в таблицу. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]; }); };
  var money = function (n) { return Math.round(+n || 0).toLocaleString("ru-RU").replace(/\u00a0/g, " "); };
  var I = {
    orders: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    dealers: '<svg viewBox="0 0 24 24"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg>',
    map: '<svg viewBox="0 0 24 24"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg>',
    pay: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="13" rx="3"/><path d="M2 10h20M6 15h4"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12Z"/><circle cx="12" cy="9" r="2.5"/></svg>',
    ret: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>'
  };

  // ---------- Демо-данные (реальный сценарий ЦБ-1374 + новые источники) ----------
  var COURIERS = {
    rashad: {id: "rashad", name: "Рашад", color: "#1D63ED", seen: "5 мин назад", x: 44, y: 62},
    mikhail: {id: "mikhail", name: "Михаил", color: "#0E9F6E", seen: "12 мин назад", x: 60, y: 24}
  };
  var SHOPS = {
    almaly: {short: "Алмалы", long: "Ozon · Алмалы Керамик", color: "#1D63ED"},
    remi: {short: "Рэми", long: "Ozon · Рэми Керамик", color: "#7C3AED"},
    ym: {short: "ЯМ", long: "Яндекс Маркет · DBS", color: "#F59E0B"},
    dealer: {short: "Дилер", long: "Дилерский заказ", color: "#0F172A"}
  };
  var ST = {ret: ["Возврат", "b-ret"], new: ["Новый", "b-new"], ok: ["Согласован", "b-ok"], way: ["В пути", "b-way"], done: ["Доставлен", "b-done"]};
  var ORDERS = [
    {id: "52834258-2674-1-R", cb: "ЦБ-1374", ret: true, st: "ret", shop: "almaly", courier: "rashad", when: "сегодня · 12–16",
      area: "Коммунарка", addr: "Коммунарка, Бачуринская ул., 11а к.1, кв. 279, под. 1, эт. 20", lift: "Лифт",
      client: "Лида Мартоян", phone: "+7 968 768-30-55", ext: "4872", tel: "+79687683055",
      items: [{q: "10 уп", n: "Керамогранит Каро Вайт 60×120 матовый белый", s: "VHF612816 · заявки 52834258-R1845..R1854 · из 29 уп"}],
      packs: "10 уп", fmt: "60×120", kg: 240, retState: "todo", price: "", date: "",
      note: "Перед забором обязательно позвонить клиенту, предупредить о заборе и заказать пропуск — 3 КПП, консьерж откроет дверь в подъезд.",
      origin: "Исходный заказ 52834258-2674-1 от 04.12 доставлял Рашад"},
    {id: "51209914-0031-1", cb: "ЦБ-1505", st: "way", shop: "almaly", courier: "mikhail", when: "сегодня · 10–14",
      area: "Балашиха", addr: "Балашиха, мкр. Железнодорожный, ул. Граничная, 16, кв. 42", lift: "Лифт",
      client: "Сергей Котов", phone: "+7 916 220-14-07", tel: "+79162201407",
      items: [{q: "6 уп", n: "Керамогранит Статуарио Gold 60×60 полированный", s: "STG6060P · 8,64 м²"}],
      packs: "6 уп", fmt: "60×60", kg: 156, delivery: 3200, date: "2026-12-13", doc: {n: "РН-004517", file: "Накладная_ЦБ-1505.pdf", size: "212 КБ"}},
    {id: "73001255-0918-1", cb: "ЦБ-1512", st: "new", shop: "remi", courier: "", when: "дата не назначена",
      area: "Москва", addr: "Москва, Люблинская ул., 151, подъезд 3, кв. 88", lift: "Без лифта · 4 эт.",
      client: "Алина Гусева", phone: "+7 925 004-77-31", tel: "+79250047731",
      items: [{q: "4 уп", n: "Керамогранит Онис Грей 60×120 сатин", s: "ONG612S · 5,76 м²"}],
      packs: "4 уп", fmt: "60×120", kg: 96, delivery: "", date: ""},
    {id: "YM-55501234", cb: "YM-55501234", st: "ok", shop: "ym", courier: "rashad", when: "завтра · 9–13",
      area: "Реутов", addr: "Реутов, Юбилейный пр-т, 58, кв. 17", lift: "Лифт",
      client: "Дмитрий Ершов", phone: "+7 903 551-60-12", tel: "+79035516012", eac: true,
      items: [{q: "8 уп", n: "Керамогранит Марбл Беж 60×60 матовый", s: "MRB6060M · 11,52 м²"}],
      packs: "8 уп", fmt: "60×60", kg: 208, delivery: 2600, date: "2026-12-14"},
    {id: "DL-1462", cb: "ЦБ-1462", st: "ok", shop: "dealer", courier: "mikhail", when: "сегодня · после 15", dealer: "Стройдвор Тверь", pickedInSheet: true,
      area: "Тверь", addr: "Тверь, Петербургское ш., 95, склад 4 (въезд с торца)", lift: "Разгрузка: рохля",
      client: "Олег (Стройдвор)", phone: "+7 920 167-33-90", tel: "+79201673390",
      items: [{q: "20 уп", n: "Керамогранит Каро Вайт 60×120 матовый белый", s: "VHF612816"}, {q: "12 уп", n: "Керамогранит Статуарио Gold 60×60", s: "STG6060P"}],
      packs: "32 уп", fmt: "60×120 + 60×60", kg: 792, delivery: 9500, date: "2026-12-13", doc: {n: "РН-004498", file: "ЦБ-1462_накладная_1С.pdf", size: "348 КБ"}}
  ];
  var DEALERS = [
    {name: "Стройдвор Тверь", city: "Тверь", open: 2, sum: 412000, last: "ЦБ-1462 · сегодня"},
    {name: "Керамика Плюс", city: "Балашиха", open: 1, sum: 186500, last: "ЦБ-1458 · 11.12"},
    {name: "ПлиткаМаркет", city: "Москва, Люблино", open: 0, sum: 94300, last: "ЦБ-1431 · 09.12"}
  ];
  var RET_STATES = [["todo", "Нужно забрать"], ["warned", "Клиент предупреждён"], ["picked", "Возврат забран"]];

  var S = {tab: "orders", filter: "all", q: "", open: null, draft: null};

  var byId = function (id) { return ORDERS.find(function (o) { return o.id === id; }); };
  var active = function () { return ORDERS.filter(function (o) { return o.st !== "done" && !(o.ret && o.retState === "picked"); }); };
  var loadOf = function (cid) { return ORDERS.filter(function (o) { return o.courier === cid && o.st !== "done"; }).length; };
  var cargo = function (o) { return [o.packs, o.fmt, "~" + money(o.kg) + " кг"].join(" · "); };
  var ava = function (c, cls) { return c ? '<span class="ava' + (cls ? " " + cls : "") + '" style="--cc:' + c.color + '">' + esc(c.name[0]) + "</span>" : '<span class="ava none">?</span>'; };

  // ---------- Тосты ----------
  var tt;
  function toast(t) { var el = $("toast"); el.textContent = t; el.classList.add("on"); clearTimeout(tt); tt = setTimeout(function () { el.classList.remove("on"); }, 2200); }

  // ---------- Навигация ----------
  var TABS = [["orders", "Заказы", I.orders], ["dealers", "Дилеры", I.dealers], ["map", "Карта", I.map], ["pay", "Выплаты", I.pay]];
  function drawNav() {
    var retN = ORDERS.filter(function (o) { return o.ret && o.retState !== "picked"; }).length;
    var html = TABS.map(function (t) {
      return '<button type="button" class="tab" data-tab="' + t[0] + '"' + (S.tab === t[0] ? ' aria-current="page"' : "") + ">" + t[2] + "<span>" + t[1] + "</span>" +
        (t[0] === "orders" && retN ? '<i class="dot">' + retN + "</i>" : "") + "</button>";
    }).join("");
    $("tabbar").innerHTML = html; $("sideNav").innerHTML = html;
  }
  var FILTERS = [["all", "Все"], ["ret", "Возвраты"], ["work", "В работе"], ["almaly", "Алмалы Ozon"], ["remi", "Рэми Ozon"], ["ym", "Яндекс Маркет"]];
  function pass(o) {
    var f = S.filter;
    if (f === "ret" && !o.ret) return false;
    if (f === "work" && (o.ret || o.st === "new" || o.st === "done")) return false;
    if ((f === "almaly" || f === "remi" || f === "ym") && o.shop !== f) return false;
    if (S.q) {
      var hay = [o.cb, o.id, o.addr, o.client, o.phone, o.dealer].join(" ").toLowerCase();
      if (hay.indexOf(S.q.toLowerCase()) < 0) return false;
    }
    return true;
  }
  function drawChips() {
    if (S.tab !== "orders") { $("chips").innerHTML = ""; return; }
    $("chips").innerHTML = FILTERS.map(function (f) {
      var n = f[0] === "ret" ? ORDERS.filter(function (o) { return o.ret && o.retState !== "picked"; }).length : 0;
      return '<button type="button" class="chip" role="tab" data-filter="' + f[0] + '" aria-selected="' + (S.filter === f[0]) + '">' + f[1] + (n ? '<span class="n red">' + n + "</span>" : "") + "</button>";
    }).join("");
  }
  function drawHead() {
    var a = active(), r = a.filter(function (o) { return o.ret; }).length, orders = a.length - r;
    var sub = {orders: orders + " активных" + (r ? " · " + r + " возврат" : ""), dealers: DEALERS.length + " дилера · " + DEALERS.reduce(function (s, d) { return s + d.open; }, 0) + " открытых заказа",
      map: "2 курьера на линии · " + a.length + " точек", pay: "Декабрь · неделя 7–13"}[S.tab];
    $("scrTitle").textContent = {orders: "Заказы", dealers: "Дилеры", map: "Карта", pay: "Выплаты"}[S.tab];
    $("scrSub").textContent = sub;
  }

  // ---------- Карточка заказа ----------
  function card(o) {
    var c = COURIERS[o.courier], sh = SHOPS[o.shop], st = ST[o.st];
    var retS = o.ret ? RET_STATES.find(function (x) { return x[0] === o.retState; })[1] : "";
    var qa = !c ? '<span class="qa pri">Назначить' + I.chev + "</span>" : '<span class="qa">' + (o.ret ? "Курьер" : "Открыть") + I.chev + "</span>";
    return '<button type="button" class="card' + (o.ret ? " ret" : "") + '" data-open="' + esc(o.id) + '" id="card-' + esc(o.id) + '">' +
      '<div class="c1"><span class="cb">' + esc(o.cb) + '</span><span class="badge ' + st[1] + '">' + st[0] + '</span><span class="shop" style="--sc:' + sh.color + '"><i></i>' + sh.short + "</span></div>" +
      '<div class="c2"><div class="addr">' + esc(o.addr) + '</div><div class="cargo">' + esc(cargo(o)) + (o.dealer ? " · " + esc(o.dealer) : "") + "</div>" +
      (o.ret ? '<div class="retline">Забрать ' + esc(o.packs) + " · цена " + (o.price ? money(o.price) + " ₽" : "договорная") + " · позвонить + пропуск 3 КПП" + (o.retState !== "todo" ? " · " + esc(retS.toLowerCase()) : "") + "</div>" : "") + "</div>" +
      '<div class="c3"><div class="who">' + ava(c) + '<div class="who-t"><b>' + (c ? esc(c.name) : "Курьер не назначен") + "</b><small>" + esc(o.when) + "</small></div></div>" + qa + "</div></button>";
  }
  function drawOrders() {
    var list = ORDERS.filter(pass);
    if (!list.length) return '<div class="empty"><b>Здесь пусто</b>Выберите «Все» или другой фильтр.</div>';
    var rets = list.filter(function (o) { return o.ret; }), rest = list.filter(function (o) { return !o.ret; });
    var sec = function (t, l) { return l.length ? '<h2 class="sec-h">' + t + "<em>" + l.length + '</em></h2><div class="list">' + l.map(card).join("") + "</div>" : ""; };
    return sec("Возвраты · забрать у клиента", rets) + sec("Заказы", rest);
  }
  function drawDealers() {
    return '<div class="list">' + DEALERS.map(function (d) {
      return '<button type="button" class="card" data-dealer="' + esc(d.name) + '"><div class="c1"><span class="cb">' + esc(d.name) + "</span>" + (d.open ? '<span class="badge b-new">' + d.open + " в работе</span>" : '<span class="badge b-done">нет заказов</span>') + "</div>" +
        '<div class="c2"><div class="addr">' + esc(d.city) + '</div><div class="cargo">Оборот за месяц: ' + money(d.sum) + " ₽</div></div>" +
        '<div class="c3"><div class="who"><div class="who-t"><b>Последний заказ</b><small>' + esc(d.last) + '</small></div></div><span class="qa">Открыть' + I.chev + "</span></div></button>";
    }).join("") + "</div>";
  }
  var PTS = {"52834258-2674-1-R": [30, 78], "51209914-0031-1": [78, 38], "73001255-0918-1": [42, 52], "YM-55501234": [70, 48], "DL-1462": [22, 16]};
  function drawMap() {
    var pins = active().map(function (o) {
      var p = PTS[o.id], c = COURIERS[o.courier];
      return '<button type="button" class="pin" data-open="' + esc(o.id) + '" style="left:' + p[0] + "%;top:" + p[1] + "%;--pc:" + (o.ret ? "#E5484D" : c ? c.color : "#94A3B8") + '"><b><i>' + (o.ret ? "↩" : (c ? c.name[0] : "?")) + "</i></b><small>" + esc(o.cb) + "</small></button>";
    }).join("");
    var cars = Object.keys(COURIERS).map(function (k) { var c = COURIERS[k]; return '<div class="car" style="left:' + c.x + "%;top:" + c.y + '%">' + ava(c) + esc(c.name) + " · " + esc(c.seen) + "</div>"; }).join("");
    var bg = '<svg class="bg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#E9EEF5"/><path d="M0 40 Q30 35 50 50 T100 45" stroke="#fff" stroke-width="3" fill="none"/><path d="M48 0 Q52 40 46 100" stroke="#fff" stroke-width="3" fill="none"/><path d="M0 75 L100 70" stroke="#fff" stroke-width="2" fill="none"/><path d="M15 0 L30 100" stroke="#fff" stroke-width="1.5" fill="none"/><ellipse cx="80" cy="82" rx="14" ry="8" fill="#D6E9D8"/><path d="M60 0 Q70 30 100 25" stroke="#CFE0F5" stroke-width="4" fill="none"/></svg>';
    return '<div class="map">' + bg + pins + cars + '</div><div class="legend"><span><i style="background:#1D63ED"></i>Рашад</span><span><i style="background:#0E9F6E"></i>Михаил</span><span><i style="background:#E5484D"></i>Возврат</span><span><i style="background:#94A3B8"></i>Не назначен</span></div>';
  }
  function drawPay() {
    var rows = [{c: COURIERS.rashad, n: 7, sum: 21400, paid: 12000}, {c: COURIERS.mikhail, n: 5, sum: 17800, paid: 17800}];
    var total = rows.reduce(function (s, r) { return s + r.sum; }, 0), debt = rows.reduce(function (s, r) { return s + r.sum - r.paid; }, 0);
    return '<div class="kpis"><div class="kpi"><span>Начислено</span><b>' + money(total) + ' ₽</b></div><div class="kpi"><span>К выплате</span><b>' + money(debt) + " ₽</b></div></div>" +
      rows.map(function (r) {
        var left = r.sum - r.paid;
        return '<div class="blk"><div class="pay">' + ava(r.c) + '<div class="who-t"><b>' + esc(r.c.name) + "</b><small>" + r.n + " доставок · выплачено " + money(r.paid) + ' ₽</small></div><span class="sum">' + money(r.sum) + " ₽</span></div>" +
          '<div class="bar"><i style="width:' + Math.round(r.paid / r.sum * 100) + '%"></i></div>' +
          '<div class="tot"><span>' + (left ? "Осталось выплатить" : "Всё выплачено") + "</span><b>" + (left ? money(left) + " ₽" : "✓") + "</b></div></div>";
      }).join("");
  }
  function draw() {
    drawNav(); drawChips(); drawHead();
    $("searchBox").hidden = !S.searchOn || S.tab !== "orders";
    $("screen").innerHTML = {orders: drawOrders, dealers: drawDealers, map: drawMap, pay: drawPay}[S.tab]();
  }

  // ---------- Шторка ----------
  function courierPicker(o, d) {
    var opts = Object.keys(COURIERS).map(function (k) {
      var c = COURIERS[k], n = loadOf(k) - (o.courier === k ? 1 : 0);
      return '<button type="button" class="cpick" data-pick="' + k + '" aria-pressed="' + (d.courier === k) + '">' + ava(c) + '<div class="who-t"><b>' + esc(c.name) + (o.courier === k ? " · сейчас везёт" : "") + "</b><small>" + (n ? "сегодня ещё " + n + " " + (n === 1 ? "точка" : n < 5 ? "точки" : "точек") : "свободен") + (c.seen ? " · " + esc(c.seen) : "") + '</small></div><span class="chk">' + I.check + "</span></button>";
    }).join("");
    opts += '<button type="button" class="cpick" data-pick="auto" aria-pressed="' + (d.courier === "auto") + '"><span class="ava auto">★</span><div class="who-t"><b>Автоподбор</b><small>Ближайший и наименее загруженный · Щитниково</small></div><span class="chk">' + I.check + "</span></button>";
    return '<div class="blk"><p class="blk-h">' + (o.ret ? "Кто заберёт" : "Кто повезёт") + '</p><div class="couriers">' + opts + "</div></div>";
  }
  function retSheet(o, d) {
    var seg = RET_STATES.map(function (s) { return '<button type="button" data-rstate="' + s[0] + '" aria-pressed="' + (d.retState === s[0]) + '">' + s[1] + "</button>"; }).join("");
    return '<div class="banner"><span class="ic">' + I.ret + "</span><div><b>Возврат товара от клиента</b><small>" + esc(o.id) + " · " + esc(o.origin) + "</small></div></div>" +
      '<div class="blk"><p class="blk-h">Статус возврата</p><div class="seg">' + seg + "</div></div>" +
      '<div class="blk"><p class="blk-h">Клиент</p><p class="big">' + esc(o.client) + '</p><a class="btn btn-call" href="tel:' + o.tel + "," + o.ext + '">' + I.phone + "Позвонить " + esc(o.phone) + ", доб. " + esc(o.ext) + "</a></div>" +
      '<div class="blk"><p class="blk-h">Адрес</p><p class="big">' + esc(o.addr) + '</p><p class="sub">' + esc(o.lift) + '</p><button type="button" class="btn btn-soft" data-tomap>' + I.pin + "Открыть на карте</button></div>" +
      '<div class="blk note"><p class="blk-h">Важно для курьера</p><p>' + esc(o.note) + "</p></div>" +
      '<div class="blk"><p class="blk-h">Забрать у клиента</p>' + itemsHtml(o) + "</div>" +
      courierPicker(o, d) +
      '<div class="blk"><p class="blk-h">Цена и дата забора</p><div class="row2"><label class="fl"><span>Цена возврата, ₽</span><input inputmode="numeric" id="fPrice" placeholder="Договорная" value="' + esc(d.price) + '"></label><label class="fl"><span>Дата забора</span><input type="date" id="fDate" value="' + esc(d.date) + '"></label></div><p class="sub" style="margin-top:8px">Пусто — цена по договорённости, курьер впишет свою в приложении.</p></div>' +
      '<button type="button" class="btn btn-danger" data-cancel>' + I.x + "Отменить возврат</button>";
  }
  function itemsHtml(o) {
    return '<ul class="items">' + o.items.map(function (i) { return '<li><span class="q">' + esc(i.q) + '</span><span class="nm">' + esc(i.n) + "<small>" + esc(i.s) + "</small></span></li>"; }).join("") + "</ul>" +
      '<div class="tot"><span>' + esc(o.fmt) + "</span><b>" + esc(o.packs) + " · ~" + money(o.kg) + " кг</b></div>";
  }
  function orderSheet(o, d) {
    var sh = SHOPS[o.shop], tags = [];
    if (o.pickedInSheet) tags.push('<span class="tag green">' + I.check + "выбран в таблице дилеров</span>");
    if (o.eac) tags.push('<span class="tag amber">Код ЕАС при вручении — ЯМ спросит</span>');
    if (o.shop === "ym") tags.push('<span class="tag blue">DBS · доставка из ЯМ ' + money(o.delivery) + " ₽</span>");
    if (o.dealer) tags.push('<span class="tag">' + esc(o.dealer) + "</span>");
    var doc = o.doc ? '<div class="doc"><span class="ic">PDF</span><div class="t"><b>' + esc(o.doc.file) + "</b><small>" + esc(o.doc.n) + " · " + esc(o.doc.size) + '</small></div><button type="button" class="link" data-doc>Открыть</button></div>'
      : '<div class="doc"><span class="ic" style="background:var(--line2);color:var(--mut)">1С</span><div class="t"><b>Накладная не прикреплена</b><small>Фото или PDF из 1С</small></div><button type="button" class="link" data-doc>Добавить</button></div>';
    return '<div class="blk"><div class="kv"><span>Магазин</span><b>' + sh.long + '</b></div><div class="kv"><span>Отправление</span><b>' + esc(o.id) + "</b></div>" + (tags.length ? '<div class="tags">' + tags.join("") + "</div>" : "") + "</div>" +
      '<div class="blk"><p class="blk-h">Клиент</p><p class="big">' + esc(o.client) + '</p><a class="btn btn-call" href="tel:' + o.tel + '">' + I.phone + "Позвонить " + esc(o.phone) + "</a></div>" +
      '<div class="blk"><p class="blk-h">Адрес</p><p class="big">' + esc(o.addr) + '</p><p class="sub">' + esc(o.lift) + '</p><button type="button" class="btn btn-soft" data-tomap>' + I.pin + "Маршрут</button></div>" +
      '<div class="blk"><p class="blk-h">Состав и вес</p>' + itemsHtml(o) + "</div>" +
      '<div class="blk"><p class="blk-h">Документ 1С (накладная)</p>' + doc + "</div>" +
      courierPicker(o, d) +
      '<div class="blk"><p class="blk-h">Доставка</p><div class="row2"><label class="fl"><span>Доставка, ₽</span><input inputmode="numeric" id="fPrice" placeholder="0" value="' + esc(d.price) + '"></label><label class="fl"><span>Дата доставки</span><input type="date" id="fDate" value="' + esc(d.date) + '"></label></div></div>' +
      '<div class="row2"><button type="button" class="btn btn-ghost" data-delivered>' + I.check + 'Доставлен</button><button type="button" class="btn btn-danger" data-mkret>' + I.ret + "Возврат</button></div>";
  }
  function openSheet(id) {
    var o = byId(id); if (!o) return;
    S.open = id;
    S.draft = {courier: o.courier, retState: o.retState, price: o.ret ? o.price : (o.delivery || ""), date: o.date || ""};
    renderSheet();
    $("sheetWrap").hidden = false; document.body.classList.add("lock");
    requestAnimationFrame(function () { requestAnimationFrame(function () { $("sheetWrap").classList.add("open"); }); });
  }
  function renderSheet() {
    var o = byId(S.open), d = S.draft, st = ST[o.st], keep = $("sheet").querySelector(".sh-body"), top = keep ? keep.scrollTop : 0;
    $("sheet").innerHTML = '<div class="grab" data-close></div><div class="sh-head"><div class="t"><h2>' + esc(o.cb) + '<span class="badge ' + st[1] + '">' + st[0] + "</span></h2><p>" + esc(SHOPS[o.shop].short) + " · " + esc(o.when) + '</p></div><button type="button" class="ibtn" data-close aria-label="Закрыть">' + I.x + "</button></div>" +
      '<div class="sh-body">' + (o.ret ? retSheet(o, d) : orderSheet(o, d)) + "</div>" +
      '<div class="sh-foot"><button type="button" class="btn btn-pri" data-save>Сохранить</button></div>';
    $("sheet").querySelector(".sh-body").scrollTop = top;
  }
  function closeSheet() {
    $("sheetWrap").classList.remove("open"); document.body.classList.remove("lock");
    setTimeout(function () { if (!$("sheetWrap").classList.contains("open")) $("sheetWrap").hidden = true; }, 300);
    S.open = null;
  }
  function flash(id) { var el = document.getElementById("card-" + id); if (el) { el.scrollIntoView({block: "center", behavior: "smooth"}); el.classList.add("hl"); setTimeout(function () { el.classList.remove("hl"); }, 1600); } }
  function save() {
    var o = byId(S.open), d = S.draft, msg = "Сохранено ✓";
    d.price = ($("fPrice") || {}).value || ""; d.date = ($("fDate") || {}).value || "";
    var cid = d.courier === "auto" ? (loadOf("rashad") - (o.courier === "rashad") <= loadOf("mikhail") - (o.courier === "mikhail") ? "rashad" : "mikhail") : d.courier;
    if (cid && cid !== o.courier) { o.courier = cid; msg = "Передано " + (cid === "rashad" ? "Рашаду" : "Михаилу") + " ✓"; if (o.st === "new") { o.st = "ok"; o.when = d.date ? "дата " + d.date.split("-").reverse().slice(0, 2).join(".") : "сегодня"; } }
    if (o.ret) { o.retState = d.retState; o.price = d.price.replace(/\D/g, ""); } else o.delivery = d.price;
    o.date = d.date;
    closeSheet(); draw(); toast(msg); flash(o.id);
  }

  // ---------- События ----------
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("button, a, [data-close]"); if (!t) return;
    var ds = t.dataset;
    if ("close" in ds) { closeSheet(); return; }
    if (ds.tab) { S.tab = ds.tab; window.scrollTo(0, 0); draw(); return; }
    if (ds.filter) { S.filter = ds.filter; draw(); return; }
    if (ds.open) { openSheet(ds.open); return; }
    if (ds.dealer) { var dl = ORDERS.find(function (o) { return o.dealer === ds.dealer; }); if (dl) openSheet(dl.id); else toast("У дилера нет открытых заказов"); return; }
    if (ds.pick) { S.draft.courier = ds.pick; renderSheet(); toast(ds.pick === "auto" ? "Автоподбор выберет курьера" : "Выбран " + COURIERS[ds.pick].name + " — нажмите «Сохранить»"); return; }
    if (ds.rstate) { S.draft.retState = ds.rstate; renderSheet(); return; }
    if ("save" in ds) { save(); return; }
    if ("tomap" in ds) { closeSheet(); S.tab = "map"; draw(); return; }
    if ("doc" in ds) { toast("Прототип: здесь откроется накладная 1С"); return; }
    if ("delivered" in ds) { var o = byId(S.open); o.st = "done"; o.when = "доставлен сегодня"; closeSheet(); draw(); toast(o.cb + " доставлен ✓"); return; }
    if ("mkret" in ds) { toast("Прототип: создаст строку возврата «-R»"); return; }
    if ("cancel" in ds) { toast("Прототип: возврат не отменяется"); return; }
    if (t.id === "btnSearch") { S.searchOn = !S.searchOn; if (!S.searchOn) S.q = ""; draw(); if (S.searchOn) $("q").focus(); return; }
    if (t.id === "btnRefresh") { t.classList.remove("spin"); void t.offsetWidth; t.classList.add("spin"); toast("Обновлено · только что"); return; }
  });
  $("q").addEventListener("input", function (e) { S.q = e.target.value.trim(); $("screen").innerHTML = drawOrders(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && S.open) closeSheet(); });
  window.addEventListener("scroll", function () { $("top").classList.toggle("scrolled", window.scrollY > 4); }, {passive: true});
  // свайп вниз за ручку закрывает шторку
  var y0 = null;
  $("sheet").addEventListener("touchstart", function (e) { if (e.target.closest(".grab, .sh-head")) y0 = e.touches[0].clientY; }, {passive: true});
  $("sheet").addEventListener("touchend", function (e) { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) closeSheet(); y0 = null; }, {passive: true});

  var p = new URLSearchParams(location.search);
  if (p.get("tab")) S.tab = p.get("tab");
  draw();
  if (p.get("open")) openSheet(p.get("open"));
  window.__proto = {openSheet: openSheet, closeSheet: closeSheet, S: S, ORDERS: ORDERS};
})();
