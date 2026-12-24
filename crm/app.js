/* ==========================================================================
   app.js — Алмали Керамик CRM (Этап 011: полная интеграция REST API 001–009)
   • Ноль N+1 в списке заказов: total_rub, paid_rub, remaining_rub, has_unpriced,
     packs_count, items_count, items_summary берутся напрямую из GET /api/orders
   • Полноценная 7-секционная карточка клиента + contacts/history/comments/summary
   • Атомарная оплата заказа через кассу (record_order_payment + idempotency_key)
   • Редактирование незавершённых рейсов (PATCH /api/shipments/{id}) и поручений (PATCH /api/tasks/{id})
   • Подзадачи через parent_id и уведомления warehouse.* / task.edited
   ========================================================================== */
const Api = window.AlmalyApi;
const {
  Cashbook, MONTHS, SHOWROOM_INCOME_CATS, SHOWROOM_EXPENSE_CATS,
  OFFICE_INCOME_CATS, OFFICE_EXPENSE_CATS, PAY_METHODS,
  roundMoney, fmtMoney
} = window.AlmalyCashbook;

const fmtRub = n => fmtMoney(n);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function tomorrowIso() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function copyText(text) {
  if (!text) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast("Скопировано: " + text)).catch(() => showToast(text));
  } else {
    showToast(text);
  }
}

/* ==================== КОНСТАНТЫ РОЛЕЙ И НАВИГАЦИИ ==================== */
const DEMO_ROLES = {
  director:       { name:"Антон",             roleLabel:"Руководитель",   ava:"Ю",  roles:["director"],    warehouses:["balashikha","tver"], cashbooks:["balashikha","yauza","lyublino","tver","office"] },
  operations:     { name:"Игорь",            roleLabel:"Опер. руков.",   ava:"И",  roles:["operations"],  warehouses:["balashikha","tver"], cashbooks:["balashikha","yauza","lyublino","tver","office"] },
  showroom_bal:   { name:"Шоу-рум Балашиха", roleLabel:"Касса Балашиха", ava:"Б",  roles:["sales"],       warehouses:[],                    cashbooks:["balashikha"] },
  showroom_yauza: { name:"Шоу-рум Яуза",     roleLabel:"Касса Яуза",     ava:"Я",  roles:["sales"],       warehouses:[],                    cashbooks:["yauza"] },
  wh_bal:         { name:"Склад Балашиха",   roleLabel:"Сборка",         ava:"СБ", roles:["warehouse"],   warehouses:["balashikha"],        cashbooks:[] },
  wh_tver:        { name:"Склад Тверь",      roleLabel:"Сборка",         ava:"СТ", roles:["warehouse"],   warehouses:["tver"],              cashbooks:[] },
  sales:          { name:"Артём",            roleLabel:"Менеджер",       ava:"А",  roles:["sales"],       warehouses:[],                    cashbooks:[] },
  coordinator:    { name:"Ольга",            roleLabel:"Координатор",    ava:"О",  roles:["coordinator"], warehouses:[],                    cashbooks:[] },
  courier:        { name:"Курьер",           roleLabel:"Курьер",         ava:"К",  roles:["courier"],     warehouses:[],                    cashbooks:[] }
};

const ROLE_LABELS_RU = {
  director: "Руководитель",
  operations: "Опер. руков.",
  coordinator: "Координатор",
  sales: "Менеджер",
  warehouse: "Склад",
  courier: "Курьер",
};

const NAV = {
  dash:      { label:"Главная",     group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>` },
  warehouse: { label:"Склад",       group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>` },
  courier:   { label:"Доставки",    group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>` },
  reports:   { label:"Кассы",       group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>` },
  ozon:      { label:"Озон",        group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>` },
  dealers:   { label:"Дилеры",      group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M3 9l2-5h14l2 5"/><path d="M4 9v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M9 21v-6h6v6"/></svg>` },
  avito:     { label:"Авито",       group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><circle cx="9.5" cy="9.5" r="4.5"/><circle cx="17" cy="8" r="2.5"/><circle cx="16.5" cy="16" r="3.5"/><circle cx="7.5" cy="17" r="2"/></svg>` },
  orders:    { label:"Заказы",      group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>` },
  moves:     { label:"Перемещения", group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>` },
  deals:     { label:"Сделки",      group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg>` },
  map:       { label:"Карта",       group:"delivery", ic:`<svg class="ic" viewBox="0 0 24 24"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>` },
  tasks:     { label:"Поручения",   group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>` },
  analytics: { label:"Отчёты",      group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6" rx="1"/><rect x="12" y="8" width="3" height="10" rx="1"/><rect x="17" y="5" width="3" height="13" rx="1"/></svg>` },
  staff:     { label:"Сотрудники",  group:"crm",      ic:`<svg class="ic" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>` }
};

const STAGES = [
  { code:"lead",        label:"Новый" },
  { code:"contact",     label:"Контакт" },
  { code:"negotiation", label:"Переговоры" },
  { code:"interested",  label:"Заинтересован" },
  { code:"confirmed",   label:"Подтверждён" },
  { code:"handoff",     label:"Координатору" },
  { code:"won",         label:"Выиграна" },
  { code:"lost",        label:"Отказ" }
];

const CLIENT_KINDS = ["Дилер", "Опт", "Розница", "Дизайнер", "Прораб", "Частный"];
const CLIENT_STATUSES = {
  active: "Активный",
  lead: "Новый лид",
  vip: "VIP",
  paused: "На паузе",
};
const PAY_STATE_RU = {
  unpaid:  { label: "Не оплачен", tone: "red" },
  partial: { label: "Частично",   tone: "amber" },
  paid:    { label: "Оплачен",    tone: "green" },
};
const TASK_STATES_RU = {
  new:       { label: "Новая",           tone: "blue" },
  open:      { label: "Открыта",         tone: "blue" },
  accepted:  { label: "Принята",         tone: "blue" },
  working:   { label: "В работе",        tone: "blue" },
  review:    { label: "На согласовании", tone: "amber" },
  done:      { label: "Выполнено",       tone: "green" },
  cancelled: { label: "Отменено",        tone: "" },
};
const PRIORITY_RU = { 1: "Высокий", 2: "Средний", 3: "Низкий" };

const ACTIVITY_LABELS = {
  "client.created": "Создана карточка клиента",
  "client.updated": "Обновлены данные клиента",
  "client.comment": "Комментарий по клиенту",
  "client.merged": "Объединение дубля клиента",
  "contact.created": "Добавлено контактное лицо",
  "contact.updated": "Изменено контактное лицо",
  "contact.deleted": "Удалено контактное лицо",
  "deal.created": "Создана сделка",
  "deal.updated": "Обновлена сделка",
  "deal.handoff": "Сделка передана координатору",
  "deal.accepted": "Передача принята координатором",
  "order.created": "Создан заказ",
  "payment.recorded": "Записана оплата",
  "payment.synchronized": "Оплата проведена через кассу",
  "shipment.updated": "Обновлён рейс доставки",
  "task.created": "Создано поручение",
  "task.edited": "Поручение изменено",
  "task.done": "Поручение выполнено",
};

function normalizeChannel(ch) {
  const s = String(ch || "").toLowerCase();
  if (s.includes("ozon") || s.includes("озон")) return "ozon";
  if (s.includes("avito") || s.includes("авито")) return "avito";
  return "dealers";
}
function channelLabel(ch) {
  const k = normalizeChannel(ch);
  return k === "ozon" ? "Ozon" : k === "avito" ? "Авито" : "Дилер";
}
function channelTone(ch) {
  const k = normalizeChannel(ch);
  return k === "avito" ? "green" : k === "ozon" ? "blue" : "violet";
}

/* ==================== ИЗОЛИРОВАННОЕ СОСТОЯНИЕ СЕССИИ ==================== */
const state = {
  mode: "unauth",
  live: false,
  passwordChangeRequired: false,
  loading: false,
  syncError: null,
  me: null,
  demoRole: "director",
  tab: "dash",

  staff: [],
  warehouses: [],
  bridgeStatus: null,
  liveCashbookSummary: null,
  liveCashbookStatements: {},
  adminStaff: [],

  rawClients: [],
  rawDeals: [],
  rawOrders: [],
  rawDocs: [],
  rawJobs: [],
  rawShipments: [],
  rawTransfers: [],
  rawTasks: [],
  rawPayments: [],
  rawHandoffs: [],


  // Детальные on-demand кэши (строго очищаются при выходе / смене пользователя)
  orderDetailsCache: {},   // orderId -> OrderDetails
  orderHistoryCache: {},   // orderId -> { history, docFiles }
  clientExtrasCache: {},   // clientId -> { contacts, history, summary, start, end }
  taskDetailsCache: {},    // taskId  -> { task, history, files, subtasks }

  clients: [],
  deals: [],
  handoffs: [],
  orders: [],
  tasks: [],

  // UI фильтры и выбор
  orderFilter: "all",
  orderPayFilter: "all", // all | unpaid | partial | paid | unpriced
  orderQuery: "",
  avitoDeliveryFilter: "all",
  reportsMode: "feed",
  cashFilter: "all",
  cashMethod: "all",
  cashQuery: "",
  selectedCashId: null,
  dealsMode: "list",
  dealsQuery: "",
  clientKindFilter: "all",
  clientTab: "main", // main | contacts | deals | orders | history | tasks | requisites
  selectedDealId: null,
  selectedClientId: null,
  taskFilter: "all", // all | mine | authored | today | late | review | done | cancelled
  taskOwnerFilter: "all",
  taskDeptFilter: "all",
  taskPriorityFilter: "all",
  taskQuery: "",
  selectedTaskId: null,
  mapCourier: "all",
  mapChannel: "all",
  mapDate: "all",
  mapStatus: "all",
  mapWh: "all",
  mapQuery: "",
  mapTrayOpen: false,
  mapFocusId: null,
  selectedOrderId: null,
};

const _actionLocks = new Set();
async function withLock(key, fn) {
  if (_actionLocks.has(key)) return;
  _actionLocks.add(key);
  try { return await fn(); } finally { _actionLocks.delete(key); }
}

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 3400);
}

/* ==================== ПОЛНАЯ ОЧИСТКА СОСТОЯНИЯ ==================== */
function resetAllSessionState(nextMode = "unauth") {
  Api.abortAll();
  closeModal();
  closeSheet();
  window.AlmalyNotifications?.stopAndClear();
  window.AlmalyOps?.resetEmpty();
  window.AlmalyViews?.resetEmpty();
  Cashbook.resetEmpty();
  uncertainCash = null;
  window._cashDraftKey = null;

  if (OMAP) { try { OMAP.remove(); } catch {} OMAP = null; OMAP_THEME = null; OPINS = []; }

  state.mode = nextMode;
  state.live = nextMode === "live";
  state.passwordChangeRequired = false;
  state.loading = false;
  state.syncError = null;
  state.me = null;

  state.staff = [];
  state.warehouses = [];
  state.bridgeStatus = null;
  state.liveCashbookSummary = null;
  state.liveCashbookStatements = {};
  state.adminStaff = [];

  state.rawClients = [];
  state.rawDeals = [];
  state.rawOrders = [];
  state.rawDocs = [];
  state.rawJobs = [];
  state.rawShipments = [];
  state.rawTransfers = [];
  state.rawTasks = [];
  state.rawPayments = [];
  state.rawHandoffs = [];

  state.orderDetailsCache = {};
  state.orderHistoryCache = {};
  state.clientExtrasCache = {};
  state.taskDetailsCache = {};

  state.clients = [];
  state.deals = [];
  state.handoffs = [];
  state.orders = [];
  state.tasks = [];

  state.orderFilter = "all";
  state.orderPayFilter = "all";
  state.orderQuery = "";
  state.avitoDeliveryFilter = "all";
  state.cashFilter = "all";
  state.cashMethod = "all";
  state.cashQuery = "";
  state.selectedCashId = null;
  state.dealsMode = "list";
  state.dealsQuery = "";
  state.clientKindFilter = "all";
  state.clientTab = "main";
  state.selectedDealId = null;
  state.selectedClientId = null;
  state.taskFilter = "all";
  state.taskOwnerFilter = "all";
  state.taskDeptFilter = "all";
  state.taskPriorityFilter = "all";
  state.taskQuery = "";
  state.selectedTaskId = null;
  state.mapCourier = "all";
  state.mapChannel = "all";
  state.mapDate = "all";
  state.mapStatus = "all";
  state.mapWh = "all";
  state.mapQuery = "";
  state.mapTrayOpen = false;
  state.mapFocusId = null;
  state.selectedOrderId = null;

  document.querySelectorAll(".pane").forEach(p => { p.innerHTML = ""; });
  const shBody = document.getElementById("sheetBody");
  if (shBody) shBody.innerHTML = "";
  const mBody = document.getElementById("modalBody");
  if (mBody) mBody.innerHTML = "";
}

function getEffectiveProfile() {
  if (state.live && state.me) {
    const roles = Array.isArray(state.me.roles) ? state.me.roles : [];
    const roleLabel = roles.map(r => ROLE_LABELS_RU[r] || r).join(" · ") || "Сотрудник";
    return {
      name: state.me.display_name || state.me.login,
      roleLabel,
      ava: (state.me.display_name || state.me.login || "А").slice(0, 1).toUpperCase(),
      roles,
      warehouses: Array.isArray(state.me.warehouses) ? state.me.warehouses : [],
      cashbooks: Array.isArray(state.me.cashbooks) ? state.me.cashbooks : [],
    };
  }
  const dr = DEMO_ROLES[state.demoRole] || DEMO_ROLES.director;
  return { name: dr.name, roleLabel: dr.roleLabel, ava: dr.ava, roles: dr.roles, warehouses: dr.warehouses, cashbooks: dr.cashbooks };
}

function getCaps() {
  const p = getEffectiveProfile();
  const has = r => p.roles.includes(r);
  const isDirector = has("director");
  const isOperations = has("operations");
  const isLead = isDirector || isOperations;
  const isCoordinator = has("coordinator");
  const isSales = has("sales");
  const isWarehouse = has("warehouse");
  const isCourier = has("courier");

  const canSeeCashbooks = isLead || p.cashbooks.length > 0;
  const canSeeOrders = isLead || isCoordinator || isSales;
  const canCreateOrder = isLead || isCoordinator;
  const canSeeDeals = isLead || isSales || isCoordinator;
  const canCreateClient = isLead || isSales;
  const canCreateDeal = isLead || isSales;
  const canSeeMoves = isLead || isCoordinator || isWarehouse;
  const canCreateMove = isLead || isCoordinator;
  const canCreateTask = isLead;
  const canSeeAnalytics = isLead;
  const canSeeStaff = isDirector;
  const canSeeMap = isLead || isCoordinator || isCourier;
  const canManageDelivery = isLead || isCoordinator;

  const tabSet = new Set();
  const add = t => tabSet.add(t);

  if (isWarehouse && !isLead && !isCoordinator && !isSales) {
    add("warehouse"); add("moves"); add("tasks");
  } else if (isCourier && !isLead && !isCoordinator && !isSales && !isWarehouse) {
    add("courier"); add("map"); add("tasks");
  } else {
    if (isLead || isCoordinator) add("dash");
    if (isWarehouse) add("warehouse");
    if (isCourier) add("courier");
    if (canSeeCashbooks) add("reports");
    if (isLead || isCoordinator) add("ozon");
    if (canSeeOrders) { add("dealers"); add("avito"); }
    if (isLead || isCoordinator) add("orders");
    if (canSeeMoves) add("moves");
    if (canSeeDeals) add("deals");
    if (canSeeMap) add("map");
    add("tasks");
    if (canSeeAnalytics) add("analytics");
    if (canSeeStaff) add("staff");
  }
  if (isCourier) add("courier");
  if (isWarehouse) add("warehouse");
  if (canSeeCashbooks) add("reports");

  return {
    profile: p,
    isDirector, isOperations, isLead, isCoordinator, isSales, isWarehouse, isCourier,
    canSeeCashbooks, canSeeOrders, canCreateOrder, canSeeDeals, canCreateClient, canCreateDeal,
    canSeeMoves, canCreateMove, canCreateTask, canSeeAnalytics, canSeeStaff, canSeeMap, canManageDelivery,
    tabs: [...tabSet],
    isPureWarehouse: isWarehouse && !isLead && !isCoordinator && !isSales,
    isPureCourier: isCourier && !isLead && !isCoordinator && !isSales && !isWarehouse,
  };
}

/* ==================== СБОРКА VIEW-МОДЕЛЕЙ ИЗ СЕРВЕРНЫХ АГРЕГАТОВ 009 ==================== */
function buildOrderViewModel(o, detail, ctx) {
  const { staffById, whById, clientById, dealById, docs, jobs, shipments, transfers, payments } = ctx;
  const oDocs = docs.filter(d => d.order_id === o.id).sort((a, b) => b.version - a.version);
  const oJobs = jobs.filter(j => j.order_id === o.id);
  const oShips = shipments.filter(s => s.order_id === o.id);
  const oPays = payments.filter(p => p.order_id === o.id);
  const src = detail || o;

  // Этап 009: суммы, оплаты, остаток, упаковки и items_summary приходят прямо в GET /api/orders!
  const hasUnpriced = Boolean(src.has_unpriced || src.total_rub === null || src.total_rub === undefined);
  const amount = hasUnpriced ? null : roundMoney(src.total_rub);
  const paid = roundMoney(src.paid_rub ?? oPays.reduce((s, p) => s + Number(p.amount || 0), 0));
  const remaining = hasUnpriced ? null : roundMoney(src.remaining_rub ?? Math.max(0, amount - paid));
  const packs = Number(src.packs_count ?? 0);
  const itemsCount = Number(src.items_count ?? (detail?.items?.length || 0));
  const itemsSummary = src.items_summary || "";
  const items = Array.isArray(detail?.items) ? detail.items : [];

  const ms = oShips[0] || null;
  const pendingTr = transfers.find(t => t.state === "pending" && oShips.some(s => s.id === t.shipment_id)) || null;
  const whCodes = [...new Set(oJobs.map(j => whById[j.warehouse_id]?.code).filter(Boolean))];
  const weightKg = detail?.delivery_metrics?.weight_kg != null
    ? Number(detail.delivery_metrics.weight_kg)
    : Number(ms?.weight_kg || oDocs[0]?.weight_kg || 0);
  const m2 = detail?.delivery_metrics?.m2 != null
    ? Number(detail.delivery_metrics.m2)
    : Number(ms?.m2 || 0);

  const whStateLabel = oJobs.length
    ? (window.AlmalyViews?.WH_STATES?.[oJobs[0].state]?.label || oJobs[0].state)
    : "Не передан";
  const delivStateLabel = ms
    ? (window.AlmalyViews?.SHIP_STATES?.[ms.state]?.label || ms.state)
    : "Нет рейса";

  const stageLabel = pendingTr ? "Запрос передачи"
    : oJobs.some(j => j.state === "issue") ? "Проблема на складе"
    : ms ? delivStateLabel
    : oJobs[0] ? whStateLabel
    : o.state === "closed" ? "Завершён" : "Новый";

  const tone = pendingTr || oJobs.some(j => j.state === "issue") ? "amber"
    : (ms?.state === "delivered" || o.state === "closed") ? "green"
    : ms?.state === "failed" ? "red" : "blue";

  const cl = clientById[o.client_id];
  const dl = dealById[o.deal_id];
  const salesMgrId = dl?.manager_id || cl?.manager_id || null;

  return {
    id: o.id,
    number: o.number,
    dealId: o.deal_id || null,
    clientId: o.client_id || null,
    coordinatorId: o.coordinator_id || null,
    state: o.state,
    cb: oDocs[0]?.number_1c || ms?.number_1c || "",
    client: cl?.name || ms?.recipient || `Заказ #${o.number}`,
    manager: staffById[o.coordinator_id] || "Координатор",
    salesManager: salesMgrId ? (staffById[salesMgrId] || "") : "",
    channel: o.channel,
    deliveryType: ms ? (window.AlmalyViews?.METHOD_LABELS?.[ms.method] || ms.method) : "",
    address: ms?.address || cl?.address || cl?.city || "—",
    phone: ms?.phone || cl?.phone || "—",
    amount,
    paid,
    remaining,
    hasUnpriced,
    detailLoaded: Boolean(detail),
    paymentState: o.payment_state || (hasUnpriced ? "unpaid" : remaining <= 0 && amount > 0 ? "paid" : paid > 0 ? "partial" : "unpaid"),
    packs,
    itemsCount,
    itemsSummary,
    weightKg,
    m2,
    shipOn: [ms?.scheduled_on || oJobs[0]?.ship_on || "Без даты", ms?.delivery_window].filter(Boolean).join(" · "),
    scheduledOn: ms?.scheduled_on || oJobs[0]?.ship_on || "",
    whStateLabel,
    delivStateLabel,
    stageLabel,
    tone,
    partial: whCodes.length > 1 || oShips.length > 1,
    warehouses: whCodes,
    lat: ms?.lat != null ? Number(ms.lat) : null,
    lng: ms?.lng != null ? Number(ms.lng) : null,
    items,
    payments: oPays,
    docs: oDocs.map((d, i) => ({
      id: d.id, ver: d.version, kind: d.kind,
      num: d.number_1c || d.document_key,
      sha: d.sha256 ? d.sha256.slice(0, 8) : "",
      date: String(d.created_at || "").slice(0, 16).replace("T", " "),
      packs: d.packs_text || "1С PDF",
      weightKg: d.weight_kg,
      current: i === 0
    })),
    picks: oJobs.map(j => ({
      id: j.id,
      warehouse_id: j.warehouse_id,
      wh: whById[j.warehouse_id]?.code || "",
      whName: whById[j.warehouse_id]?.name || "Склад",
      shipOn: j.ship_on,
      assigneeName: j.assignee_id ? (staffById[j.assignee_id] || "Сотрудник") : "",
      instructions: j.instructions || "",
      state: j.state
    })),
    shipments: oShips.map(s => ({
      ...s,
      courierName: s.courier_id ? (staffById[s.courier_id] || "Курьер") : "Не назначен",
      pendingTransfer: transfers.find(t => t.shipment_id === s.id && t.state === "pending") || null
    })),
    shipmentId: ms?.id || null,
    courierId: ms?.courier_id || null,
    courier: ms?.courier_id ? (staffById[ms.courier_id] || "Курьер") : (ms?.method === "pickup" ? "Самовывоз" : "Не назначен"),
    courierLocked: Boolean(ms?.courier_locked),
    payout: Number(ms?.payout_rub || 0),
    transferReq: pendingTr ? {
      id: pendingTr.id,
      shipmentId: pendingTr.shipment_id,
      from: staffById[pendingTr.requester_id] || "Курьер",
      to: staffById[pendingTr.target_id] || "Курьер",
      reason: pendingTr.reason,
      status: "pending"
    } : null
  };
}

function rebuildViewModels() {
  const staffById = Object.fromEntries(state.staff.map(s => [s.id, s.display_name]));
  if (state.me) staffById[state.me.id] = state.me.display_name;
  const whById = Object.fromEntries(state.warehouses.map(w => [w.id, w]));
  const clientById = Object.fromEntries(state.rawClients.map(c => [c.id, c]));
  const dealById = Object.fromEntries(state.rawDeals.map(d => [d.id, d]));

  state.clients = state.rawClients.map(c => {
    const cDeals = state.rawDeals.filter(d => d.client_id === c.id);
    const nextOverdue = Boolean(c.next_contact_at && new Date(c.next_contact_at) < new Date());
    return {
      ...c,
      id: c.id,
      name: c.name,
      kind: c.kind || "Дилер",
      manager: staffById[c.manager_id] || "—",
      phone: c.phone || "",
      inn: c.inn || "",
      city: c.city || "",
      region: c.region || "",
      address: c.address || "",
      contact_person: c.contact_person || "",
      email: c.email || "",
      status: c.status || "active",
      first_contact: c.first_contact || "",
      next_contact_at: c.next_contact_at || "",
      nextOverdue,
      comment: c.comment || "",
      company_details: c.company_details || null,
      deals: cDeals.length,
      dealsSum: roundMoney(cDeals.reduce((s, d) => s + Number(d.amount_rub || 0), 0)),
    };
  });

  state.deals = state.rawDeals.map(d => ({
    ...d,
    id: d.id,
    clientId: d.client_id,
    client: clientById[d.client_id]?.name || "Клиент",
    manager: staffById[d.manager_id] || "—",
    stage: d.stage,
    amount: roundMoney(d.amount_rub || 0),
    sku: d.requirement || "",
    source: d.source || "",
    nextStep: d.next_step || "",
    nextContactAt: d.next_contact_at || "",
    refusalReason: d.refusal_reason || "",
    city: clientById[d.client_id]?.city || "—",
  }));

  const ctx = {
    staffById, whById, clientById, dealById,
    docs: state.rawDocs,
    jobs: state.rawJobs,
    shipments: state.rawShipments,
    transfers: state.rawTransfers,
    payments: state.rawPayments,
  };
  state.orders = state.rawOrders.map(o => buildOrderViewModel(o, state.orderDetailsCache[o.id], ctx));

  if (state.rawHandoffs.length) {
    state.handoffs = state.rawHandoffs.map(h => {
      const d = dealById[h.deal_id];
      return {
        id: h.id, dealId: h.deal_id, clientId: d?.client_id || null,
        client: (d && clientById[d.client_id]?.name) || "Сделка",
        manager: (d && staffById[d.manager_id]) || staffById[h.sent_by] || "Менеджер",
        coordinatorName: staffById[h.coordinator_id] || "Координатор",
        amount: roundMoney(d?.amount_rub || 0),
        sku: d?.requirement || "Передано координатору",
        accepted: Boolean(h.accepted_at),
        acceptedAt: h.accepted_at || null,
      };
    });
  } else {
    state.handoffs = state.rawDeals
      .filter(d => d.stage === "handoff")
      .map(d => ({
        id: d.id, dealId: d.id, clientId: d.client_id,
        client: clientById[d.client_id]?.name || "Сделка",
        manager: staffById[d.manager_id] || "Менеджер",
        amount: roundMoney(d.amount_rub || 0),
        sku: d.requirement || "Передано координатору",
        accepted: false
      }));
  }

  state.tasks = state.rawTasks.map(t => {
    const det = state.taskDetailsCache[t.id]?.task;
    const steps = Array.isArray(det?.steps) ? det.steps : (Array.isArray(t.steps) ? t.steps : []);
    const assignees = Array.isArray(det?.assignees)
      ? det.assignees.map(a => a.staff_id || a)
      : (Array.isArray(t.assignees) ? t.assignees : []);
    const st = t.state || "new";
    const isTerminal = st === "done" || st === "cancelled";
    return {
      id: t.id,
      parentId: t.parent_id || null,
      title: t.title,
      author: staffById[t.author_id] || "—",
      authorId: t.author_id || null,
      owner: staffById[t.owner_id] || "—",
      ownerId: t.owner_id,
      assignees,
      assigneeNames: assignees.map(id => staffById[id] || "Сотрудник"),
      priority: Number(t.priority || 2),
      department: t.department || null,
      expectedResult: t.expected_result || null,
      requiresReview: Boolean(t.requires_review),
      recurrenceRule: t.recurrence_rule || null,
      delayReason: t.delay_reason || null,
      state: st,
      dueAt: t.due_at || null,
      due: t.due_at ? String(t.due_at).slice(0, 16).replace("T", " ") : "Без срока",
      overdue: !isTerminal && Boolean(t.overdue),
      late: Boolean(t.late),
      orderId: t.order_id,
      clientId: t.client_id,
      done: st === "done",
      cancelled: st === "cancelled",
      detailLoaded: Boolean(det),
      subs: steps.map(s => ({ id: s.id, text: s.title, done: Boolean(s.done) }))
    };
  });
}

/* --- On-demand загрузка полной карточки заказа (НОЛЬ N+1 в списке!) --- */
const _orderDetailLoading = new Set();
async function loadOrderDetail(orderId, { force = false } = {}) {
  if (!state.live || !orderId) return null;
  if (!force && state.orderDetailsCache[orderId] && state.orderHistoryCache[orderId]) {
    return state.orderDetailsCache[orderId];
  }
  if (_orderDetailLoading.has(orderId)) return null;
  const epoch = Api.getSessionEpoch();
  _orderDetailLoading.add(orderId);
  try {
    const [det, history, pays] = await Promise.all([
      Api.getOrder(orderId),
      readPages(page => Api.listActivity({ ...page, order_id: orderId })).then(events => events.reverse().map(h => ({action:h.event_type === "order.comment" ? "Комментарий" : h.event_type, created_at:h.occurred_at, comment:h.details?.comment}))),
      readPages(page => Api.listPayments({ ...page, order_id: orderId })),
    ]);
    if (epoch !== Api.getSessionEpoch()) return null;
    if (det) state.orderDetailsCache[orderId] = det;
    if (Array.isArray(pays)) {
      state.rawPayments = state.rawPayments.filter(p => p.order_id !== orderId).concat(pays);
    }
    const oDocs = state.rawDocs.filter(d => d.order_id === orderId);
    const docFilesList = await Promise.all(oDocs.map(d => Api.listFiles("documents", d.id).catch(() => [])));
    if (epoch !== Api.getSessionEpoch()) return null;
    const docFiles = {};
    oDocs.forEach((d, idx) => { docFiles[d.id] = Array.isArray(docFilesList[idx]) ? docFilesList[idx] : []; });
    state.orderHistoryCache[orderId] = { history: Array.isArray(history) ? history : [], docFiles };
    rebuildViewModels();
    if (state.selectedOrderId === orderId) {
      renderOrders();
      if (document.getElementById("orderSheet")?.classList.contains("show")) renderOrderSheet();
    }
    return det;
  } catch (e) {
    if (e.name !== "AbortError") showToast(Api.friendlyError(e));
    return null;
  } finally {
    _orderDetailLoading.delete(orderId);
  }
}

// The API sorts resources by ID. Advance by rows consumed, even across duplicates.
async function readPages(fetchPage) {
  const epoch = Api.getSessionEpoch(), seen = new Map(), limit = 200;
  for (let offset = 0; ; offset += limit) {
    const page = await fetchPage({ limit, offset });
    if (epoch !== Api.getSessionEpoch()) throw new DOMException("Session changed", "AbortError");
    if (!Array.isArray(page)) throw new Error("Сервер не вернул список");
    const before = seen.size;
    for (const row of page) seen.set(row.id, row);
    if (page.length < limit) return [...seen.values()];
    if (seen.size === before) throw new Error("Повтор страницы. Обновите список");
  }
}

async function syncFromLiveApi({ silent = false } = {}) {
  if (Api.mode !== "live" || !Api.token) {
    state.live = false;
    openLoginScreen();
    return false;
  }
  const epoch = Api.getSessionEpoch();
  state.loading = true;
  state.syncError = null;
  try {
    const me = await Api.me();
    if (epoch !== Api.getSessionEpoch()) return false;
    state.me = me;

    if (me.must_change_password) {
      state.live = false;
      state.mode = "unauth";
      state.passwordChangeRequired = true;
      openPasswordChangeScreen(me);
      return false;
    }

    state.passwordChangeRequired = false;
    closePasswordChangeScreen();
    state.mode = "live";
    state.live = true;
    const caps = getCaps();

    const safeGet = (allowed, load) => allowed ? load() : Promise.resolve([]);
    const staffRoles = caps.isLead ? null : caps.isCoordinator || caps.isSales
      ? ["coordinator", "warehouse", "courier"] : ["courier"];

    // Загружаем списки БЕЗ N+1 запросов GET /api/orders/{id} — агрегаты уже приходят в GET /api/orders!
    const [
      staff, warehouses, clients, deals, orders, docs,
      jobs, shipments, transfers, tasks, payments, handoffs
    ] = await Promise.all([
      safeGet(!caps.isPureWarehouse, () => Api.staff(null, {}, staffRoles)),
      safeGet(true, () => Api.warehouses()),
      safeGet(caps.canSeeDeals || caps.canSeeOrders, () => readPages(page => Api.listClients(page))),
      safeGet(caps.canSeeDeals, () => readPages(page => Api.listDeals(page))),
      safeGet(caps.canSeeOrders, () => readPages(page => Api.listOrders(page))),
      safeGet(caps.canSeeOrders || caps.isWarehouse, () => readPages(page => Api.listDocuments(page))),
      safeGet(caps.isWarehouse || caps.canManageDelivery, () => readPages(page => Api.listWarehouseJobs(page))),
      safeGet(caps.isCourier || caps.canManageDelivery || caps.canSeeOrders, () => readPages(page => Api.listShipments(page))),
      safeGet(caps.isCourier || caps.canManageDelivery, () => readPages(page => Api.listTransferRequests(page))),
      safeGet(true, () => readPages(page => Api.listTasks(page))),
      safeGet(caps.canSeeOrders || caps.canSeeCashbooks, () => readPages(page => Api.listPayments(page))),
      safeGet(caps.canManageDelivery, () => Api.listHandoffs(false)),
    ]);

    if (epoch !== Api.getSessionEpoch()) return false;

    state.staff = Array.isArray(staff) ? staff : [];
    state.warehouses = Array.isArray(warehouses) ? warehouses : [];
    state.rawClients = Array.isArray(clients) ? clients : [];
    state.rawDeals = Array.isArray(deals) ? deals : [];
    state.rawOrders = Array.isArray(orders) ? orders : [];
    state.rawDocs = Array.isArray(docs) ? docs : [];
    state.rawJobs = Array.isArray(jobs) ? jobs : [];
    state.rawShipments = Array.isArray(shipments) ? shipments : [];
    state.rawTransfers = Array.isArray(transfers) ? transfers : [];
    state.rawTasks = Array.isArray(tasks) ? tasks : [];
    state.rawPayments = Array.isArray(payments) ? payments : [];
    state.rawHandoffs = Array.isArray(handoffs) ? handoffs : [];

    state.orderDetailsCache = {};
    state.orderHistoryCache = {};
    state.clientExtrasCache = {};
    rebuildViewModels();

    const postTasks = [];
    // /bridge/status requires a service token and is never called with a staff session.
    if (caps.canSeeStaff) {
      postTasks.push(Api.listAdminStaff().then(a => { if (epoch === Api.getSessionEpoch() && Array.isArray(a)) state.adminStaff = a; }).catch(() => {}));
    }
    if (caps.canSeeCashbooks) {
      postTasks.push(
        Api.listCashbooks()
          .then(cbs => {
            if (epoch !== Api.getSessionEpoch()) return;
            Api.cashbookApiAvailable = Array.isArray(cbs);
            if (Api.cashbookApiAvailable) return syncCashbooksLive(cbs);
          })
          .catch(err => { if (epoch === Api.getSessionEpoch()) { Api.cashbookApiAvailable = false; throw err; } })
      );
    } else {
      Cashbook.resetEmpty();
      Api.cashbookApiAvailable = false;
    }
    if (caps.canSeeMoves && window.AlmalyOps) {
      postTasks.push(window.AlmalyOps.syncMovesLive());
    }

    await Promise.all(postTasks);
    if (epoch !== Api.getSessionEpoch()) return false;

    renderAll();

    if (window.AlmalyNotifications && !silent) {
      await window.AlmalyNotifications.onAuthenticated();
    }
    if (!silent) showToast("Подключено к серверу PostgreSQL");
    return true;
  } catch (err) {
    if (epoch !== Api.getSessionEpoch() || err.name === "AbortError") return false;
    Api.lastError = Api.friendlyError(err);
    if (err.status === 401) { handleUnauthorized(); return false; }
    if (err.status === 403 && err.code === "password_change_required") { openPasswordChangeScreen(state.me); return false; }
    state.syncError = Api.friendlyError(err);
    if (!state.me || !silent) {
      state.live = false;
      openLoginScreen(Api.friendlyError(err));
    } else {
      showToast(Api.friendlyError(err));
    }
    return false;
  } finally {
    state.loading = false;
  }
}

async function refreshOrdersAndPayments() {
  if (!state.live) return;
  const epoch = Api.getSessionEpoch();
  const [orders, payments] = await Promise.all([
    readPages(page => Api.listOrders(page)),
    readPages(page => Api.listPayments(page)),
  ]);
  if (epoch !== Api.getSessionEpoch()) return;
  if (Array.isArray(orders)) state.rawOrders = orders;
  if (Array.isArray(payments)) state.rawPayments = payments;
  state.orderDetailsCache = {};
  rebuildViewModels();
}

/* ==================== КАССЫ LIVE ==================== */
async function syncCashbooksLive(knownBooks = null) {
  if (!state.live || !Api.cashbookApiAvailable) return;
  const epoch = Api.getSessionEpoch();
  const {year, month} = Cashbook;
  const books = knownBooks || await Api.listCashbooks();
  if (epoch !== Api.getSessionEpoch()) return;
  if (!Array.isArray(books) || !books.length) {
    Cashbook.branches = []; Cashbook.entries = [];
    state.liveCashbookSummary = null; state.liveCashbookStatements = {};
    return;
  }

  const [summary, statements] = await Promise.all([
    Api.getCashbookSummary(year, month),
    Promise.all(books.map(b => Api.listCashbookEntries(b.code, year, month)))
  ]);
  if (epoch !== Api.getSessionEpoch() || year !== Cashbook.year || month !== Cashbook.month) return;

  const stmtMap = {};
  statements.forEach((st, i) => { if (st) stmtMap[books[i].code] = st; });
  state.liveCashbookSummary = summary;
  state.liveCashbookStatements = stmtMap;

  const summaryByCode = Object.fromEntries((summary?.cashbooks || []).map(b => [b.code, b]));
  Cashbook.branches = books.map(b => {
    const sb = summaryByCode[b.code];
    const st = stmtMap[b.code];
    return {
      code: b.code, name: b.name || sb?.name || b.code, kind: b.kind || sb?.kind || "showroom",
      openingSafe: roundMoney(sb?.opening_safe ?? st?.opening_safe ?? 0),
      openingElec: roundMoney(sb?.opening_elec ?? st?.opening_elec ?? 0),
      transfersElectronic: Boolean(sb?.transfers_electronic ?? st?.transfers_electronic),
      closed: Boolean(sb?.closed ?? st?.closed),
    };
  });

  if (Cashbook.branches.length === 1) {
    Cashbook.selectedBranch = Cashbook.branches[0].code;
  } else if (Cashbook.selectedBranch !== "all" && !Cashbook.branches.some(b => b.code === Cashbook.selectedBranch)) {
    Cashbook.selectedBranch = Cashbook.branches.length > 1 ? "all" : (Cashbook.branches[0]?.code || "all");
  }

  const mapped = [];
  for (const [code, st] of Object.entries(stmtMap)) {
    (st.entries || []).forEach(e => mapped.push({
      id: e.id, branch: code, year: st.year, month: st.month,
      date: e.entry_date, orderNo: e.order_number || "", orderId: e.order_id || null,
      op: e.op_type === "income" ? "приход" : "расход",
      cat: e.category, source: e.source || "", client: e.counterparty || "",
      phone: e.phone || "", comment: e.comment || "", m2: Number(e.m2 || 0),
      payMethod: e.pay_method || "нал",
      income: roundMoney(e.income_rub || 0), expense: roundMoney(e.expense_rub || 0),
      elecDelta: roundMoney(e.elec_delta || 0), safeDelta: roundMoney(e.safe_delta || 0),
      balanceAfter: roundMoney(e.balance_after || 0), rowErr: e.row_error || "",
      fixRequested: Boolean(e.fix_requested), fixApproved: Boolean(e.fix_approved), fixReason: e.fix_reason || ""
    }));
  }
  Cashbook.entries = mapped;
}

function getCashbookAllData() {
  if (state.live && Api.cashbookApiAvailable && state.liveCashbookSummary) {
    const s = state.liveCashbookSummary, t = s.totals || {};
    return {
      list: (s.cashbooks || []).map(b => {
        const st = state.liveCashbookStatements?.[b.code];
        const rows = (st?.entries || []).map(e => ({
          id: e.id, branch: b.code, year: st.year, month: st.month,
          date: e.entry_date, orderNo: e.order_number || "", orderId: e.order_id || null,
          op: e.op_type === "income" ? "приход" : "расход",
          cat: e.category, client: e.counterparty || "", comment: e.comment || "",
          m2: Number(e.m2 || 0), payMethod: e.pay_method || "нал",
          income: roundMoney(e.income_rub || 0), expense: roundMoney(e.expense_rub || 0),
          elecDelta: roundMoney(e.elec_delta || 0), safeDelta: roundMoney(e.safe_delta || 0),
          balanceAfter: roundMoney(e.balance_after || 0), rowErr: e.row_error || "",
          fixRequested: Boolean(e.fix_requested), fixApproved: Boolean(e.fix_approved), fixReason: e.fix_reason || ""
        }));
        return {
          branch: { code: b.code, name: b.name, kind: b.kind, transfersElectronic: Boolean(b.transfers_electronic), closed: Boolean(b.closed ?? st?.closed) },
          openingSafe: roundMoney(b.opening_safe), closingSafe: roundMoney(b.closing_safe),
          closingElec: roundMoney(b.closing_elec), revenue: roundMoney(b.revenue), m2Net: Number(b.m2_net || 0),
          avgPriceM2: roundMoney(b.avg_price_m2), expensesTotal: roundMoney(b.expenses_total),
          inkass: roundMoney(b.inkass_maryam), errCount: Number(b.row_errors || 0),
          pendingFixes: rows.filter(r => r.fixRequested && !r.fixApproved).length, rows
        };
      }),
      totalSafe: roundMoney(t.closing_safe), totalElec: roundMoney(t.closing_elec),
      totalRevenue: roundMoney(t.revenue), totalM2: Number(t.m2_net || 0),
      avgPriceM2: roundMoney(t.avg_price_m2), totalInkass: roundMoney(t.inkass_maryam),
      pendingFixes: Cashbook.getPendingCorrections().length
    };
  }
  return Cashbook.computeAll();
}

async function setCashbookPeriod({ branch, year, month }) {
  if (branch !== undefined) Cashbook.selectedBranch = branch;
  if (year !== undefined) Cashbook.year = year;
  if (month !== undefined) Cashbook.month = month;
  if (state.live && Api.cashbookApiAvailable) {
    const requestedYear = Cashbook.year, requestedMonth = Cashbook.month;
    const epoch = Api.getSessionEpoch();
    try { await syncCashbooksLive(); } catch (e) {
      if (epoch !== Api.getSessionEpoch() || requestedYear !== Cashbook.year || requestedMonth !== Cashbook.month) return;
      if (state.liveCashbookSummary) {
        Cashbook.year = state.liveCashbookSummary.year;
        Cashbook.month = state.liveCashbookSummary.month;
      }
      showToast(Api.friendlyError(e));
    }
  }
  renderAll();
}

/* ==================== НАВИГАЦИЯ И ШАПКА ==================== */
function syncThemeIcon() {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const ic = document.getElementById("themeIcon");
  if (!ic) return;
  ic.innerHTML = isDark
    ? `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`
    : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", isDark ? "#0A0D14" : "#F5F4F0");
}

function switchTab(tab) {
  const caps = getCaps();
  if (!caps.tabs.includes(tab)) { showToast("Раздел недоступен для вашей роли"); return; }
  state.tab = tab;
  renderAll();
}
window.switchTab = switchTab;

window.openClientFromAnalytics = function (clientId) {
  if (!clientId) return;
  state.dealsMode = "clients";
  state.selectedClientId = clientId;
  state.clientTab = "main";
  switchTab("deals");
  if (state.live) loadClientExtras(clientId);
};

function renderNav() {
  syncThemeIcon();
  if (state.mode === "unauth") {
    document.getElementById("sideNav").innerHTML = "";
    document.getElementById("mobNav").innerHTML = "";
    document.getElementById("topPrimaryAct").innerHTML = "";
    document.getElementById("sideName").textContent = "Вход";
    document.getElementById("sideSub").textContent = "Авторизация";
    return;
  }
  const caps = getCaps();
  const p = caps.profile;
  if (!caps.tabs.includes(state.tab)) state.tab = caps.tabs[0] || "tasks";
  document.body.dataset.tab = state.tab;

  const pendingTr = state.rawTransfers.filter(t => t.state === "pending").length || state.orders.filter(o => o.transferReq && o.transferReq.status === "pending").length;
  const pendingFixes = Cashbook.getPendingCorrections().length;
  const pendingHo = state.handoffs.filter(h => !h.accepted).length;
  const pendingMoves = window.AlmalyOps ? window.AlmalyOps.moves.filter(m => m.state !== "received").length : 0;
  const lateTasks = state.tasks.filter(t => t.overdue && !t.done && !t.cancelled).length;
  const activeWhJobs = state.rawJobs.filter(j => j.state !== "shipped").length;
  const activeCourShips = state.rawShipments.filter(s => !["delivered", "partial", "failed", "cancelled"].includes(s.state)).length;
  const avitoCnt = state.orders.filter(o => normalizeChannel(o.channel) === "avito").length;
  const ozonCnt = state.orders.filter(o => normalizeChannel(o.channel) === "ozon").length;
  const dealerCnt = state.orders.filter(o => normalizeChannel(o.channel) === "dealers").length;

  const badges = {
    dash: pendingTr + pendingFixes + pendingHo,
    warehouse: activeWhJobs,
    courier: activeCourShips,
    reports: pendingFixes,
    ozon: ozonCnt,
    dealers: dealerCnt,
    avito: avitoCnt,
    orders: state.orders.length,
    moves: pendingMoves,
    deals: pendingHo,
    map: pendingTr,
    tasks: lateTasks,
    analytics: 0,
    staff: 0
  };

  document.getElementById("sideAva").textContent = p.ava;
  document.getElementById("sideName").textContent = p.name;
  document.getElementById("sideSub").textContent = state.live ? `${p.roleLabel} · Демо` : `${p.roleLabel} · Демо`;

  const deliveryTabs = caps.tabs.filter(t => NAV[t]?.group === "delivery");
  const crmTabs = caps.tabs.filter(t => NAV[t]?.group === "crm");
  const renderBtn = t => `
    <button type="button" data-tab="${t}" ${state.tab === t ? 'aria-current="page"' : ''}>
      ${NAV[t].ic}<span>${NAV[t].label}</span>${badges[t] ? `<i class="cnt">${badges[t]}</i>` : ''}
    </button>`;
  let sideHtml = "";
  if (deliveryTabs.length) sideHtml += `<div class="side-grp">Доставка</div>` + deliveryTabs.map(renderBtn).join("");
  if (crmTabs.length) sideHtml += `<div class="side-grp">CRM</div>` + crmTabs.map(renderBtn).join("");
  document.getElementById("sideNav").innerHTML = sideHtml;

  const mobTabs = caps.tabs.slice(0, 5);
  document.getElementById("mobNav").innerHTML = mobTabs.map(t => `
    <button type="button" data-tab="${t}" ${state.tab === t ? 'aria-current="page"' : ''}>
      ${NAV[t].ic}<span>${NAV[t].label}</span>${badges[t] ? `<i class="mb">${badges[t]}</i>` : ''}
    </button>
  `).join("");

  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { state.tab = b.dataset.tab; renderAll(); });

  document.getElementById("pageTitle").textContent = NAV[state.tab]?.label || "Алмали Керамик";
  const subEl = document.getElementById("pageSub");
  if (subEl) {
    const todayStr = new Date().toLocaleDateString("ru-RU", { weekday:"short", day:"numeric", month:"long" });
    subEl.textContent = `${todayStr[0].toUpperCase() + todayStr.slice(1)} · ${state.live ? "Учебные данные" : "Демо"}`;
  }
  const presEl = document.getElementById("topPresence");
  if (presEl) presEl.innerHTML = `<i></i><span>${esc(p.name)} · ${esc(p.roleLabel)}</span>`;

  const defaultBranchCode = Cashbook.selectedBranch !== "all"
    ? Cashbook.selectedBranch
    : (Cashbook.branches[0]?.code || "");

  const primaryMap = {
    dash:      caps.canCreateOrder ? `<button class="btn pri sm" onclick="openNewOrderModal()">+ Заказ</button>` : "",
    reports:   defaultBranchCode ? `<button class="btn pri sm" onclick="openCashEntryModal('${esc(defaultBranchCode)}')">+ Операция</button>` : "",
    ozon:      caps.canCreateOrder ? `<button class="btn pri sm" onclick="openNewOrderModal('Ozon')">+ Заказ Ozon</button>` : "",
    dealers:   caps.canCreateOrder ? `<button class="btn pri sm" onclick="openNewOrderModal('Дилер')">+ Заказ дилера</button>` : "",
    avito:     caps.canCreateOrder ? `<button class="btn pri sm" onclick="openNewOrderModal('Авито')">+ Заказ Авито</button>` : "",
    orders:    caps.canCreateOrder ? `<button class="btn pri sm" onclick="openNewOrderModal()">+ Заказ</button>` : "",
    moves:     caps.canCreateMove ? `<button class="btn pri sm" onclick="AlmalyOps.openNewMoveModal()">+ Перемещение</button>` : "",
    deals:     (caps.canCreateDeal ? `<button class="btn pri sm" onclick="openNewDealModal()">+ Сделка</button>` : "") + (caps.canCreateClient ? ` <button class="btn ghost sm" onclick="openNewClientModal()">+ Клиент</button>` : ""),
    tasks:     caps.canCreateTask ? `<button class="btn pri sm" onclick="openNewTaskModal()">+ Поручение</button>` : "",
    analytics: caps.canSeeAnalytics ? `<button class="btn pri sm" onclick="AlmalyOps.exportReportCsv()">Скачать CSV</button>` : "",
    staff:     caps.canSeeStaff ? `<button class="btn pri sm" onclick="openStaffModal()">+ Сотрудник</button>` : ""
  };
  document.getElementById("topPrimaryAct").innerHTML = primaryMap[state.tab] || "";

  document.querySelectorAll(".pane").forEach(pn => pn.classList.remove("active"));
  const activePane = document.getElementById("pane-" + state.tab);
  if (activePane) activePane.classList.add("active");

  if (state.tab === "analytics" && state.live && window.AlmalyOps && window.AlmalyOps.reportRows === null && !window.AlmalyOps.reportLoading) {
    window.AlmalyOps.loadReport();
  }
}

/* ==================== 1. ГЛАВНАЯ / КООРДИНАТОР ==================== */
function renderDash() {
  const pane = document.getElementById("pane-dash");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.tabs.includes("dash")) { pane.innerHTML = ""; return; }

  const cbAll = getCashbookAllData();
  const pendingFixes = Cashbook.getPendingCorrections();
  const pendingReqs = state.orders.filter(o => o.transferReq && o.transferReq.status === "pending");
  const pendingHos = state.handoffs.filter(h => !h.accepted);
  const lateCount = state.tasks.filter(t => t.overdue && !t.done && !t.cancelled).length;
  const activeJobs = state.rawJobs.filter(j => j.state !== "shipped").length;
  const couriers = state.staff.filter(s => (s.roles || []).includes("courier"));

  const actions = [];
  if (caps.isDirector) {
    pendingFixes.forEach(fx => actions.push(`
    <div class="ocard" data-entity-id="${esc(fx.id)}" style="cursor:default">
      <div class="ocard-top">
        <span class="pill amber">Запрос правки кассы</span>
        <span class="mono" style="font-size:12.5px;color:var(--mut)">${esc(fx.date)}</span>
      </div>
      <div class="ocard-main">
        <b>${esc(fx.branchName)} · ${esc(fx.cat)}</b>
        <span>${esc(fx.fixReason || "Сотрудник запросил исправление строки")}</span>
      </div>
      <div class="ocard-foot">
        <span>${esc(fx.payMethod)}</span>
        <div style="display:flex;gap:6px">
          <button class="btn pri xs" onclick="decideCashbookFix('${esc(fx.id)}',true)">Разрешить</button>
          <button class="btn ghost xs" onclick="decideCashbookFix('${esc(fx.id)}',false)">Отклонить</button>
        </div>
      </div>
    </div>`));
  }
  pendingReqs.forEach(req => actions.push(`
    <div class="ocard" data-entity-id="${esc(req.transferReq.shipmentId || req.shipmentId || req.id)}" style="cursor:default">
      <div class="ocard-top">
        <span class="pill amber">Передача рейса</span>
        <b class="num">${req.hasUnpriced ? 'Цена не указана' : fmtRub(req.amount)}</b>
      </div>
      <div class="ocard-main">
        <b>${esc(req.cb || `#${req.number}`)} · ${esc(req.transferReq.from)} → ${esc(req.transferReq.to)}</b>
        <span>${esc(req.address)}</span>
      </div>
      <div class="opnote warn"><span>${esc(req.transferReq.reason)}</span></div>
      <div class="ocard-foot">
        <span>${req.packs} уп.${req.weightKg ? ` · ${req.weightKg} кг` : ''}</span>
        <div style="display:flex;gap:6px">
          <button class="btn pri xs" onclick="resolveTransfer('${esc(req.transferReq.id)}',true)">Одобрить</button>
          <button class="btn ghost xs" onclick="resolveTransfer('${esc(req.transferReq.id)}',false)">Отклонить</button>
        </div>
      </div>
    </div>`));

  const coordQueuesHtml = window.AlmalyViews
    ? window.AlmalyViews.buildCoordinatorQueuesHtml({
        handoffs: state.handoffs, orders: state.orders, rawTransfers: state.rawTransfers,
      })
    : "";

  pane.innerHTML = `
    <div class="opstats">
      ${caps.canSeeCashbooks ? `
      <button class="opstat click" onclick="switchTab('reports')">
        <span class="opicon"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg></span>
        <div><small>В сейфах (${cbAll.list.length} т.)</small><b>${fmtRub(cbAll.totalSafe)}</b><em>${MONTHS[Cashbook.month - 1]} ${Cashbook.year}</em></div>
      </button>
      <button class="opstat click" onclick="switchTab('reports')">
        <span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg></span>
        <div><small>Выручка месяца</small><b>${fmtRub(cbAll.totalRevenue)}</b><em>${cbAll.totalM2} м²</em></div>
      </button>` : `
      <button class="opstat click" onclick="switchTab('orders')">
        <span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/></svg></span>
        <div><small>Входящие передачи</small><b>${pendingHos.length + pendingReqs.length}</b><em>Ждут решения</em></div>
      </button>
      <button class="opstat click" onclick="switchTab('orders')">
        <span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg></span>
        <div><small>Заданий на складах</small><b>${activeJobs}</b><em>Активные сборки</em></div>
      </button>`}
      <button class="opstat click" onclick="switchTab('${caps.tabs.includes('orders') ? 'orders' : 'dealers'}')">
        <span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg></span>
        <div><small>Заказов загружено</small><b>${state.orders.length}</b><em>Сборок: ${activeJobs}</em></div>
      </button>
      <button class="opstat click" onclick="switchTab('tasks')">
        <span class="opicon ${lateCount ? 'red' : 'amber'}"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg></span>
        <div><small>Просроченные задачи</small><b>${lateCount}</b><em>Открытых: ${state.tasks.filter(t => !t.done && !t.cancelled).length}</em></div>
      </button>
    </div>

    <div class="crm-split">
      <div class="crm-left">
        ${actions.length ? `<div class="sec-h"><h3>Требует решения <span class="sec-cnt">${actions.length}</span></h3></div>${actions.join("")}` : ""}
        ${coordQueuesHtml}
      </div>

      <div class="crm-right always">
        ${caps.canSeeCashbooks && cbAll.list.length ? `
        <div class="detail-card">
          <div class="sec-h" style="margin:0">
            <h3>Кассы (${cbAll.list.length})</h3>
            <button class="btn text" onclick="switchTab('reports')">Открыть →</button>
          </div>
          <div class="rows">
            ${cbAll.list.map(x => `
              <button class="row-i" style="padding:10px 2px" onclick="setCashbookPeriod({branch:'${esc(x.branch.code)}'});switchTab('reports')">
                <div><b>${esc(x.branch.name)}</b><small>${x.branch.kind === 'office' ? 'Офисный сейф' : `Выручка ${fmtRub(x.revenue)} · ${x.m2Net} м²`}</small></div>
                <div class="row-r"><b class="${x.closingSafe < 0 ? 'c-neg' : ''}">${fmtRub(x.closingSafe)}</b><small>${x.branch.kind === 'office' ? 'сейф' : 'безнал ' + fmtRub(x.closingElec)}</small></div>
              </button>
            `).join("")}
          </div>
        </div>` : ""}

        ${couriers.length ? `
        <div class="detail-card">
          <div class="sec-h" style="margin:0">
            <h3>Курьеры (${couriers.length})</h3>
            <button class="btn text" onclick="switchTab('map')">Карта →</button>
          </div>
          <div class="rows">
            ${couriers.map(c => {
              const cShips = state.rawShipments.filter(s => s.courier_id === c.id && !["delivered","failed","cancelled"].includes(s.state));
              const pay = cShips.reduce((s, x) => s + Number(x.payout_rub || 0), 0);
              return `
              <button class="row-i" style="padding:10px 2px" onclick="state.mapCourier='${esc(c.id)}';switchTab('map')">
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="ava">${esc((c.display_name || "К").slice(0, 1).toUpperCase())}</span>
                  <div><b>${esc(c.display_name)}</b><small>${cShips.length} активных рейсов</small></div>
                </div>
                <div class="row-r"><b>${fmtRub(pay)}</b><small>выплата</small></div>
              </button>`;
            }).join("")}
          </div>
        </div>` : ""}
      </div>
    </div>
  `;
}

/* ==================== 2. КАССЫ И СВЯЗАННАЯ ОПЛАТА ЗАКАЗОВ (ЭТАП 6) ==================== */
function stepCashMonth(delta) {
  let m = Cashbook.month + delta;
  let y = Cashbook.year;
  if (m < 1) { m = 12; y--; }
  if (m > 12) { m = 1; y++; }
  if (y < 2024) { y = 2024; m = 1; }
  if (y > 2030) { y = 2030; m = 12; }
  setCashbookPeriod({ year: y, month: m });
}
function isSafePayMethod(m) { return /^нал/i.test(String(m || "").trim()); }

function buildCashDetailHtml(row, branch, inSheet = false) {
  if (!row) return `<div class="detail-card"><div style="text-align:center;color:var(--mut);padding:24px 0">Выберите операцию слева</div></div>`;
  const caps = getCaps();
  const isIncome = Number(row.income || 0) > 0;
  const amt = isIncome ? `+${fmtRub(row.income)}` : `−${fmtRub(row.expense)}`;
  const linkedPay = state.rawPayments.find(p => p.cashbook_entry_id === row.id);
  const linkedOrd = (row.orderId || linkedPay?.order_id) ? state.orders.find(o => o.id === (row.orderId || linkedPay?.order_id)) : null;

  const actionBtn = branch.closed
    ? `<div class="opnote warn">Месяц закрыт — редактирование запрещено</div>`
    : row.fixRequested && !row.fixApproved
      ? (caps.isDirector
          ? `<div style="display:flex;gap:8px"><button class="btn pri wide" onclick="decideCashbookFix('${esc(row.id)}',true)">Разрешить правку</button><button class="btn ghost sm" onclick="decideCashbookFix('${esc(row.id)}',false)">Отклонить</button></div>`
          : `<div class="opnote warn">Запрос на исправление отправлен директору: ${esc(row.fixReason || "")}</div>`)
      : (row.fixApproved || caps.isDirector)
        ? `<button class="btn ghost wide" onclick="${inSheet ? 'closeSheet();' : ''}openEditCashEntryModal('${esc(row.id)}')">Редактировать строку</button>`
        : `<button class="btn ghost wide" onclick="requestCashbookFix('${esc(row.id)}')">Прошу исправить</button>`;

  return `
    <div class="${inSheet ? '' : 'detail-card'}">
      <div class="detail-head">
        <span class="opicon ${isIncome ? 'teal' : 'amber'}">
          ${isIncome
            ? `<svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>`
            : `<svg class="ic" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`}
        </span>
        <div class="grow">
          <h2>${esc(row.cat)}</h2>
          <small>${esc(branch.name)} · ${esc(row.date)}${row.orderNo ? ' · ' + esc(row.orderNo) : ''}</small>
        </div>
        ${inSheet ? `<button class="xbtn" onclick="closeSheet()" aria-label="Закрыть">✕</button>` : ''}
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <span class="op-amt ${isIncome ? 'plus' : 'minus'}" style="font-size:24px">${amt}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <span class="pill blue">${esc(row.payMethod)}</span>
          ${linkedPay ? `<span class="pill green">Оплата заказа</span>` : ""}
        </div>
      </div>

      ${row.rowErr ? `<div class="opnote warn">Замечание по строке: ${esc(row.rowErr)}</div>` : ''}

      <div>
        <div class="detail-kv"><span>Способ</span><b>${esc(row.payMethod)}</b></div>
        <div class="detail-kv"><span>Контрагент / заказ</span><b>${esc(row.client || row.orderNo || '—')}</b></div>
        <div class="detail-kv"><span>Движение сейфа</span><b class="num">${row.safeDelta >= 0 ? '+' + fmtRub(row.safeDelta) : '−' + fmtRub(Math.abs(row.safeDelta))}</b></div>
        <div class="detail-kv"><span>Электронные</span><b class="num">${row.elecDelta >= 0 ? '+' + fmtRub(row.elecDelta) : '−' + fmtRub(Math.abs(row.elecDelta))}</b></div>
      </div>

      ${linkedOrd ? `
      <div class="detail-box">
        <span style="font-size:11.5px;font-weight:700;color:var(--mut)">Связанный заказ</span>
        <button type="button" class="row-i" style="padding:6px 0;border:0" onclick="openOrder('${esc(linkedOrd.id)}')">
          <div><b>${esc(linkedOrd.cb || `#${linkedOrd.number}`)} · ${esc(linkedOrd.client)}</b><small>Оплачено ${fmtRub(linkedOrd.paid)} · Остаток ${linkedOrd.hasUnpriced ? 'Цена не указана' : fmtRub(linkedOrd.remaining)}</small></div>
          <span class="btn text">Открыть →</span>
        </button>
      </div>` : ""}

      ${row.comment ? `<div class="opnote">${esc(row.comment)}</div>` : ''}

      <div class="detail-box">
        <span style="font-size:12px;font-weight:700;color:var(--mut)">После операции</span>
        <div class="detail-kv" style="padding:5px 0"><span>Сейф</span><b class="${row.balanceAfter < 0 ? 'c-neg' : ''}">${fmtRub(row.balanceAfter)}</b></div>
      </div>

      ${actionBtn}
    </div>
  `;
}

function selectCashEntry(id) {
  state.selectedCashId = id;
  if (window.innerWidth < 960) {
    const all = getCashbookAllData();
    const res = all.list.find(x => x.branch.code === Cashbook.selectedBranch) || Cashbook.computeBranch(Cashbook.selectedBranch);
    const row = res?.rows?.find(r => r.id === id);
    if (row) {
      document.getElementById("sheetBody").innerHTML = buildCashDetailHtml(row, res.branch, true);
      const sh = document.getElementById("orderSheet");
      sh.classList.add("show"); sh.setAttribute("aria-hidden", "false");
    }
    return;
  }
  renderReports();
}

function renderReports() {
  const pane = document.getElementById("pane-reports");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.canSeeCashbooks) {
    pane.innerHTML = `<div class="empty-state"><b>Нет доступа к кассам</b><p>У вашей учётной записи нет назначенных касс.</p></div>`;
    return;
  }

  const all = getCashbookAllData();
  const availBranches = Cashbook.branches.slice();
  if (!availBranches.length) {
    pane.innerHTML = `<div class="empty-state"><b>Нет доступных касс</b></div>`;
    return;
  }
  if (availBranches.length === 1) Cashbook.selectedBranch = availBranches[0].code;
  else if (Cashbook.selectedBranch !== "all" && !availBranches.some(b => b.code === Cashbook.selectedBranch)) Cashbook.selectedBranch = "all";

  const tabs = availBranches.length > 1 ? [{ code: "all", name: "Все точки" }, ...availBranches] : availBranches;
  const shortName = name => String(name || "").replace(/^Шоу-рум\s+/i, "").replace(/\s*\([^)]+\)/g, "");

  const topBar = `
    <div class="bar">
      <div class="chips">
        ${tabs.map(b => `<button class="chip" aria-pressed="${Cashbook.selectedBranch === b.code}" onclick="state.selectedCashId=null;setCashbookPeriod({branch:'${esc(b.code)}'})">${esc(shortName(b.name))}</button>`).join("")}
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <div style="display:inline-flex;align-items:center;gap:6px">
          <button class="ibtn" style="width:34px;height:34px;border-radius:10px" onclick="stepCashMonth(-1)" aria-label="Предыдущий месяц">‹</button>
          <span class="pill" style="height:34px;padding:0 12px;font-size:13px">${MONTHS[Cashbook.month - 1]} ${Cashbook.year}</span>
          <button class="ibtn" style="width:34px;height:34px;border-radius:10px" onclick="stepCashMonth(1)" aria-label="Следующий месяц">›</button>
        </div>
        ${Cashbook.selectedBranch !== "all" ? `
          <button class="btn ghost sm" onclick="state.reportsMode=state.reportsMode==='feed'?'table':'feed';renderReports()">${state.reportsMode === 'feed' ? 'Таблица' : 'Лента'}</button>
          <button class="btn ghost sm" onclick="exportCurrentCashbookCsv()">CSV</button>
        ` : ''}
      </div>
    </div>
  `;

  if (Cashbook.selectedBranch === "all") {
    pane.innerHTML = `
      ${topBar}
      <div class="opstats">
        <div class="opstat"><span class="opicon"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg></span><div><small>В сейфах (${all.list.length} т.)</small><b class="${all.totalSafe < 0 ? 'c-neg' : ''}">${fmtRub(all.totalSafe)}</b></div></div>
        <div class="opstat"><span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h4M7 16h10"/></svg></span><div><small>Электронные</small><b>${fmtRub(all.totalElec)}</b></div></div>
        <div class="opstat"><span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg></span><div><small>Продажи</small><b>${fmtRub(all.totalRevenue)}</b><em>${all.totalM2} м² · ${fmtRub(all.avgPriceM2)}/м²</em></div></div>
        <div class="opstat"><span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></span><div><small>Инкассация Алиса</small><b>${fmtRub(all.totalInkass)}</b><em>${all.pendingFixes ? all.pendingFixes + ' на правке' : 'Без замечаний'}</em></div></div>
      </div>
      <section class="panel"><div class="rows">
        ${all.list.map(x => `
          <button class="row-i" onclick="state.selectedCashId=null;setCashbookPeriod({branch:'${esc(x.branch.code)}'})">
            <div><b>${esc(x.branch.name)}</b> ${x.branch.closed ? `<span class="tag-closed">Месяц закрыт</span>` : ''}<small>Начало: ${fmtRub(x.openingSafe)} · Операций: ${x.rows.length}${x.errCount ? ` · Замечаний: ${x.errCount}` : ''}</small></div>
            <div class="row-r"><b class="${x.closingSafe < 0 ? 'c-neg' : ''}">${fmtRub(x.closingSafe)}</b><small>${x.branch.kind === 'office' ? 'Расходы ' + fmtRub(x.expensesTotal) : 'Выручка ' + fmtRub(x.revenue)}</small></div>
          </button>
        `).join("")}
      </div></section>
    `;
    return;
  }

  const res = all.list.find(x => x.branch.code === Cashbook.selectedBranch) || Cashbook.computeBranch(Cashbook.selectedBranch);
  if (!res) { pane.innerHTML = topBar + `<div class="empty-state"><b>Нет данных по точке</b></div>`; return; }
  const b = res.branch, isOffice = b.kind === "office";
  const inCount = res.rows.filter(x => x.income > 0).length;
  const outCount = res.rows.filter(x => x.expense > 0).length;
  const fixCount = res.rows.filter(x => x.fixRequested && !x.fixApproved).length;

  let filtered = res.rows.slice();
  if (state.cashFilter === "in") filtered = filtered.filter(x => x.income > 0);
  if (state.cashFilter === "out") filtered = filtered.filter(x => x.expense > 0);
  if (state.cashFilter === "fix") filtered = filtered.filter(x => x.fixRequested || x.rowErr);
  if (state.cashMethod === "safe") filtered = filtered.filter(x => isSafePayMethod(x.payMethod) || (!b.transfersElectronic && /перевод/i.test(x.payMethod || "")));
  if (state.cashMethod === "elec") filtered = filtered.filter(x => !(isSafePayMethod(x.payMethod) || (!b.transfersElectronic && /перевод/i.test(x.payMethod || ""))));
  if (state.cashQuery.trim()) {
    const q = state.cashQuery.toLowerCase();
    filtered = filtered.filter(x => (`${x.cat} ${x.comment || ""} ${x.client || ""} ${x.orderNo || ""} ${x.income} ${x.expense}`).toLowerCase().includes(q));
  }

  const selRow = filtered.find(x => x.id === state.selectedCashId) || filtered[0] || null;
  if (selRow && !state.selectedCashId) state.selectedCashId = selRow.id;

  const byDate = new Map();
  filtered.forEach(row => {
    const k = row.date || "Без даты";
    if (!byDate.has(k)) byDate.set(k, []);
    byDate.get(k).push(row);
  });

  const td = todayIso();
  const todayRows = res.rows.filter(x => x.date === td);
  const shiftDate = todayRows.length ? td : (res.rows[res.rows.length - 1]?.date || td);
  const shiftRows = todayRows.length ? todayRows : res.rows.filter(x => x.date === shiftDate);
  const shiftIn = roundMoney(shiftRows.reduce((s, x) => s + Number(x.income || 0), 0));
  const shiftOut = roundMoney(shiftRows.reduce((s, x) => s + Number(x.expense || 0), 0));

  pane.innerHTML = `
    ${topBar}
    ${b.closed ? `<div class="opnote warn" style="margin-bottom:10px"><b>Месяц закрыт</b> — добавление и исправление операций заблокировано.</div>` : ""}
    ${res.closingSafe < 0 ? `<div class="opnote warn" style="margin-bottom:10px"><b>Отрицательный остаток сейфа (${fmtRub(res.closingSafe)})</b></div>` : ""}

    <div class="opstats">
      <div class="opstat"><span class="opicon"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg></span><div><small>В сейфе</small><b class="${res.closingSafe < 0 ? 'c-neg' : ''}">${fmtRub(res.closingSafe)}</b><em>Начало: ${fmtRub(res.openingSafe)}</em></div></div>
      <div class="opstat"><span class="opicon violet"><svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h4M7 16h10"/></svg></span><div><small>${isOffice ? 'Приход' : 'Электронные'}</small><b>${fmtRub(isOffice ? roundMoney(res.rows.reduce((s, x) => s + x.income, 0)) : res.closingElec)}</b></div></div>
      <div class="opstat"><span class="opicon teal"><svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg></span><div><small>${isOffice ? 'Операций' : 'Продажи'}</small><b>${isOffice ? res.rows.length : fmtRub(res.revenue)}</b>${!isOffice ? `<em>${res.m2Net} м²</em>` : ''}</div></div>
      <div class="opstat"><span class="opicon amber"><svg class="ic" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></span><div><small>Расходы</small><b>${fmtRub(res.expensesTotal)}</b>${res.errCount ? `<em>${res.errCount} замечаний</em>` : ''}</div></div>
    </div>

    <div class="shift-bar">
      <div class="shift-meta">
        <span><b>${shiftDate === td ? 'Смена сегодня' : 'Последняя смена'}</b> <span class="mono" style="color:var(--mut)">(${esc(shiftDate)})</span></span>
        <span>Приход <b class="c-pos">+${fmtRub(shiftIn)}</b></span>
        <span>Расход <b class="${shiftOut ? 'c-neg' : ''}">−${fmtRub(shiftOut)}</b></span>
        <span>В сейфе <b class="${res.closingSafe < 0 ? 'c-neg' : ''}">${fmtRub(res.closingSafe)}</b></span>
      </div>
      ${!b.closed ? `
      <div class="shift-acts">
        ${!isOffice ? `
          <button class="btn ok sm" onclick="openCashEntryModal('${esc(b.code)}','sale')">+ Продажа</button>
          <button class="btn ghost sm" onclick="openCashEntryModal('${esc(b.code)}','expense')">+ Расход</button>
          <button class="btn ghost sm" onclick="openCashEntryModal('${esc(b.code)}','inkass')">+ Инкассация</button>
        ` : `
          <button class="btn ok sm" onclick="openCashEntryModal('${esc(b.code)}','sale')">+ Приход</button>
          <button class="btn ghost sm" onclick="openCashEntryModal('${esc(b.code)}','expense')">+ Расход</button>
        `}
      </div>` : ""}
    </div>

    <div class="bar">
      <div class="search">
        <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="cashSearch" type="search" placeholder="ЦБ, клиент, категория или сумма" value="${esc(state.cashQuery)}">
      </div>
      ${!isOffice && !b.closed ? `<button class="btn ghost sm" onclick="toggleBranchTransfers('${esc(b.code)}')">Переводы: ${b.transfersElectronic ? 'в электронный' : 'в сейф'}</button>` : ''}
    </div>

    ${state.reportsMode === "feed" ? `
      <div class="crm-split">
        <div class="crm-left">
          <div class="seg" style="width:fit-content">
            <button aria-selected="${state.cashFilter === 'all'}" onclick="state.cashFilter='all';renderReports()">Все (${res.rows.length})</button>
            <button aria-selected="${state.cashFilter === 'in'}" onclick="state.cashFilter='in';renderReports()">Приход (${inCount})</button>
            <button aria-selected="${state.cashFilter === 'out'}" onclick="state.cashFilter='out';renderReports()">Расход (${outCount})</button>
            <button aria-selected="${state.cashFilter === 'fix'}" onclick="state.cashFilter='fix';renderReports()">Правки (${fixCount})</button>
          </div>
          <div class="chips">
            <button class="chip" aria-pressed="${state.cashMethod === 'all'}" onclick="state.cashMethod='all';renderReports()">Все способы</button>
            <button class="chip" aria-pressed="${state.cashMethod === 'safe'}" onclick="state.cashMethod='safe';renderReports()">Сейф</button>
            <button class="chip" aria-pressed="${state.cashMethod === 'elec'}" onclick="state.cashMethod='elec';renderReports()">Электронные</button>
          </div>

          ${Array.from(byDate.entries()).map(([dt, arr]) => `
            <div class="sec-h"><h3>${esc(dt)} <span class="sec-cnt">${arr.length}</span></h3></div>
            ${arr.map(row => {
              const isIn = row.income > 0;
              const isSel = selRow && selRow.id === row.id;
              const isLinked = state.rawPayments.some(p => p.cashbook_entry_id === row.id);
              return `
              <button type="button" class="op-row-card ${isSel ? 'sel' : ''}" data-entity-id="${esc(row.id)}" onclick="selectCashEntry('${esc(row.id)}')">
                <span class="opicon ${isIn ? 'teal' : 'amber'}" style="width:36px;height:36px;border-radius:11px">
                  ${isIn
                    ? `<svg class="ic s" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>`
                    : `<svg class="ic s" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`}
                </span>
                <div class="grow" style="min-width:0">
                  <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px">
                    <b class="trunc" style="font-size:15px">${esc(row.cat)}</b>
                    <span class="op-amt ${isIn ? 'plus' : 'minus'}">${isIn ? '+' + fmtRub(row.income) : '−' + fmtRub(row.expense)}</span>
                  </div>
                  <div style="font-size:12.5px;color:var(--mut);margin-top:2px" class="trunc">${esc([row.orderNo, row.client, row.comment].filter(Boolean).join(" · ") || "Без комментария")}</div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid var(--line);font-size:12px;color:var(--mut)">
                    <span>${esc(row.payMethod)}${isLinked ? ' · <strong style="color:var(--green)">Оплата заказа</strong>' : ''}${row.fixRequested && !row.fixApproved ? ' · <strong style="color:var(--amber)">Запрос правки</strong>' : ''}</span>
                    <span class="num ${row.balanceAfter < 0 ? 'c-neg' : ''}">Сейф ${fmtRub(row.balanceAfter)}</span>
                  </div>
                </div>
              </button>`;
            }).join("")}
          `).join("") || `<div class="empty-state"><b>За этот месяц операций нет</b></div>`}
        </div>
        <div class="crm-right">${buildCashDetailHtml(selRow, b, false)}</div>
      </div>
    ` : `
      <section class="panel"><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Дата</th>${!isOffice ? '<th>Заказ</th>' : ''}<th>Категория</th><th>Оплата</th><th class="r">Приход</th><th class="r">Расход</th><th class="r">Остаток</th><th></th></tr></thead>
        <tbody>
          ${filtered.map(row => `
            <tr data-entity-id="${esc(row.id)}" class="${row.balanceAfter < 0 ? 'row-neg' : row.rowErr ? 'row-err' : ''}">
              <td class="mono">${esc(row.date)}</td>
              ${!isOffice ? `<td>${row.orderNo ? `<span class="pill cb">${esc(row.orderNo)}</span>` : '—'}</td>` : ''}
              <td><b>${esc(row.cat)}</b><div style="font-size:12px;color:var(--mut)">${esc(row.comment || row.client || '')}</div></td>
              <td>${esc(row.payMethod)}</td>
              <td class="r c-pos">${row.income ? fmtRub(row.income) : '—'}</td>
              <td class="r c-neg">${row.expense ? fmtRub(row.expense) : '—'}</td>
              <td class="r ${row.balanceAfter < 0 ? 'c-neg' : ''}"><b>${fmtRub(row.balanceAfter)}</b></td>
              <td class="r">
                ${row.rowErr ? `<span class="pill amber">${esc(row.rowErr)}</span> ` : ''}
                ${!b.closed ? (
                  row.fixRequested && !row.fixApproved
                    ? (caps.isDirector ? `<button class="btn pri xs" onclick="decideCashbookFix('${esc(row.id)}',true)">Разрешить</button>` : `<span class="pill">На проверке</span>`)
                    : (row.fixApproved || caps.isDirector)
                      ? `<button class="btn ghost xs" onclick="openEditCashEntryModal('${esc(row.id)}')">Править</button>`
                      : `<button class="btn text" onclick="requestCashbookFix('${esc(row.id)}')">Исправить?</button>`
                ) : ''}
              </td>
            </tr>
          `).join("") || `<tr><td colspan="8" style="text-align:center;color:var(--mut);padding:28px">За этот месяц операций нет</td></tr>`}
        </tbody>
      </table></div></section>
    `}
  `;
  const ci = document.getElementById("cashSearch");
  if (ci) ci.oninput = e => {
    state.cashQuery = e.target.value; renderReports();
    const el = document.getElementById("cashSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };
}

function exportCurrentCashbookCsv() {
  const all = getCashbookAllData();
  const res = all.list.find(x => x.branch.code === Cashbook.selectedBranch);
  Cashbook.exportCsv(Cashbook.selectedBranch, res);
  showToast("CSV сохранён");
}

/* ==================== 3. ЗАКАЗЫ (АГРЕГАТЫ 009 + ФИЛЬТРЫ ПО ОПЛАТЕ) ==================== */
function buildOrderDetailHtml(o, inSheet = false) {
  if (!o) return `<div class="detail-card"><div style="text-align:center;color:var(--mut);padding:32px">Выберите заказ слева</div></div>`;
  const caps = getCaps();
  const whNames = (o.warehouses || []).map(w => w === "tver" ? "Тверь" : "Балашиха").join(" + ") || "Склад не назначен";
  const couriers = state.staff.filter(s => (s.roles || []).includes("courier"));
  const histCache = state.orderHistoryCache[o.id];
  const payBadge = o.hasUnpriced ? { label: "Уточнить цену", tone: "amber" } : (PAY_STATE_RU[o.paymentState] || PAY_STATE_RU.unpaid);

  return `
    <div class="${inSheet ? '' : 'detail-card'}">
      <div class="detail-head">
        <span class="opicon ${o.tone === 'amber' ? 'amber' : o.tone === 'green' ? 'teal' : 'blue'}">
          <svg class="ic" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>
        </span>
        <div class="grow">
          <h2>${esc(o.cb || `Заказ #${o.number || ""}`)}</h2>
          <small>${esc(whNames)} · ${esc(o.channel || "Дилер")} · ${esc(o.client)}</small>
        </div>
        ${inSheet ? `<button class="xbtn" onclick="closeSheet()" aria-label="Закрыть">✕</button>` : ''}
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <span class="pill ${o.tone === 'amber' ? 'amber' : o.tone === 'green' ? 'green' : o.tone === 'red' ? 'red' : 'blue'}">${esc(o.stageLabel)}</span>
          <span class="pill ${payBadge.tone}">${esc(payBadge.label)}</span>
          <span class="pill ${channelTone(o.channel)}">${esc(channelLabel(o.channel))}</span>
          ${o.partial ? `<span class="pill amber">Частичная / мульти</span>` : ''}
        </div>
        <span style="font-size:12.5px;color:var(--mut)">${esc(o.shipOn)}</span>
      </div>

      <div class="facts">
        <div><span>Упаковки</span><b>${o.packs ? `${o.packs} уп.` : "—"}</b></div>
        <div><span>Сборка</span><b>${esc(o.whStateLabel)}</b></div>
        <div><span>Доставка</span><b>${esc(o.delivStateLabel)}</b></div>
      </div>

      <div class="detail-box">
        <div class="detail-kv" style="padding:4px 0"><span>Стоимость заказа</span><b data-order-total="${esc(o.id)}">${o.hasUnpriced ? 'Цена не указана' : fmtRub(o.amount)}</b></div>
        <div class="detail-kv" style="padding:4px 0"><span>Оплачено</span><b data-order-paid="${esc(o.id)}" class="${!o.hasUnpriced && o.paid >= o.amount && o.amount > 0 ? 'c-pos' : ''}">${fmtRub(o.paid)}</b></div>
        <div class="detail-kv" style="padding:4px 0"><span>Остаток к оплате</span><b data-order-rem="${esc(o.id)}" class="${o.remaining > 0 ? 'c-neg' : 'c-pos'}">${o.hasUnpriced ? 'Цена не указана' : fmtRub(o.remaining)}</b></div>
        <div class="detail-kv" style="padding:4px 0"><span>Координатор</span><b>${esc(o.manager)}</b></div>
        ${o.salesManager ? `<div class="detail-kv" style="padding:4px 0"><span>Менеджер</span><b>${esc(o.salesManager)}</b></div>` : ""}
        <div class="detail-kv" style="padding:4px 0"><span>Адрес / тел.</span><b>${esc(o.address)} · ${esc(o.phone)}</b></div>
      </div>

      <!-- Состав заказа (загружается on-demand при открытии карточки) -->
      <div class="detail-box">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Позиции заказа (${o.itemsCount || o.items.length})</span>
        ${_orderDetailLoading.has(o.id) ? `<div class="skel"></div><div class="skel"></div>` :
          o.items.length ? o.items.map(it => `
          <div class="detail-kv" style="padding:4px 0">
            <span><b>${esc(it.name)}</b> <small class="mono" style="color:var(--mut)">${esc(it.sku)}</small><br><small style="color:var(--mut)">${Number(it.quantity)} ${esc(it.unit)} × ${it.unit_price != null ? fmtRub(it.unit_price) : 'Цена не указана'}</small></span>
            <b>${it.unit_price != null ? fmtRub(it.amount != null ? it.amount : roundMoney(Number(it.quantity) * Number(it.unit_price))) : 'Цена не указана'}</b>
          </div>
        `).join("") : `<div style="font-size:13px;color:var(--mut)">${esc(o.itemsSummary || "Нажмите на карточку для загрузки состава")}</div>`}
      </div>

      <!-- Платежи по заказу с индикатором связи с кассой (cashbook_entry_id) -->
      ${o.payments?.length ? `
      <div class="detail-box">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Платежи (${o.payments.length})</span>
        ${o.payments.map(p => `
          <div class="detail-kv" style="padding:4px 0">
            <span><b class="mono">${esc(p.paid_on)}</b> · ${esc(p.method)} ${p.cashbook_entry_id ? `<span class="pill green" style="font-size:10.5px;padding:1px 6px">Касса</span>` : ''}</span>
            <b class="c-pos">+${fmtRub(p.amount)}</b>
          </div>
        `).join("")}
      </div>` : ""}

      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${caps.canManageDelivery ? `<button class="btn pri xs" onclick="openUploadPdfModal('${esc(o.id)}')">+ 1С PDF</button>` : ""}
        ${caps.canManageDelivery ? `<button class="btn ghost xs" onclick="AlmalyViews.openCreateWarehouseJobModal('${esc(o.id)}')">+ На склад</button>` : ''}
        ${caps.canManageDelivery ? `<button class="btn ghost xs" onclick="AlmalyViews.openCreateShipmentModal('${esc(o.id)}')">+ Отгрузка / Рейс</button>` : ''}
        ${caps.canManageDelivery ? `<button class="btn ghost xs" onclick="openPaymentModal('${esc(o.id)}')">+ Прямая оплата</button>` : ''}
        <button class="btn ghost xs" onclick="AlmalyOps.promptComment('orders','${esc(o.id)}', ()=>loadOrderDetail('${esc(o.id)}',{force:true}))">+ Комментарий</button>
        ${caps.canSeeMap && o.lat != null && o.lng != null ? `<button class="btn ghost xs" onclick="${inSheet ? 'closeSheet();' : ''}switchTab('map');flyToOrder('${esc(o.id)}')">На карте</button>` : ''}
      </div>

      <div style="display:grid;gap:6px">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Документы 1С (${o.docs.length})</span>
        ${o.docs.map(d => {
          const files = histCache?.docFiles?.[d.id] || [];
          return `
          <div class="line-box" style="margin:0;flex-wrap:wrap;gap:6px">
            <span><b>${esc(d.num)} · v${d.ver}</b> · ${esc(d.packs)} <small style="color:var(--mut)">${esc(d.date)}</small></span>
            <div style="display:flex;gap:4px">
              ${files.length ? `<button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(files[0].id)}', true)">Открыть PDF</button><button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(files[0].id)}', false)">Скачать</button>` : `<span style="font-size:11.5px;color:var(--mut)">Без файла</span>`}
            </div>
          </div>`;
        }).join("") || `<div class="opnote">Упаковочный лист 1С (PDF) ещё не загружен</div>`}
      </div>

      <div style="display:grid;gap:6px">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Складские задания (${o.picks.length})</span>
        ${o.picks.map(p => {
          const st = window.AlmalyViews?.WH_STATES?.[p.state] || { label: p.state, tone: "blue" };
          return `
          <div class="line-box" style="margin:0;flex-direction:column;align-items:stretch;gap:4px" data-entity-id="${esc(p.id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <b>${esc(p.whName)} · <span class="mono">${esc(p.shipOn || "")}</span>${p.assigneeName ? ` · ${esc(p.assigneeName)}` : ""}</b>
              <span class="pill ${st.tone}">${esc(st.label)}</span>
            </div>
            ${p.instructions ? `<small style="color:var(--mut)">Инструкция: ${esc(p.instructions)}</small>` : ""}
          </div>`;
        }).join("") || `<div class="opnote">Задания на склад ещё не созданы</div>`}
      </div>

      <div style="display:grid;gap:8px">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Отгрузки и рейсы (${o.shipments.length})</span>
        ${o.shipments.map((s, idx) => {
          const st = window.AlmalyViews?.SHIP_STATES?.[s.state] || { label: s.state, tone: "blue" };
          const mLbl = window.AlmalyViews?.METHOD_LABELS?.[s.method] || s.method;
          const isDone = ["delivered", "partial", "failed", "cancelled"].includes(s.state);
          const canEditShip = caps.canManageDelivery && (s.state === "planned" || s.state === "in_transit");
          return `
          <div class="detail-box" style="gap:6px" data-shipment-id="${esc(s.id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
              <b>Рейс #${idx + 1} · ${esc(mLbl)}</b>
              <div style="display:flex;gap:6px;align-items:center">
                ${canEditShip ? `<button class="btn ghost xs" data-edit-ship="${esc(s.id)}" onclick="AlmalyViews.openEditShipmentModal('${esc(s.id)}')">Изменить</button>` : ""}
                <span class="pill ${st.tone}">${esc(st.label)}</span>
              </div>
            </div>
            <div style="font-size:12.5px;color:var(--mut)">${esc([s.scheduled_on || "Без даты", s.delivery_window, s.recipient, s.address].filter(Boolean).join(" · "))}</div>
            ${s.comment ? `<div style="font-size:12px;color:var(--mut)">Комментарий: ${esc(s.comment)}</div>` : ""}
            ${s.pendingTransfer ? `
              <div class="opnote warn">
                <div class="grow"><b>Запрос передачи:</b> ${esc(s.pendingTransfer.reason)}</div>
                ${caps.canManageDelivery ? `<div style="display:flex;gap:6px"><button class="btn pri xs" onclick="resolveTransfer('${esc(s.pendingTransfer.id)}',true)">Одобрить</button><button class="btn ghost xs" onclick="resolveTransfer('${esc(s.pendingTransfer.id)}',false)">Отклонить</button></div>` : ""}
              </div>` : ""}
            ${s.method === "courier" && caps.canManageDelivery && !isDone && couriers.length ? `
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <select class="pill" style="height:30px;padding:0 8px;border:1px solid var(--line2)" onchange="if(this.value) assignShipmentCourier('${esc(s.id)}', this.value)">
                  <option value="">Курьер: ${esc(s.courierName)}</option>
                  ${couriers.map(c => `<option value="${esc(c.id)}" ${c.id === s.courier_id ? 'selected' : ''}>${esc(c.display_name)}</option>`).join("")}
                </select>
                ${s.courier_locked ? `<span style="font-size:11.5px;color:var(--mut)">зафиксирован вручную</span>` : ""}
              </div>` : ""}
            ${(s.method === "pickup" || s.method === "carrier") && caps.canManageDelivery && !isDone ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${s.state !== "in_transit"
                  ? `<button class="btn pri xs" onclick="AlmalyViews.departShipment('${esc(s.id)}')">Отгрузить (${esc(mLbl)})</button>`
                  : `<button class="btn ok xs" onclick="AlmalyViews.submitReceiptFull('${esc(s.id)}', false)">Подтвердить получение</button>
                     <button class="btn ghost xs" onclick="AlmalyViews.openPartialReceiptModal('${esc(s.id)}')">Частично</button>`}
              </div>` : ""}
          </div>`;
        }).join("") || `<div class="opnote">Отгрузки по заказу ещё не оформлены</div>`}
      </div>

      ${histCache?.history?.length ? `
      <div style="display:grid;gap:6px">
        <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">История движения заказа</span>
        ${histCache.history.map(h => `
          <div class="opnote" style="flex-direction:column;gap:2px;padding:8px 10px">
            <div style="display:flex;justify-content:space-between;width:100%;font-size:12px"><b>${esc(h.action)}</b><span style="color:var(--mut)">${String(h.created_at || "").slice(0, 16).replace("T", " ")}</span></div>
            ${h.comment ? `<span>${esc(h.comment)}</span>` : ""}
          </div>
        `).join("")}
      </div>` : ""}
    </div>
  `;
}

function selectOrderCard(id) {
  state.selectedOrderId = id;
  if (state.live) loadOrderDetail(id);
  if (window.innerWidth < 960) { openOrder(id); return; }
  renderOrders();
}

function renderOrdersInto(paneId, channelScope) {
  const pane = document.getElementById(paneId);
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.canSeeOrders) { pane.innerHTML = ""; return; }
  const isAvito = channelScope === "avito";

  let base = state.orders.slice();
  if (channelScope) base = base.filter(o => normalizeChannel(o.channel) === channelScope);

  let list = base.slice();
  if (isAvito) {
    if (state.avitoDeliveryFilter === "courier") list = list.filter(o => o.shipments.some(s => s.method === "courier"));
    if (state.avitoDeliveryFilter === "pickup") list = list.filter(o => o.shipments.some(s => s.method === "pickup"));
    if (state.avitoDeliveryFilter === "carrier") list = list.filter(o => o.shipments.some(s => s.method === "carrier"));
    if (state.avitoDeliveryFilter === "need1c") list = list.filter(o => !o.docs.length);
  } else {
    if (state.orderFilter === "balashikha") list = list.filter(o => o.warehouses.includes("balashikha"));
    if (state.orderFilter === "tver") list = list.filter(o => o.warehouses.includes("tver"));
    if (state.orderFilter === "need1c") list = list.filter(o => !o.docs.length);
  }

  // Фильтры по оплате (Этап 011, раздел 1)
  if (state.orderPayFilter === "unpaid") list = list.filter(o => !o.hasUnpriced && o.paid <= 0);
  if (state.orderPayFilter === "partial") list = list.filter(o => !o.hasUnpriced && o.paid > 0 && o.remaining > 0);
  if (state.orderPayFilter === "paid") list = list.filter(o => !o.hasUnpriced && o.amount > 0 && o.remaining <= 0);
  if (state.orderPayFilter === "unpriced") list = list.filter(o => o.hasUnpriced);

  if (state.orderQuery.trim()) {
    const q = state.orderQuery.toLowerCase();
    list = list.filter(o => (`#${o.number} ${o.cb} ${o.client} ${o.itemsSummary} ${o.address} ${o.courier} ${o.phone}`).toLowerCase().includes(q));
  }

  const selOrd = list.find(o => o.id === state.selectedOrderId) || list[0] || null;
  if (selOrd && state.tab === (channelScope || "orders") && !list.some(o => o.id === state.selectedOrderId)) {
    state.selectedOrderId = selOrd.id;
    if (state.live && !state.orderDetailsCache[selOrd.id]) loadOrderDetail(selOrd.id);
  }

  const searchId = `ordSearch-${channelScope || "all"}`;
  pane.innerHTML = `
    <div class="bar">
      <div class="search">
        <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="${searchId}" type="search" placeholder="№ заказа, ЦБ, клиент, товар, адрес" value="${esc(state.orderQuery)}">
      </div>
      ${isAvito ? `
      <div class="chips">
        ${[["all","Все"],["courier","Курьер"],["pickup","Самовывоз"],["carrier","ТК"],["need1c","Без 1С"]].map(([id,lbl]) =>
          `<button class="chip" aria-pressed="${state.avitoDeliveryFilter === id}" onclick="state.avitoDeliveryFilter='${id}';renderOrders()">${lbl}</button>`
        ).join("")}
      </div>` : `
      <div class="chips">
        ${[["all","Все склады"],["balashikha","Балашиха"],["tver","Тверь"],["need1c","Без 1С"]].map(([id,lbl]) =>
          `<button class="chip" aria-pressed="${state.orderFilter === id}" onclick="state.orderFilter='${id}';renderOrders()">${lbl}</button>`
        ).join("")}
      </div>`}
    </div>

    <div class="chips" style="margin-bottom:10px">
      ${[
        ["all","Все оплаты"],
        ["unpaid","Не оплачено"],
        ["partial","Частично"],
        ["paid","Оплачено"],
        ["unpriced","Уточнить цену"],
      ].map(([id,lbl]) => `<button class="chip" aria-pressed="${state.orderPayFilter === id}" onclick="state.orderPayFilter='${id}';renderOrders()">${lbl}</button>`).join("")}
    </div>

    <div class="crm-split">
      <div class="crm-left">
        ${list.map(o => {
          const isSel = selOrd && selOrd.id === o.id;
          const payBadge = o.hasUnpriced ? { label: "Уточнить цену", tone: "amber" } : (PAY_STATE_RU[o.paymentState] || PAY_STATE_RU.unpaid);
          return `
          <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(o.shipmentId || o.id)}" onclick="selectOrderCard('${esc(o.id)}')">
            <div class="ocard-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="pill ${o.cb ? 'cb' : 'amber'}">${esc(o.cb || `#${o.number || ""}`)}</span>
                <span class="pill ${payBadge.tone}">${esc(payBadge.label)}</span>
                <span class="pill ${o.tone === 'amber' ? 'amber' : o.tone === 'green' ? 'green' : o.tone === 'red' ? 'red' : 'blue'}">${esc(o.stageLabel)}</span>
                ${!channelScope ? `<span class="pill ${channelTone(o.channel)}">${esc(channelLabel(o.channel))}</span>` : ''}
              </div>
              <b class="num">${o.hasUnpriced ? 'Цена не указана' : fmtRub(o.amount)}</b>
            </div>
            <div class="ocard-main">
              <b>${esc(o.client)}</b>
              <span>${esc(o.itemsSummary || o.address)}${o.packs ? ` · ${o.packs} уп.` : ''}</span>
            </div>
            <div class="ocard-foot">
              <span>Сборка: ${esc(o.whStateLabel)} · Доставка: ${esc(o.delivStateLabel)}</span>
              <span class="${o.remaining > 0 ? 'c-neg' : 'c-pos'}">${o.hasUnpriced ? `Опл. ${fmtRub(o.paid)}` : o.remaining > 0 ? `Ост. ${fmtRub(o.remaining)}` : (o.amount > 0 ? 'Оплачен' : '')}</span>
            </div>
          </article>`;
        }).join("") || `<div class="empty-state"><b>Заказов по фильтру нет</b></div>`}
      </div>

      <div class="crm-right">
        ${buildOrderDetailHtml(selOrd, false)}
      </div>
    </div>
  `;
  const inp = document.getElementById(searchId);
  if (inp) inp.oninput = e => {
    state.orderQuery = e.target.value; renderOrders();
    const el = document.getElementById(searchId); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };
}

function renderOrders() {
  renderOrdersInto("pane-ozon", "ozon");
  renderOrdersInto("pane-dealers", "dealers");
  renderOrdersInto("pane-avito", "avito");
  renderOrdersInto("pane-orders", null);
}

/* ==================== 4. ПОЛНОЦЕННАЯ КАРТОЧКА КЛИЕНТА И СДЕЛКИ (ЭТАП 2) ==================== */
const _clientExtrasLoading = new Set();
async function loadClientExtras(clientId, { start = "", end = "", force = false } = {}) {
  if (!state.live || !clientId) return;
  const cur = state.clientExtrasCache[clientId];
  if (!force && cur && cur.start === start && cur.end === end) return;
  if (_clientExtrasLoading.has(clientId)) return;
  const epoch = Api.getSessionEpoch();
  _clientExtrasLoading.add(clientId);
  try {
    const [contacts, history, summary] = await Promise.all([
      Api.listClientContacts(clientId).catch(() => []),
      readPages(page => Api.listClientHistory(clientId, page)).catch(() => []),
      Api.getClientSummary(clientId, { start: start || undefined, end: end || undefined }).catch(() => null),
    ]);
    if (epoch !== Api.getSessionEpoch()) return;
    state.clientExtrasCache[clientId] = {
      contacts: Array.isArray(contacts) ? contacts : [],
      history: Array.isArray(history) ? history : [],
      summary,
      start, end,
    };
    renderDeals();
  } finally {
    _clientExtrasLoading.delete(clientId);
  }
}

function selectClientCard(id) {
  state.selectedClientId = id;
  renderDeals();
  if (state.live) loadClientExtras(id);
}

function renderClientDetailCard(selClient, caps) {
  if (!selClient) return `<div class="detail-card"><div style="text-align:center;color:var(--mut);padding:24px">Выберите клиента слева</div></div>`;
  const extras = state.clientExtrasCache[selClient.id] || { contacts: [], history: [], summary: null, start: "", end: "" };
  const loadingExtras = _clientExtrasLoading.has(selClient.id);
  const clientOrders = state.orders.filter(o => o.clientId === selClient.id);
  const clientDeals = state.deals.filter(d => d.clientId === selClient.id);
  const clientTasks = state.tasks.filter(t => t.clientId === selClient.id);
  const stageLabel = code => (STAGES.find(s => s.code === code) || { label: code }).label;
  const req = selClient.company_details || {};

  const tabBar = `
    <div class="cl-tabs">
      ${[
        ["main", "Основное"],
        ["contacts", `Контакты (${extras.contacts.length})`],
        ["deals", `Сделки (${clientDeals.length})`],
        ["orders", `Заказы (${clientOrders.length})`],
        ["history", `История (${extras.history.length})`],
        ["tasks", `Задачи (${clientTasks.length})`],
        ["requisites", "Реквизиты"],
      ].map(([id, lbl]) => `<button type="button" class="cl-tab" aria-selected="${state.clientTab === id}" onclick="state.clientTab='${id}';renderDeals()">${lbl}</button>`).join("")}
    </div>
  `;

  let bodyHtml = "";
  if (state.clientTab === "main") {
    bodyHtml = `
      <div>
        <div class="detail-kv"><span>Статус</span><span class="pill blue">${esc(CLIENT_STATUSES[selClient.status] || selClient.status)}</span></div>
        <div class="detail-kv"><span>Контактное лицо</span><b>${esc(selClient.contact_person || "—")}</b></div>
        <div class="detail-kv">
          <span>Телефон</span>
          <span style="display:flex;gap:6px;align-items:center">
            <b class="mono">${esc(selClient.phone || "—")}</b>
            ${selClient.phone ? `<a class="copy-btn" href="tel:${esc(selClient.phone.replace(/[^\d+]/g, ''))}">Позвонить</a><button type="button" class="copy-btn" onclick="copyText('${esc(selClient.phone)}')">Копир.</button>` : ""}
          </span>
        </div>
        <div class="detail-kv"><span>Email</span><b>${esc(selClient.email || "—")}</b></div>
        <div class="detail-kv"><span>Регион / город</span><b>${esc([selClient.region, selClient.city].filter(Boolean).join(", ") || "—")}</b></div>
        <div class="detail-kv"><span>Адрес</span><b>${esc(selClient.address || "—")}</b></div>
        <div class="detail-kv"><span>Ответственный</span><b>${esc(selClient.manager)}</b></div>
        <div class="detail-kv"><span>Первый контакт</span><b class="mono">${esc(selClient.first_contact || "—")}</b></div>
        <div class="detail-kv">
          <span>Следующий контакт</span>
          <b class="mono ${selClient.nextOverdue ? 'c-neg' : ''}">${selClient.next_contact_at ? esc(String(selClient.next_contact_at).slice(0, 16).replace("T", " ")) : "—"}${selClient.nextOverdue ? " (просрочен)" : ""}</b>
        </div>
      </div>
      ${selClient.comment ? `<div class="opnote">${esc(selClient.comment)}</div>` : ""}
    `;
  } else if (state.clientTab === "contacts") {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:12px;font-weight:700;color:var(--mut)">КОНТАКТНЫЕ ЛИЦА</span>
        ${caps.canCreateClient ? `<button class="btn pri xs" onclick="openClientContactModal('${esc(selClient.id)}')">+ Контакт</button>` : ""}
      </div>
      ${loadingExtras ? `<div class="skel"></div>` : extras.contacts.length ? extras.contacts.map(ct => `
        <div class="line-box" style="margin:0;flex-wrap:wrap;gap:6px">
          <div class="grow" style="min-width:0">
            <b>${esc(ct.name)}</b>
            <div style="font-size:12px;color:var(--mut)">${esc([ct.phone, ct.email].filter(Boolean).join(" · ") || "Без телефона/email")}</div>
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            ${ct.phone ? `<a class="btn ghost xs" href="tel:${esc(ct.phone.replace(/[^\d+]/g, ''))}">Звонок</a><button class="btn ghost xs" onclick="copyText('${esc(ct.phone)}')">Коп.</button>` : ""}
            ${caps.canCreateClient ? `<button class="btn ghost xs" onclick="openClientContactModal('${esc(selClient.id)}','${esc(ct.id)}')">Изм.</button><button class="btn danger xs" onclick="deleteClientContact('${esc(selClient.id)}','${esc(ct.id)}')">✕</button>` : ""}
          </div>
        </div>
      `).join("") : `<div class="opnote">Дополнительных контактных лиц пока нет</div>`}
    `;
  } else if (state.clientTab === "deals") {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:12px;font-weight:700;color:var(--mut)">СДЕЛКИ (${clientDeals.length} · ${fmtRub(selClient.dealsSum)})</span>
        ${caps.canCreateDeal ? `<button class="btn pri xs" onclick="openNewDealModal('${esc(selClient.id)}')">+ Сделка</button>` : ""}
      </div>
      ${clientDeals.map(d => `
        <button type="button" class="row-i" style="padding:8px 0" onclick="state.dealsMode='list';state.selectedDealId='${esc(d.id)}';renderDeals()">
          <div><b>${esc(stageLabel(d.stage))}</b><small>${esc(d.sku || "—")}</small></div>
          <div class="row-r"><b>${fmtRub(d.amount)}</b></div>
        </button>
      `).join("") || `<div class="opnote">Сделок по клиенту нет</div>`}
    `;
  } else if (state.clientTab === "orders") {
    const sum = extras.summary;
    bodyHtml = `
      <div class="detail-box" style="gap:8px">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <input type="date" id="clSumStart" class="pill" style="height:30px;padding:0 8px;border:1px solid var(--line2)" value="${esc(extras.start || "")}">
          <span>—</span>
          <input type="date" id="clSumEnd" class="pill" style="height:30px;padding:0 8px;border:1px solid var(--line2)" value="${esc(extras.end || "")}">
          <button class="btn ghost xs" onclick="loadClientExtras('${esc(selClient.id)}',{start:document.getElementById('clSumStart').value,end:document.getElementById('clSumEnd').value,force:true})">Сверить</button>
        </div>
        <div class="facts">
          <div><span>Доставлено заказов</span><b>${sum ? sum.orders : "—"}</b></div>
          <div><span>Выручка (получено)</span><b>${sum ? (sum.revenue != null ? fmtRub(sum.revenue) : "Без цены") : "—"}</b></div>
          <div><span>Строк без цены</span><b>${sum ? sum.unpriced : "—"}</b></div>
        </div>
      </div>
      ${clientOrders.map(o => `
        <button type="button" class="row-i" style="padding:8px 0" onclick="openOrder('${esc(o.id)}')">
          <div><b>${esc(o.cb || `#${o.number}`)}</b><small>${esc(o.stageLabel)} · ${o.packs} уп.</small></div>
          <div class="row-r"><b>${o.hasUnpriced ? 'Цена не указана' : fmtRub(o.amount)}</b><small>Опл. ${fmtRub(o.paid)}</small></div>
        </button>
      `).join("") || `<div class="opnote">Заказов по клиенту пока нет</div>`}
    `;
  } else if (state.clientTab === "history") {
    bodyHtml = `
      ${caps.canCreateClient ? `
      <div style="display:flex;gap:6px">
        <input id="clCommInp" placeholder="Добавить комментарий в историю клиента…" style="flex:1;height:36px;padding:0 10px;border-radius:10px;border:1px solid var(--line2);background:var(--surf2);color:var(--ink)">
        <button class="btn pri sm" onclick="submitClientComment('${esc(selClient.id)}')">Добавить</button>
      </div>` : ""}
      ${loadingExtras ? `<div class="skel"></div>` : extras.history.length ? extras.history.map(h => `
        <div class="opnote" style="flex-direction:column;gap:2px;padding:8px 10px">
          <div style="display:flex;justify-content:space-between;width:100%;font-size:12px">
            <b>${esc(ACTIVITY_LABELS[h.event_type] || h.event_type)}</b>
            <span style="color:var(--mut)">${String(h.occurred_at || "").slice(0, 16).replace("T", " ")}</span>
          </div>
          ${h.details?.comment ? `<span>${esc(h.details.comment)}</span>` : ""}
        </div>
      `).join("") : `<div class="opnote">История взаимодействий пуста</div>`}
    `;
  } else if (state.clientTab === "tasks") {
    bodyHtml = clientTasks.map(t => `
      <button type="button" class="row-i" style="padding:8px 0" onclick="state.selectedTaskId='${esc(t.id)}';switchTab('tasks')">
        <div><b>${esc(t.title)}</b><small>${esc(t.owner)} · ${esc(t.due)}</small></div>
        <span class="pill ${(TASK_STATES_RU[t.state] || TASK_STATES_RU.working).tone}">${(TASK_STATES_RU[t.state] || TASK_STATES_RU.working).label}</span>
      </button>
    `).join("") || `<div class="opnote">Связанных задач по клиенту нет</div>`;
  } else if (state.clientTab === "requisites") {
    const entries = Object.entries(req).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");
    bodyHtml = `
      <div>
        <div class="detail-kv"><span>ИНН</span><b class="mono">${esc(selClient.inn || "—")}</b></div>
        ${entries.map(([k, v]) => `<div class="detail-kv"><span>${esc(k)}</span><b>${esc(typeof v === "object" ? JSON.stringify(v) : String(v))}</b></div>`).join("")}
        ${!entries.length ? `<div class="opnote" style="margin-top:8px">Дополнительные реквизиты не заполнены — нажмите «Изменить».</div>` : ""}
      </div>
    `;
  }

  return `
    <div class="detail-card">
      <div class="detail-head">
        <span class="ava" style="width:40px;height:40px">${esc((selClient.name || "К").slice(0, 1).toUpperCase())}</span>
        <div class="grow"><h2>${esc(selClient.name)}</h2><small>${esc(selClient.kind)} · ${esc(selClient.city || "Город не указан")}</small></div>
        ${caps.canCreateClient ? `<button class="btn ghost xs" onclick="openEditClientModal('${esc(selClient.id)}')">Изменить</button>` : ""}
      </div>
      ${tabBar}
      <div style="display:grid;gap:8px">${bodyHtml}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;border-top:1px solid var(--line)">
        ${caps.canCreateDeal ? `<button class="btn pri xs" onclick="openNewDealModal('${esc(selClient.id)}')">+ Сделка</button>` : ""}
        ${caps.canCreateOrder ? `<button class="btn ghost xs" onclick="openNewOrderModal(null, '${esc(selClient.id)}')">+ Заказ</button>` : ""}
        ${caps.isLead ? `<button class="btn ghost xs" onclick="AlmalyOps.openMergeModal('${esc(selClient.id)}')">Объединить дубль</button>` : ""}
        ${caps.canCreateClient ? `<button class="btn danger xs" onclick="archiveClient('${esc(selClient.id)}')">В архив</button>` : ""}
      </div>
    </div>
  `;
}

function renderDeals() {
  const pane = document.getElementById("pane-deals");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.canSeeDeals) { pane.innerHTML = ""; return; }

  let deals = state.deals.slice();
  let clients = state.clients.slice();
  if (state.clientKindFilter !== "all") clients = clients.filter(c => c.kind === state.clientKindFilter);
  if (state.dealsQuery.trim()) {
    const q = state.dealsQuery.toLowerCase();
    deals = deals.filter(d => (`${d.client} ${d.sku} ${d.manager} ${d.city} ${d.source || ""}`).toLowerCase().includes(q));
    clients = clients.filter(c => (`${c.name} ${c.contact_person} ${c.phone} ${c.email} ${c.inn} ${c.city} ${c.kind}`).toLowerCase().includes(q));
  }

  const selDeal = deals.find(d => d.id === state.selectedDealId) || deals[0] || null;
  if (selDeal && !state.selectedDealId) state.selectedDealId = selDeal.id;
  const selClient = clients.find(c => c.id === state.selectedClientId) || clients[0] || null;
  if (selClient && selClient.id !== state.selectedClientId) {
    state.selectedClientId = selClient.id;
  }
  if (state.dealsMode === "clients" && selClient && state.live && !state.clientExtrasCache[selClient.id] && !_clientExtrasLoading.has(selClient.id)) {
    loadClientExtras(selClient.id);
  }

  const stageLabel = code => (STAGES.find(s => s.code === code) || { label: code }).label;
  const stageIdx = selDeal ? Math.max(0, STAGES.findIndex(s => s.code === selDeal.stage)) : 0;

  pane.innerHTML = `
    <div class="bar">
      <div class="search">
        <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="dealSearch" type="search" placeholder="Клиент, товар, ИНН, город или телефон" value="${esc(state.dealsQuery)}">
      </div>
      <div class="seg">
        <button aria-selected="${state.dealsMode === 'list'}" onclick="state.dealsMode='list';renderDeals()">Сделки (${deals.length})</button>
        <button aria-selected="${state.dealsMode === 'kanban'}" onclick="state.dealsMode='kanban';renderDeals()">Воронка</button>
        <button aria-selected="${state.dealsMode === 'clients'}" onclick="state.dealsMode='clients';renderDeals()">Клиенты (${clients.length})</button>
      </div>
    </div>

    ${state.dealsMode === "list" ? `
      <div class="crm-split">
        <div class="crm-left">
          ${deals.map(d => {
            const isSel = selDeal && selDeal.id === d.id;
            const tone = d.stage === "lost" ? "red" : (d.stage === "confirmed" || d.stage === "handoff" || d.stage === "won") ? "green" : "blue";
            return `
            <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(d.id)}" onclick="state.selectedDealId='${esc(d.id)}';renderDeals()">
              <div class="ocard-top">
                <span class="pill ${tone}">${esc(stageLabel(d.stage))}</span>
                <b class="num">${fmtRub(d.amount)}</b>
              </div>
              <div class="ocard-main">
                <b>${esc(d.client)}</b>
                <span>${esc(d.sku || "Потребность не указана")}</span>
              </div>
              <div class="ocard-foot">
                <span>Менеджер: ${esc(d.manager)} · ${esc(d.city)}</span>
                ${d.nextStep ? `<span>${esc(d.nextStep)}</span>` : ""}
              </div>
            </article>`;
          }).join("") || `<div class="empty-state"><b>Сделок нет</b></div>`}
        </div>

        <div class="crm-right always">
          ${selDeal ? `
          <div class="detail-card">
            <div class="detail-head">
              <span class="opicon"><svg class="ic" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg></span>
              <div class="grow"><h2>${esc(selDeal.client)}</h2><small>${esc(selDeal.manager)} · ${esc(selDeal.city)}</small></div>
              ${caps.canCreateDeal ? `<button class="btn ghost xs" onclick="openEditDealModal('${esc(selDeal.id)}')">Изменить</button>` : ""}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between">
              <span class="pill ${selDeal.stage === 'lost' ? 'red' : 'blue'}">${esc(stageLabel(selDeal.stage))}</span>
              <b class="num" style="font-size:21px">${fmtRub(selDeal.amount)}</b>
            </div>
            <div class="stage-bar">${STAGES.slice(0, 6).map((_, idx) => `<i class="${idx <= Math.min(stageIdx, 5) ? 'on' : ''}"></i>`).join("")}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${selDeal.stage === "confirmed"
                ? `<button class="btn pri" style="flex:1" onclick="openHandoffModal('${esc(selDeal.id)}')">Передать координатору →</button>`
                : !["handoff", "won", "lost"].includes(selDeal.stage)
                  ? `<button class="btn pri" style="flex:1" onclick="advanceDeal('${esc(selDeal.id)}')">Следующий этап →</button>`
                  : `<span class="pill green">${esc(stageLabel(selDeal.stage))}</span>`}
              ${caps.canCreateOrder ? `<button class="btn ghost" onclick="openNewOrderModalFromDeal('${esc(selDeal.id)}')">Создать заказ</button>` : ""}
            </div>
            <div class="detail-box">
              <div class="detail-kv" style="padding:4px 0"><span>Товар / объём</span><b>${esc(selDeal.sku || "—")}</b></div>
              <div class="detail-kv" style="padding:4px 0"><span>Источник</span><b>${esc(selDeal.source || "—")}</b></div>
              <div class="detail-kv" style="padding:4px 0"><span>Следующий шаг</span><b>${esc(selDeal.nextStep || "—")}</b></div>
              <div class="detail-kv" style="padding:4px 0"><span>Следующий контакт</span><b class="mono">${esc(selDeal.nextContactAt ? String(selDeal.nextContactAt).slice(0, 16).replace("T", " ") : "—")}</b></div>
              ${selDeal.refusalReason ? `<div class="detail-kv" style="padding:4px 0"><span>Причина отказа</span><b class="c-neg">${esc(selDeal.refusalReason)}</b></div>` : ""}
            </div>
            ${caps.canCreateDeal ? `<button class="btn danger xs" style="width:fit-content" onclick="archiveDeal('${esc(selDeal.id)}')">Архивировать сделку</button>` : ""}
          </div>` : ''}
        </div>
      </div>
    ` : state.dealsMode === "kanban" ? `
      <div class="kanban">
        ${STAGES.map(st => {
          const items = deals.filter(d => d.stage === st.code);
          return `<div class="kcol">
            <div class="kcol-h"><span>${st.label}</span><small>${items.length}</small></div>
            ${items.map(d => `
              <div class="dcard" data-entity-id="${esc(d.id)}">
                <b>${esc(d.client)}</b>
                <small>${esc(d.sku || "—")}</small>
                <div class="dcard-f">
                  <b class="num">${fmtRub(d.amount)}</b>
                  ${d.stage === "confirmed"
                    ? `<button class="btn pri xs" onclick="openHandoffModal('${esc(d.id)}')">Координатору</button>`
                    : !["handoff", "won", "lost"].includes(d.stage)
                      ? `<button class="btn ghost xs" onclick="advanceDeal('${esc(d.id)}')">Дальше</button>`
                      : `<span class="st ${d.stage === 'lost' ? 'red' : 'green'}">${esc(st.label)}</span>`}
                </div>
              </div>
            `).join("")}
          </div>`;
        }).join("")}
      </div>
    ` : `
      <div class="chips" style="margin-bottom:10px">
        <button class="chip" aria-pressed="${state.clientKindFilter === 'all'}" onclick="state.clientKindFilter='all';renderDeals()">Все типы</button>
        ${CLIENT_KINDS.map(k => `<button class="chip" aria-pressed="${state.clientKindFilter === k}" onclick="state.clientKindFilter='${k}';renderDeals()">${k}</button>`).join("")}
      </div>
      <div class="crm-split">
        <div class="crm-left">
          ${clients.map(c => `
            <article class="ocard ${selClient && selClient.id === c.id ? 'sel' : ''}" data-entity-id="${esc(c.id)}" onclick="selectClientCard('${esc(c.id)}')">
              <div class="ocard-top">
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <span class="pill blue">${esc(c.kind)}</span>
                  ${c.nextOverdue ? `<span class="pill red">Просрочен контакт</span>` : ""}
                </div>
                <span class="mono" style="font-size:12.5px;color:var(--mut)">${c.inn ? `ИНН ${esc(c.inn)}` : 'Без ИНН'}</span>
              </div>
              <div class="ocard-main">
                <b>${esc(c.name)}</b>
                <span>${esc([c.contact_person, c.phone, c.city].filter(Boolean).join(" · ") || "Контакты не заполнены")}</span>
              </div>
              <div class="ocard-foot">
                <span>Менеджер: ${esc(c.manager)}</span>
                <span>Сделок: ${c.deals || 0}</span>
              </div>
            </article>
          `).join("") || `<div class="empty-state"><b>Клиентов нет</b></div>`}
        </div>

        <div class="crm-right always">
          ${renderClientDetailCard(selClient, caps)}
        </div>
      </div>
    `}
  `;
  const di = document.getElementById("dealSearch");
  if (di) di.oninput = e => {
    state.dealsQuery = e.target.value; renderDeals();
    const el = document.getElementById("dealSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };
}

/* ==================== 5. КАРТА (РЕАЛЬНЫЕ ТОЧКИ, УЧЁТ СБРОСА GPS ПРИ СМЕНЕ АДРЕСА) ==================== */
let OMAP = null, OMAP_THEME = null, OPINS = [];

async function ensureOpenFreeMap(){}
function getMapPoints() {
  const caps = getCaps();
  const td = todayIso(), tm = tomorrowIso();
  const staffById = Object.fromEntries(state.staff.map(s => [s.id, s.display_name]));

  let items = [];
  if (caps.isPureCourier) {
    items = state.rawShipments.map(s => ({
      id: s.id, orderId: s.order_id,
      cb: s.number_1c || `Рейс ${String(s.id).slice(0, 6)}`,
      client: s.recipient || "Получатель",
      address: s.address || "Адрес не указан",
      courierId: s.courier_id || "",
      courier: s.courier_id ? (staffById[s.courier_id] || state.me?.display_name || "Курьер") : "Не назначен",
      channel: "dealers", scheduledOn: s.scheduled_on || "", status: s.state || "planned",
      warehouses: [], tone: s.state === "delivered" ? "green" : s.state === "in_transit" ? "amber" : "blue",
      lat: s.lat != null ? Number(s.lat) : null, lng: s.lng != null ? Number(s.lng) : null,
    }));
  } else {
    items = state.orders.map(o => ({
      id: o.id, orderId: o.id, cb: o.cb || `#${o.number}`,
      client: o.client, address: o.address, courierId: o.courierId || "", courier: o.courier,
      channel: normalizeChannel(o.channel), scheduledOn: o.scheduledOn || "",
      status: o.shipments[0]?.state || o.state || "planned", warehouses: o.warehouses || [], tone: o.tone,
      lat: o.lat, lng: o.lng,
    }));
  }

  return items.filter(o => {
    if (state.mapCourier !== "all" && o.courierId !== state.mapCourier && o.courier !== state.mapCourier) return false;
    if (state.mapChannel !== "all" && o.channel !== state.mapChannel) return false;
    if (state.mapDate === "today" && o.scheduledOn !== td) return false;
    if (state.mapDate === "tomorrow" && o.scheduledOn !== tm) return false;
    if (state.mapDate === "nodate" && o.scheduledOn) return false;
    if (state.mapStatus !== "all" && o.status !== state.mapStatus) return false;
    if (state.mapWh !== "all" && !o.warehouses.includes(state.mapWh)) return false;
    if (state.mapQuery.trim()) {
      const q = state.mapQuery.toLowerCase();
      if (!(`${o.cb} ${o.client} ${o.address} ${o.courier}`).toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

function paintMapMarkers() {
  if (!OMAP) return;
  OPINS.forEach(p => p.remove());
  OPINS = [];
  const list = getMapPoints().filter(o => o.lat != null && o.lng != null);
  list.forEach((o, i) => {
    const col = o.tone === "amber" ? "#C96E05" : o.tone === "green" ? "#10B981" : o.channel === "avito" ? "#10B981" : "#2F5BEA";
    const isSel = o.id === state.mapFocusId;
    const w = document.createElement("div");
    w.className = "mp-w" + (isSel ? " focus" : "");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mp" + (isSel ? " mp-focus" : "");
    b.style.background = col;
    b.style.setProperty("--cc", col);
    b.textContent = String(i + 1);
    b.onclick = ev => { ev.stopPropagation(); flyToOrder(o.id, true); };
    w.appendChild(b);
    OPINS.push(new window.maplibregl.Marker({ element: w, anchor: "center" }).setLngLat([o.lng, o.lat]).addTo(OMAP));
  });
}

function flyToOrder(id, openDrawer = false) {
  state.mapFocusId = id;
  const pt = getMapPoints().find(x => x.id === id || x.orderId === id);
  if (pt && pt.lat != null && pt.lng != null && OMAP) {
    OMAP.flyTo({ center: [pt.lng, pt.lat], zoom: 12.2, duration: 750, essential: true });
    paintMapMarkers();
  } else if (pt && (pt.lat == null || pt.lng == null)) {
    showToast("У этого заказа нет актуальных GPS-координат");
  }
  if (openDrawer) {
    if (getCaps().isPureCourier) { window.AlmalyViews?.selectShipment(id); switchTab("courier"); }
    else openOrder(pt?.orderId || id);
  }
}

function fitAllMapPins() {
  if (!OMAP) return;
  const list = getMapPoints().filter(o => o.lat != null && o.lng != null);
  if (!list.length) { showToast("На карте нет точек с координатами"); return; }
  const b = new window.maplibregl.LngLatBounds();
  list.forEach(o => b.extend([o.lng, o.lat]));
  OMAP.fitBounds(b, { padding: 72, maxZoom: 12, duration: 650 });
}

function renderMap() {
  const pane = document.getElementById("pane-map");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.canSeeMap) { pane.innerHTML = ""; return; }

  const list = getMapPoints();
  const withGeo = list.filter(o => o.lat != null && o.lng != null);
  const noGeoCnt = list.length - withGeo.length;
  const couriers = state.staff.filter(s => (s.roles || []).includes("courier"));

  pane.innerHTML = `
    <div class="omap-wrap">
      <div id="omap" role="region" aria-label="Карта доставок"></div>
      <div class="omap-load" id="omapLoad">Загрузка карты…</div>

      <div class="om-bar">
        <div class="om-search om-glass">
          <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input id="mapFind" type="search" placeholder="ЦБ, адрес или клиент" value="${esc(state.mapQuery)}">
        </div>
        ${!caps.isPureCourier ? `
        <div class="om-cchips">
          <button class="om-chip om-glass" aria-pressed="${state.mapCourier === 'all'}" onclick="state.mapCourier='all';renderMap()">Все (${list.length})</button>
          ${couriers.map(c => `<button class="om-chip om-glass" style="--cc:#2F5BEA" aria-pressed="${state.mapCourier === c.id}" onclick="state.mapCourier='${esc(c.id)}';renderMap()"><i></i>${esc(c.display_name)}</button>`).join("")}
        </div>
        <div class="om-cchips">
          <button class="om-chip om-glass" aria-pressed="${state.mapDate === 'all'}" onclick="state.mapDate='all';renderMap()">Все даты</button>
          <button class="om-chip om-glass" aria-pressed="${state.mapDate === 'today'}" onclick="state.mapDate='today';renderMap()">Сегодня</button>
          <button class="om-chip om-glass" aria-pressed="${state.mapDate === 'tomorrow'}" onclick="state.mapDate='tomorrow';renderMap()">Завтра</button>
          <button class="om-chip om-glass" aria-pressed="${state.mapChannel === 'ozon'}" onclick="state.mapChannel=state.mapChannel==='ozon'?'all':'ozon';renderMap()">Ozon</button>
          <button class="om-chip om-glass" aria-pressed="${state.mapChannel === 'dealers'}" onclick="state.mapChannel=state.mapChannel==='dealers'?'all':'dealers';renderMap()">Дилеры</button>
          <button class="om-chip om-glass" aria-pressed="${state.mapChannel === 'avito'}" onclick="state.mapChannel=state.mapChannel==='avito'?'all':'avito';renderMap()">Авито</button>
        </div>` : `
        <div class="om-cchips"><button class="om-chip om-glass" onclick="switchTab('courier')">← К списку доставок</button></div>`}
      </div>

      <div class="om-fabs">
        <button type="button" class="om-fab om-glass bell-btn" data-notif-bell aria-haspopup="dialog" aria-expanded="false" aria-label="Уведомления" onclick="AlmalyNotifications.togglePanel()">
          <svg class="ic s" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span class="bell-badge" data-notif-badge hidden></span>
        </button>
        <button class="om-fab om-glass" title="Показать все точки" onclick="fitAllMapPins()">
          <svg class="ic s" viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        </button>
      </div>

      <div class="om-tray om-glass ${state.mapTrayOpen ? 'open' : ''}">
        <button class="om-tray-h" onclick="state.mapTrayOpen=!state.mapTrayOpen;renderMap()">
          <div><b>${withGeo.length} точек на карте</b><small>${noGeoCnt ? `${noGeoCnt} без GPS-координат` : 'Нажмите, чтобы открыть список'}</small></div>
          <svg class="ic s" viewBox="0 0 24 24" style="transform:rotate(${state.mapTrayOpen ? 180 : 0}deg);transition:transform .2s"><polyline points="18 15 12 9 6 15"/></svg>
        </button>
        ${state.mapTrayOpen ? `<div class="om-tray-list">
          ${list.map((o, i) => `
            <button class="om-stop" onclick="flyToOrder('${esc(o.id)}',true)">
              <span class="om-stop-n" style="background:${o.lat != null ? '#2F5BEA' : '#64748B'}">${i + 1}</span>
              <div class="grow"><b class="trunc">${esc(o.cb)} · ${esc(o.client)}</b><small class="trunc">${esc(o.address)} · ${esc(o.courier)}${o.lat == null ? ' · без GPS' : ''}</small></div>
            </button>
          `).join("") || `<div style="padding:12px;font-size:13px;color:var(--mut)">Нет доставок по фильтру</div>`}
        </div>` : ''}
      </div>
    </div>
  `;

  const mf = document.getElementById("mapFind");
  if (mf) mf.oninput = e => { state.mapQuery = e.target.value; paintMapMarkers(); };
  if (state.tab === "map") requestAnimationFrame(() => ensureOpenFreeMap());
}

/* ==================== 6. ПОРУЧЕНИЯ (009: PATCH РЕДАКТИРОВАНИЕ + SUBTASKS parent_id) ==================== */
const _taskDetailLoading = new Set();
async function loadTaskDetail(taskId, { force = false } = {}) {
  if (!state.live || !taskId) return;
  if (!force && state.taskDetailsCache[taskId]) return;
  if (_taskDetailLoading.has(taskId)) return;
  const epoch = Api.getSessionEpoch();
  _taskDetailLoading.add(taskId);
  try {
    const [task, history, files, subtasks] = await Promise.all([
      Api.getTask(taskId),
      Api.listHistory("tasks", taskId).catch(() => []),
      Api.listFiles("tasks", taskId).catch(() => []),
      readPages(page => Api.listTasks({ ...page, parent_id: taskId })).catch(() => []),
    ]);
    if (epoch !== Api.getSessionEpoch()) return;
    state.taskDetailsCache[taskId] = {
      task,
      history: Array.isArray(history) ? history : [],
      files: Array.isArray(files) ? files : [],
      subtasks: Array.isArray(subtasks) ? subtasks : [],
    };
    rebuildViewModels();
    renderTasks();
  } catch (e) {
    if (e.name !== "AbortError") showToast(Api.friendlyError(e));
  } finally {
    _taskDetailLoading.delete(taskId);
  }
}

function selectTaskCard(id) {
  state.selectedTaskId = id;
  renderTasks();
  if (state.live) loadTaskDetail(id);
}

function renderTasks() {
  const pane = document.getElementById("pane-tasks");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  const meId = state.me?.id || null;
  const td = todayIso();

  let list = state.tasks.slice();
  if (state.taskFilter === "mine" && meId) list = list.filter(t => t.ownerId === meId || t.assignees.includes(meId));
  if (state.taskFilter === "authored" && meId) list = list.filter(t => t.authorId === meId);
  if (state.taskFilter === "today") list = list.filter(t => (t.due || "").startsWith(td));
  if (state.taskFilter === "late") list = list.filter(t => t.overdue && !t.done && !t.cancelled);
  if (state.taskFilter === "review") list = list.filter(t => t.state === "review");
  if (state.taskFilter === "done") list = list.filter(t => t.done);
  if (state.taskFilter === "cancelled") list = list.filter(t => t.cancelled);
  if (state.taskOwnerFilter !== "all") list = list.filter(t => t.ownerId === state.taskOwnerFilter || t.assignees.includes(state.taskOwnerFilter));
  if (state.taskDeptFilter !== "all") list = list.filter(t => (t.department || "") === state.taskDeptFilter);
  if (state.taskPriorityFilter !== "all") list = list.filter(t => String(t.priority) === state.taskPriorityFilter);
  if (state.taskQuery.trim()) {
    const q = state.taskQuery.toLowerCase();
    list = list.filter(t => (`${t.title} ${t.owner} ${t.author} ${t.department || ""} ${t.due}`).toLowerCase().includes(q));
  }

  const cnt = {
    all: state.tasks.length,
    mine: meId ? state.tasks.filter(t => t.ownerId === meId || t.assignees.includes(meId)).length : 0,
    authored: meId ? state.tasks.filter(t => t.authorId === meId).length : 0,
    today: state.tasks.filter(t => (t.due || "").startsWith(td)).length,
    late: state.tasks.filter(t => t.overdue && !t.done && !t.cancelled).length,
    review: state.tasks.filter(t => t.state === "review").length,
    done: state.tasks.filter(t => t.done).length,
    cancelled: state.tasks.filter(t => t.cancelled).length,
  };

  const selTask = list.find(t => t.id === state.selectedTaskId) || list[0] || null;
  if (selTask && selTask.id !== state.selectedTaskId) state.selectedTaskId = selTask.id;
  if (selTask && state.live && !state.taskDetailsCache[selTask.id] && !_taskDetailLoading.has(selTask.id)) {
    loadTaskDetail(selTask.id);
  }

  const depts = [...new Set(state.tasks.map(t => t.department).filter(Boolean))];
  const selMeta = selTask ? state.taskDetailsCache[selTask.id] : null;
  const linkedOrder = selTask && selTask.orderId ? state.orders.find(o => o.id === selTask.orderId) : null;

  const renderTaskCard = t => {
    const st = TASK_STATES_RU[t.state] || TASK_STATES_RU.working;
    const isSel = selTask && selTask.id === t.id;
    return `
    <article class="ocard ${isSel ? 'sel' : ''}" data-entity-id="${esc(t.id)}" style="opacity:${t.done || t.cancelled ? .65 : 1}" onclick="selectTaskCard('${esc(t.id)}')">
      <div class="ocard-top">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="pill ${t.overdue && !t.done && !t.cancelled ? 'red' : st.tone}">${t.overdue && !t.done && !t.cancelled ? 'Просрочено' : st.label}</span>
          ${t.late && t.done ? `<span class="pill amber">С опозданием</span>` : ''}
          ${t.priority === 1 ? `<span class="pill red">Приоритет 1</span>` : ''}
          ${t.department ? `<span class="pill">${esc(t.department)}</span>` : ''}
        </div>
        <span style="font-size:12.5px;color:${t.overdue && !t.done && !t.cancelled ? 'var(--red)' : 'var(--mut)'}">${esc(t.due)}</span>
      </div>
      <div class="ocard-main">
        <b>${esc(t.title)}</b>
        <span>Отв.: ${esc(t.owner)}${(t.assigneeNames || []).length ? ` · Соисп.: ${esc(t.assigneeNames.join(", "))}` : ''}</span>
      </div>
    </article>`;
  };

  pane.innerHTML = `
    <div class="bar">
      <div class="search">
        <svg class="ic s" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="taskSearch" type="search" placeholder="Поручение, постановщик, ответственный или отдел" value="${esc(state.taskQuery)}">
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${state.staff.length ? `
        <select class="pill" style="height:34px;padding:0 10px;border:1px solid var(--line2)" onchange="state.taskOwnerFilter=this.value;renderTasks()">
          <option value="all">Все сотрудники</option>
          ${state.staff.map(s => `<option value="${esc(s.id)}" ${state.taskOwnerFilter === s.id ? 'selected' : ''}>${esc(s.display_name)}</option>`).join("")}
        </select>` : ""}
        ${depts.length ? `
        <select class="pill" style="height:34px;padding:0 10px;border:1px solid var(--line2)" onchange="state.taskDeptFilter=this.value;renderTasks()">
          <option value="all">Все отделы</option>
          ${depts.map(d => `<option value="${esc(d)}" ${state.taskDeptFilter === d ? 'selected' : ''}>${esc(d)}</option>`).join("")}
        </select>` : ""}
        <select class="pill" style="height:34px;padding:0 10px;border:1px solid var(--line2)" onchange="state.taskPriorityFilter=this.value;renderTasks()">
          <option value="all" ${state.taskPriorityFilter === 'all' ? 'selected' : ''}>Любой приоритет</option>
          <option value="1" ${state.taskPriorityFilter === '1' ? 'selected' : ''}>1 — Высокий</option>
          <option value="2" ${state.taskPriorityFilter === '2' ? 'selected' : ''}>2 — Средний</option>
          <option value="3" ${state.taskPriorityFilter === '3' ? 'selected' : ''}>3 — Низкий</option>
        </select>
      </div>
    </div>

    <div class="chips" style="margin-bottom:12px">
      ${[
        ["all", `Все (${cnt.all})`],
        ...(meId ? [["mine", `Мои (${cnt.mine})`], ["authored", `Назначенные мной (${cnt.authored})`]] : []),
        ["today", `Сегодня (${cnt.today})`],
        ["late", `Просроченные (${cnt.late})`],
        ["review", `На согласовании (${cnt.review})`],
        ["done", `Завершённые (${cnt.done})`],
        ["cancelled", `Отменённые (${cnt.cancelled})`],
      ].map(([id, lbl]) => `<button class="chip" aria-pressed="${state.taskFilter === id}" onclick="state.taskFilter='${id}';renderTasks()">${lbl}</button>`).join("")}
    </div>

    <div class="crm-split">
      <div class="crm-left">
        ${list.map(renderTaskCard).join("") || `<div class="empty-state"><b>Поручений по фильтру нет</b></div>`}
      </div>

      <div class="crm-right always">
        ${selTask ? `
        <div class="detail-card">
          <div class="detail-head">
            <span class="opicon ${selTask.done ? 'teal' : selTask.overdue ? 'red' : 'blue'}">
              <svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>
            </span>
            <div class="grow"><h2>${esc(selTask.title)}</h2><small>Постановщик: ${esc(selTask.author)} · Отв.: ${esc(selTask.owner)}</small></div>
            ${caps.isLead && !selTask.done && !selTask.cancelled ? `<button class="btn ghost xs" data-edit-task="${esc(selTask.id)}" onclick="openEditTaskModal('${esc(selTask.id)}')">Изменить</button>` : ""}
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <span class="pill ${(TASK_STATES_RU[selTask.state] || TASK_STATES_RU.working).tone}">${(TASK_STATES_RU[selTask.state] || TASK_STATES_RU.working).label}</span>
              <span class="pill">Приоритет: ${PRIORITY_RU[selTask.priority] || selTask.priority}</span>
              ${selTask.overdue && !selTask.done && !selTask.cancelled ? `<span class="pill red">Просрочено</span>` : ''}
              ${selTask.late && selTask.done ? `<span class="pill amber">Завершено с опозданием</span>` : ''}
              ${selTask.department ? `<span class="pill">${esc(selTask.department)}</span>` : ''}
              ${selTask.recurrenceRule ? `<span class="pill blue">${selTask.recurrenceRule === 'daily' ? 'Ежедневно' : 'Еженедельно'}</span>` : ''}
            </div>
            <span style="font-size:13px;color:${selTask.overdue && !selTask.done && !selTask.cancelled ? 'var(--red)' : 'var(--mut)'}">${esc(selTask.due)}</span>
          </div>

          ${(selTask.assigneeNames || []).length ? `<div class="detail-kv"><span>Соисполнители</span><b>${esc(selTask.assigneeNames.join(", "))}</b></div>` : ''}
          ${selTask.expectedResult ? `<div class="opnote"><b>Ожидаемый результат:</b>&nbsp;${esc(selTask.expectedResult)}</div>` : ''}
          ${selTask.delayReason ? `<div class="opnote warn"><b>Задержка:</b>&nbsp;${esc(selTask.delayReason)}</div>` : ''}

          ${!selTask.cancelled ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${selTask.state === "new" ? `<button class="btn pri wide" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','accepted')">Принять в работу</button>` : ""}
            ${selTask.state === "accepted" ? `<button class="btn pri wide" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','working')">Начать выполнение</button>` : ""}
            ${(selTask.state === "working" || selTask.state === "open") && selTask.requiresReview
              ? `<button class="btn pri wide" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','review')">Отправить на согласование</button>` : ""}
            ${(selTask.state === "working" || selTask.state === "open") && !selTask.requiresReview
              ? `<button class="btn ok wide" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','done')">Выполнено</button>` : ""}
            ${selTask.state === "review" && caps.isLead
              ? `<button class="btn ok" style="flex:1" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','done')">Утвердить</button>
                 <button class="btn ghost" style="flex:1" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','working')">На доработку</button>` : ""}
            ${selTask.state === "review" && !caps.isLead ? `<div class="opnote">Ожидает согласования руководителя</div>` : ""}
          </div>` : ""}

          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${!selTask.done && !selTask.cancelled ? `<button class="btn ghost xs" onclick="AlmalyOps.reportTaskDelay('${esc(selTask.id)}')">Задержка</button>` : ''}
            <button class="btn ghost xs" onclick="AlmalyOps.promptComment('tasks','${esc(selTask.id)}', ()=>loadTaskDetail('${esc(selTask.id)}',{force:true}))">+ Комментарий</button>
            <button class="btn ghost xs" onclick="AlmalyOps.pickAndUploadFile('tasks','${esc(selTask.id)}', {onDone:()=>loadTaskDetail('${esc(selTask.id)}',{force:true})})">+ Файл</button>
            ${caps.canCreateTask && !selTask.done && !selTask.cancelled ? `<button class="btn ghost xs" onclick="openNewTaskModal('${esc(selTask.id)}')">+ Подзадача</button>` : ''}
            ${!selTask.done && !selTask.cancelled && caps.isLead ? `<button class="btn danger xs" onclick="AlmalyOps.setTaskState('${esc(selTask.id)}','cancelled')">Отменить</button>` : ''}
          </div>

          ${_taskDetailLoading.has(selTask.id) ? `<div class="skel"></div>` :
            selTask.subs.length ? `
          <div style="display:grid;gap:4px">
            <span style="font-size:12px;font-weight:700;color:var(--mut)">Чек-лист · ${selTask.subs.filter(s => s.done).length} из ${selTask.subs.length}</span>
            ${selTask.subs.map((s, idx) => `
              <label class="sub-row ${s.done ? 'ch' : ''}">
                <input type="checkbox" ${s.done ? 'checked' : ''} ${selTask.cancelled ? 'disabled' : ''} onchange="toggleSub('${esc(selTask.id)}',${idx})">
                <span>${esc(s.text)}</span>
              </label>
            `).join("")}
          </div>` : ''}

          ${selMeta?.subtasks?.length ? `
          <div style="display:grid;gap:6px">
            <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Подзадачи (${selMeta.subtasks.length})</span>
            ${selMeta.subtasks.map(st => `
              <button type="button" class="line-box" style="margin:0;cursor:pointer;text-align:left" onclick="selectTaskCard('${esc(st.id)}')">
                <span class="grow"><b>${esc(st.title)}</b></span>
                <span class="pill ${(TASK_STATES_RU[st.state] || TASK_STATES_RU.working).tone}">${(TASK_STATES_RU[st.state] || TASK_STATES_RU.working).label}</span>
              </button>
            `).join("")}
          </div>` : ''}

          ${selMeta?.files?.length ? `
          <div style="display:grid;gap:6px">
            <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">Вложения (${selMeta.files.length})</span>
            ${selMeta.files.map(f => `
              <div class="line-box" style="margin:0">
                <span class="trunc">${esc(f.mime || "Файл")} · ${String(f.created_at || "").slice(0, 16).replace("T", " ")}</span>
                <button class="btn ghost xs" onclick="AlmalyOps.openFile('${esc(f.id)}', true)">Открыть</button>
              </div>
            `).join("")}
          </div>` : ''}

          ${selMeta?.history?.length ? `
          <div style="display:grid;gap:6px">
            <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--mut)">История изменений</span>
            ${selMeta.history.map(h => `
              <div class="opnote" style="flex-direction:column;gap:2px;padding:8px 10px">
                <div style="display:flex;justify-content:space-between;width:100%;font-size:12px"><b>${esc(TASK_STATES_RU[h.action]?.label || (h.action === 'edited' ? 'Изменено' : h.action))}</b><span style="color:var(--mut)">${String(h.created_at || "").slice(0, 16).replace("T", " ")}</span></div>
                ${h.comment ? `<span>${esc(h.comment)}</span>` : ""}
              </div>
            `).join("")}
          </div>` : ''}

          ${linkedOrder ? `
          <div class="detail-box">
            <span style="font-size:11.5px;font-weight:700;color:var(--mut)">Связано с заказом</span>
            <button type="button" class="row-i" style="padding:6px 0;border:0" onclick="openOrder('${esc(linkedOrder.id)}')">
              <div><b>${esc(linkedOrder.cb || `#${linkedOrder.number}`)} · ${esc(linkedOrder.client)}</b><small>${esc(linkedOrder.address)}</small></div>
              <span class="btn text">Открыть →</span>
            </button>
          </div>` : ''}
        </div>` : ''}
      </div>
    </div>
  `;
  const ti = document.getElementById("taskSearch");
  if (ti) ti.oninput = e => {
    state.taskQuery = e.target.value; renderTasks();
    const el = document.getElementById("taskSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };
}

/* ==================== 7. АДМИНИСТРИРОВАНИЕ СОТРУДНИКОВ ==================== */
function renderStaff() {
  const pane = document.getElementById("pane-staff");
  if (!pane || state.mode === "unauth") return;
  const caps = getCaps();
  if (!caps.canSeeStaff) { pane.innerHTML = ""; return; }

  const cbLabels = { balashikha:"Балашиха", yauza:"Яуза", lyublino:"Люблино", tver:"Тверь", office:"Офис" };
  const whById = Object.fromEntries(state.warehouses.map(w => [w.id, w.name || w.code]));
  const whLabel = id => whById[id] || id;

  pane.innerHTML = `
    <section class="panel"><div class="rows">
      ${state.adminStaff.map(u => `
        <div class="row-i" style="gap:10px">
          <div class="grow" style="min-width:0">
            <b>${esc(u.display_name)}</b> ${!u.active ? `<span class="pill red">Отключён</span>` : ""} ${u.must_change_password ? `<span class="pill amber">Смена пароля</span>` : ""}
            <small>${esc(u.login || "—")} · Роли: ${(u.roles || []).map(r => ROLE_LABELS_RU[r] || r).join(", ") || "нет"} · Склады: ${(u.warehouses || []).map(whLabel).join(", ") || "нет"} · Кассы: ${(u.cashbooks || []).map(c => cbLabels[c] || c).join(", ") || "нет"}</small>
          </div>
          <div style="display:flex;gap:6px;flex:0 0 auto">
            <button class="btn ghost xs" onclick="openStaffModal('${esc(u.id)}')">Изменить</button>
            <button class="btn ${u.active ? 'ghost' : 'ok'} xs" onclick="toggleStaffActive('${esc(u.id)}')">${u.active ? 'Отключить' : 'Включить'}</button>
          </div>
        </div>
      `).join("") || `<div class="empty-state"><b>Список сотрудников пуст</b></div>`}
    </div></section>
  `;
}

function toggleStaffActive(){demo.locked()}
function openOrder(id) {
  state.selectedOrderId = id;
  if (state.live) loadOrderDetail(id);
  renderOrderSheet();
  const sh = document.getElementById("orderSheet");
  sh.classList.add("show"); sh.setAttribute("aria-hidden", "false");
}
window.openOrder = openOrder;
function closeSheet() {
  const sh = document.getElementById("orderSheet");
  if (sh) { sh.classList.remove("show"); sh.setAttribute("aria-hidden", "true"); }
}
function renderOrderSheet() {
  const o = state.orders.find(x => x.id === state.selectedOrderId);
  if (!o) return;
  document.getElementById("sheetBody").innerHTML = buildOrderDetailHtml(o, true);
}
window.renderOrderSheet = renderOrderSheet;

let accountModalOpen = false;
function openAccountModal(){demo.exit()}
function renderAccountModal(){}
function toggleTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  }
function handleUnauthorized(){demo.exit()}
function doLogout(){demo.exit()}
async function toggleBranchTransfers(code) {
  const b = Cashbook.branches.find(x => x.code === code);
  if (!b) return;
  const nextVal = !b.transfersElectronic;
  if (state.live) {
    try { await Api.patchCashbookMonth(code, Cashbook.year, Cashbook.month, nextVal); await syncCashbooksLive(); }
    catch (e) { showToast(Api.friendlyError(e)); return; }
  } else b.transfersElectronic = nextVal;
  renderAll();
}

function defaultCashDateForPeriod() {
  const now = new Date();
  const y = Cashbook.year, m = Cashbook.month;
  const maxDay = new Date(y, m, 0).getDate();
  const d = (now.getFullYear() === y && (now.getMonth() + 1) === m) ? now.getDate() : Math.min(now.getDate(), maxDay);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function fillCashFromOrder(orderId) {
  const o = state.orders.find(x => x.id === orderId);
  const infoBox = document.getElementById("ceOrderInfo");
  const recWrap = document.getElementById("ceRecordPayWrap");
  const recChk = document.getElementById("ceRecordPay");
  if (!o) {
    if (infoBox) infoBox.innerHTML = "";
    if (recWrap) recWrap.style.display = "none";
    if (recChk) recChk.checked = false;
    return;
  }
  const sumVal = !o.hasUnpriced && o.remaining > 0 ? o.remaining : (o.amount || 0);
  const elOrd = document.getElementById("ceOrd");
  const elClient = document.getElementById("ceClient");
  const elSum = document.getElementById("ceSum");
  const elM2 = document.getElementById("ceM2");
  const elComm = document.getElementById("ceComm");
  if (elOrd) elOrd.value = o.cb || `#${o.number || ""}`;
  if (elClient) elClient.value = o.client || "";
  if (elSum) elSum.value = o.hasUnpriced || o.remaining <= 0 ? "" : sumVal;
  if (elM2 && o.m2) elM2.value = o.m2;
  if (elComm && !elComm.value.trim()) elComm.value = o.itemsSummary || "";

  if (infoBox) {
    infoBox.innerHTML = `<div class="opnote ok">Заказ <b>${esc(o.cb || `#${o.number}`)}</b> · ${esc(o.client)}<br>Стоимость: <b>${o.hasUnpriced ? "Цена не указана" : fmtRub(o.amount)}</b> · Оплачено: <b>${fmtRub(o.paid)}</b> · Остаток: <b>${o.hasUnpriced ? "—" : fmtRub(o.remaining)}</b></div>`;
  }
  const op = document.getElementById("ceOp")?.value;
  const cat = document.getElementById("ceCat")?.value;
  const eligible = op === "приход" && cat === "Продажа";
  if (recWrap) recWrap.style.display = eligible ? "block" : "none";
  if (recChk) recChk.checked = eligible;
}

function updateCashRecordPayVisibility() {
  const orderId = document.getElementById("ceOrderId")?.value || "";
  const op = document.getElementById("ceOp")?.value;
  const cat = document.getElementById("ceCat")?.value;
  const recWrap = document.getElementById("ceRecordPayWrap");
  const recChk = document.getElementById("ceRecordPay");
  const eligible = Boolean(orderId) && op === "приход" && cat === "Продажа";
  if (recWrap) recWrap.style.display = eligible ? "block" : "none";
  if (recChk && !eligible) recChk.checked = false;
}

// Keep the exact request until the server confirms the write, including a lost response.
let uncertainCash = null;

async function afterMoneySaved(epoch, message, refresh) {
  if (epoch !== Api.getSessionEpoch()) return;
  try {
    await refresh();
    if (epoch !== Api.getSessionEpoch()) return;
    renderAll();
    showToast(message);
  } catch {
    if (epoch !== Api.getSessionEpoch()) return;
    state.syncError = "Запись сохранена. Обновите данные без повторной оплаты.";
    showToast(state.syncError);
  }
}

function openCashEntryModal(branchCode, preset = "sale", prefillOrderId = "") {
  const b = Cashbook.branches.find(x => x.code === branchCode) || Cashbook.branches[0];
  if (!b) { showToast("Нет доступной кассы"); return; }
  if (b.closed) { showToast("Месяц закрыт для добавления операций"); return; }

  // Генерируем новый UUID идемпотентности ровно ОДИН раз на конкретную новую операцию!
  if (uncertainCash && uncertainCash.epoch === Api.getSessionEpoch()) {
    if (uncertainCash.branch !== b.code) {
      showToast("Сначала проверьте незавершённую операцию в кассе " + uncertainCash.branch);
      return;
    }
    const card = document.getElementById("modalBody");
    card.innerHTML = `<h2>Проверить оплату</h2><p>Касса ${esc(b.name)} · ${fmtRub(uncertainCash.body.income_rub)} · ${esc(uncertainCash.body.order_number || "")}</p>
      <p>Подтверждение не получено. Повтор с прежним ключом не создаст вторую оплату.</p>
      <button class="btn pri" id="ceSaveBtn">Проверить и повторить</button>
      <button class="btn ghost" onclick="closeModal()">Закрыть</button>`;
    document.getElementById("ceSaveBtn").onclick = () => saveCashEntry(b.code);
    document.getElementById("modal").classList.add("show");
    return;
  }
  window._cashDraftKey = Api.uuid();

  const isOffice = b.kind === "office";
  const incCats = isOffice ? OFFICE_INCOME_CATS : SHOWROOM_INCOME_CATS;
  const expCats = isOffice ? OFFICE_EXPENSE_CATS : SHOWROOM_EXPENSE_CATS;
  window._cbCats = { incCats, expCats };

  const isExp = preset === "expense" || preset === "inkass";
  const opDefault = isExp ? "расход" : "приход";
  const cats = isExp ? expCats : incCats;
  const defaultCat = preset === "inkass"
    ? (expCats.find(c => /инкассац/i.test(c)) || expCats[0])
    : preset === "expense"
      ? (expCats.find(c => /хозрасх/i.test(c)) || expCats[0])
      : cats[0];
  const titleMap = { sale: isOffice ? "Приход" : "Продажа", expense: "Расход", inkass: "Инкассация Алиса" };

  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${titleMap[preset] || "Новая операция"} · ${esc(b.name)}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    ${!isOffice && !isExp && state.orders.length ? `
    <label class="field">Привязать к заказу CRM (единая оплата)
      <select id="ceOrderId" onchange="fillCashFromOrder(this.value)">
        <option value="">— Без привязки к заказу —</option>
        ${state.orders.map(o => `<option value="${esc(o.id)}" ${prefillOrderId === o.id ? 'selected' : ''}>${esc(o.cb || `#${o.number}`)} · ${esc(o.client)} · ${o.hasUnpriced ? 'Цена не указана' : `остаток ${fmtRub(o.remaining)}`}</option>`).join("")}
      </select>
    </label>
    <div id="ceOrderInfo"></div>` : ''}
    <div class="f2">
      <label class="field">Дата<input id="ceDate" type="date" value="${defaultCashDateForPeriod()}"></label>
      <label class="field">Тип<select id="ceOp" onchange="updateCashCatOptions();updateCashRecordPayVisibility()"><option value="приход" ${opDefault === 'приход' ? 'selected' : ''}>Приход</option><option value="расход" ${opDefault === 'расход' ? 'selected' : ''}>Расход</option></select></label>
    </div>
    <div class="f2">
      <label class="field">Категория<select id="ceCat" onchange="updateCashRecordPayVisibility()">${cats.map(c => `<option ${c === defaultCat ? 'selected' : ''}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field">Оплата<select id="cePay">${PAY_METHODS.map(p => `<option ${preset === 'inkass' && p === 'нал' ? 'selected' : ''}>${esc(p)}</option>`).join("")}</select></label>
    </div>
    <div class="f2">
      <label class="field">Сумма, ₽<input id="ceSum" type="number" min="0.01" step="0.01" placeholder="50000" autofocus></label>
      ${!isOffice ? `<label class="field">№ заказа<input id="ceOrd" placeholder="ЦБ-425"></label>` : `<label class="field">Комментарий<input id="ceComm"></label>`}
    </div>
    ${!isOffice ? `<div class="f2"><label class="field">Контрагент<input id="ceClient" placeholder="Имя клиента или дилер"></label><label class="field">м²<input id="ceM2" type="number" step="0.01" placeholder="0"></label></div><label class="field">Комментарий<input id="ceComm" placeholder="Плитка, детали оплаты"></label>` : ''}
    <div id="ceRecordPayWrap" style="display:none">
      <label class="chk-pill" style="width:fit-content">
        <input type="checkbox" id="ceRecordPay" checked>
        Засчитать как оплату заказа (единая транзакция без дублей)
      </label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="ceSaveBtn" class="btn pri" onclick="saveCashEntry('${esc(b.code)}')">Сохранить</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
  if (prefillOrderId) fillCashFromOrder(prefillOrderId);
}

function updateCashCatOptions() {
  const list = document.getElementById("ceOp").value === "приход" ? window._cbCats.incCats : window._cbCats.expCats;
  document.getElementById("ceCat").innerHTML = list.map(c => `<option>${esc(c)}</option>`).join("");
}

async function submitCashRequest(request) {
  const { epoch, branch, body } = request;
  const btn = document.getElementById("ceSaveBtn");
  if (!btn || epoch !== Api.getSessionEpoch()) return;
  btn.disabled = true;
  try {
    await Api.createCashbookEntry(branch, body);
  } catch (err) {
    if (epoch !== Api.getSessionEpoch()) return;
    if (body.record_order_payment && (!err.status || err.status >= 500)) {
      uncertainCash = request;
      openCashEntryModal(branch);
      showToast("Нет подтверждения. Повторите проверку с тем же ключом.");
    } else {
      uncertainCash = null;
      if (btn.isConnected) btn.disabled = false;
      if (!document.getElementById("ceSum")) closeModal();
      showToast(Api.friendlyError(err));
    }
    return;
  }
  if (epoch !== Api.getSessionEpoch()) return;
  uncertainCash = null;
  if (btn.isConnected) closeModal();
  await afterMoneySaved(epoch, body.record_order_payment ? "Приход и оплата сохранены" : "Операция сохранена",
    () => Promise.all([syncCashbooksLive(), refreshOrdersAndPayments()]));
}

async function saveCashEntry(branchCode) {
  await withLock("cash-save", async () => {
    if (uncertainCash && uncertainCash.epoch === Api.getSessionEpoch()) {
      if (uncertainCash.branch !== branchCode) return;
      return submitCashRequest(uncertainCash);
    }
    const op = document.getElementById("ceOp").value;
    const sum = roundMoney(document.getElementById("ceSum").value || 0);
    if (!sum || sum <= 0) { showToast("Укажите корректную сумму больше 0"); return; }
    const entryDate = document.getElementById("ceDate").value || defaultCashDateForPeriod();
    const orderId = document.getElementById("ceOrderId")?.value || null;
    const recordOrderPayment = Boolean(orderId && document.getElementById("ceRecordPay")?.checked);
    const orderNo = document.getElementById("ceOrd")?.value.trim() || "";
    const category = document.getElementById("ceCat").value;
    const client = document.getElementById("ceClient")?.value.trim() || "";
    const comment = document.getElementById("ceComm")?.value.trim() || "";
    const m2 = Number(document.getElementById("ceM2")?.value || 0);
    const payMethod = document.getElementById("cePay").value;

    if (state.live) {
      const body = {
        entry_date: entryDate,
        op_type: op === "приход" ? "income" : "expense",
        category,
        pay_method: payMethod,
        income_rub: op === "приход" ? sum.toFixed(2) : "0.00",
        expense_rub: op === "расход" ? sum.toFixed(2) : "0.00",
        source: "Платформа",
      };
      if (orderNo) body.order_number = orderNo;
      if (orderId) body.order_id = orderId;
      if (client) body.counterparty = client;
      if (comment) body.comment = comment;
      if (m2 > 0) body.m2 = m2.toFixed(2);
      // КРИТИЧЕСКИ ВАЖНО (Этап 6): передаём record_order_payment + исходный idempotency_key
      // и НИКОГДА не вызываем дополнительно POST /api/orders/{id}/payments!
      if (recordOrderPayment) {
        if (!window._cashDraftKey) window._cashDraftKey = Api.uuid();
        body.record_order_payment = true;
        body.idempotency_key = window._cashDraftKey;
      }
      return submitCashRequest({ epoch: Api.getSessionEpoch(), branch: branchCode, body });
    }

    Cashbook.entries.push({
      id: "cb-" + Date.now(), branch: branchCode, year: Cashbook.year, month: Cashbook.month,
      date: entryDate, orderNo, orderId, op, cat: category, source: "Демо",
      client, phone: "", comment, m2, payMethod, recipient: "",
      income: op === "приход" ? sum : 0, expense: op === "расход" ? sum : 0,
      fixRequested: false, fixApproved: false
    });
    window._cashDraftKey = null;
    closeModal(); renderAll(); showToast("Операция сохранена (демо)");
  });
}

async function requestCashbookFix(id) {
  const reason = prompt("Причина исправления для директора:", "Опечатка в сумме");
  if (!reason || !reason.trim()) return;
  if (state.live) {
    try { await Api.requestCashbookCorrection(id, reason.trim()); await syncCashbooksLive(); }
    catch (err) { showToast(Api.friendlyError(err)); return; }
  }
  renderAll(); showToast("Запрос на исправление отправлен директору");
}

async function decideCashbookFix(id, approve) {
  if (state.live) {
    try { await Api.decideCashbookCorrection(id, approve); await syncCashbooksLive(); }
    catch (err) { showToast(Api.friendlyError(err)); return; }
  }
  renderAll(); showToast(approve ? "Исправление разрешено" : "Запрос отклонён");
}

function openEditCashEntryModal(id) {
  const e = Cashbook.entries.find(x => x.id === id);
  if (!e) return;
  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>Исправление строки</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="f2">
      <label class="field">Сумма, ₽<input id="edSum" type="number" step="0.01" value="${e.op === 'приход' ? e.income : e.expense}"></label>
      <label class="field">Оплата<select id="edPay">${PAY_METHODS.map(p => `<option ${p === e.payMethod ? 'selected' : ''}>${esc(p)}</option>`).join("")}</select></label>
    </div>
    <label class="field">Комментарий<input id="edComm" value="${esc(e.comment || '')}"></label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" class="btn pri" onclick="saveEditedCashEntry('${esc(e.id)}')">Сохранить</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function saveEditedCashEntry(id) {
  const e = Cashbook.entries.find(x => x.id === id);
  const sum = roundMoney(document.getElementById("edSum").value || 0);
  if (!e || sum <= 0) { showToast("Укажите корректную сумму"); return; }
  const pay_method = document.getElementById("edPay").value;
  const comment = document.getElementById("edComm").value.trim();
  if (state.live) {
    const epoch = Api.getSessionEpoch();
    try {
      const body = { pay_method, comment };
      if (e.op === "приход") body.income_rub = sum.toFixed(2); else body.expense_rub = sum.toFixed(2);
      await Api.patchCashbookEntry(id, body);
    } catch (err) { showToast(Api.friendlyError(err)); return; }
    if (epoch !== Api.getSessionEpoch()) return;
    closeModal();
    return afterMoneySaved(epoch, "Строка обновлена, суммы пересчитаны",
      () => Promise.all([syncCashbooksLive(), refreshOrdersAndPayments()]));
  }
  closeModal(); renderAll(); showToast("Строка обновлена, суммы пересчитаны");
}

/* ==================== ЗАКАЗЫ, PDF, КУРЬЕРЫ, ОПЛАТА ==================== */
async function assignShipmentCourier(shipmentId, courierId) {
  if (!shipmentId || !courierId) return;
  try {
    if (state.live) {
      await Api.assignCourier(shipmentId, courierId, "manual");
      await syncFromLiveApi({ silent: true });
      if (document.getElementById("orderSheet")?.classList.contains("show")) renderOrderSheet();
    }
    showToast("Курьер назначен и зафиксирован вручную");
  } catch (e) { showToast(Api.friendlyError(e)); }
}

async function resolveTransfer(reqId, approve) {
  await withLock("tr-dec-" + reqId, async () => {
    try {
      if (state.live) {
        await Api.decideTransfer(reqId, approve ? "approved" : "rejected");
        await syncFromLiveApi({ silent: true });
        if (document.getElementById("orderSheet")?.classList.contains("show")) renderOrderSheet();
      }
      showToast(approve ? "Передача одобрена — заказ передан новому курьеру" : "Запрос передачи отклонён");
    } catch (e) { showToast(Api.friendlyError(e)); }
  });
}

function openUploadPdfModal(orderId) {
  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>Загрузить накладную 1С (PDF)</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="f2">
      <label class="field">Номер ЦБ / УУЦБ<input id="pdfNum" placeholder="ЦБ-425"></label>
      <label class="field">Упаковки (текст)<input id="pdfPacks" placeholder="20 уп."></label>
    </div>
    <div class="f2">
      <label class="field">Вес, кг<input id="pdfWeight" type="number" step="0.1" placeholder="580"></label>
      <label class="field">Файл PDF (до 8 МБ)<input id="pdfFile" type="file" accept="application/pdf"></label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="pdfSaveBtn" class="btn pri" onclick="submitUploadPdf('${esc(orderId)}')">Загрузить PDF</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function submitUploadPdf(orderId) {
  await withLock("pdf-up-" + orderId, async () => {
    const file = document.getElementById("pdfFile")?.files?.[0];
    if (!file) { showToast("Выберите PDF-файл"); return; }
    const number_1c = document.getElementById("pdfNum")?.value.trim() || "";
    const packs_text = document.getElementById("pdfPacks")?.value.trim() || "";
    const weight_kg = document.getElementById("pdfWeight")?.value.trim() || "";
    const btn = document.getElementById("pdfSaveBtn");
    if (btn) btn.disabled = true;
    try {
      await window.AlmalyOps.uploadOrderPackingPdf(orderId, { file, number_1c, packs_text, weight_kg });
      closeModal();
      if (state.live) await loadOrderDetail(orderId, { force: true });
      if (document.getElementById("orderSheet")?.classList.contains("show")) renderOrderSheet();
    } catch {
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

let _orderDraftItems = [];
function _readOrderItemRows() {
  const wrap = document.getElementById("noItemsWrap");
  if (!wrap) return _orderDraftItems;
  _orderDraftItems = [...wrap.querySelectorAll(".item-row-edit")].map(r => ({
    sku: r.querySelector("[data-f='sku']")?.value.trim() || "",
    name: r.querySelector("[data-f='name']")?.value.trim() || "",
    unit: r.querySelector("[data-f='unit']")?.value.trim() || "уп.",
    quantity: Number(r.querySelector("[data-f='qty']")?.value || 0),
    unit_price: r.querySelector("[data-f='price']")?.value.trim() ?? ""
  }));
  return _orderDraftItems;
}
function _renderOrderItemRows() {
  const wrap = document.getElementById("noItemsWrap");
  if (!wrap) return;
  wrap.innerHTML = _orderDraftItems.map((it, idx) => `
    <div class="item-row-edit">
      <input data-f="sku" placeholder="Артикул" value="${esc(it.sku)}">
      <input data-f="name" placeholder="Название плитки" value="${esc(it.name)}">
      <input data-f="unit" placeholder="уп." value="${esc(it.unit)}">
      <input data-f="qty" type="number" min="0.001" step="any" placeholder="Кол-во" value="${esc(it.quantity)}">
      <input data-f="price" type="number" min="0" step="0.01" placeholder="Цена ₽" value="${esc(it.unit_price)}">
      <button type="button" class="xbtn" style="width:30px;height:30px" onclick="_readOrderItemRows();_orderDraftItems.splice(${idx},1);_renderOrderItemRows()" ${_orderDraftItems.length <= 1 ? "disabled" : ""}>✕</button>
    </div>
  `).join("");
}

function openNewOrderModalFromDeal(dealId) {
  const d = state.deals.find(x => x.id === dealId);
  return openNewOrderModal(d?.source === "Авито" ? "Авито" : "Дилер", d?.clientId || null, dealId);
}

async function openNewOrderModal(defaultChannel = null, prefillClientId = null, prefillDealId = null) {
  const autoChan = defaultChannel || (state.tab === "avito" ? "Авито" : state.tab === "ozon" ? "Ozon" : "Дилер");
  let coordinators = [], couriers = [];
  if (state.live) {
    [coordinators, couriers] = await Promise.all([
      Api.staff("coordinator").catch(() => []),
      Api.staff("courier").catch(() => []),
    ]);
  } else {
    coordinators = state.staff.filter(s => (s.roles || []).includes("coordinator"));
    couriers = state.staff.filter(s => (s.roles || []).includes("courier"));
  }
  const caps = getCaps();
  const deal = prefillDealId ? state.deals.find(d => d.id === prefillDealId) : null;
  const client = (prefillClientId || deal?.clientId) ? state.clients.find(c => c.id === (prefillClientId || deal?.clientId)) : null;
  const warehouses = state.warehouses.length ? state.warehouses : [
    { id: "balashikha", code: "balashikha", name: "Балашиха" },
    { id: "tver", code: "tver", name: "Тверь" }
  ];
  const defaultCoordId = (state.me && (state.me.roles || []).includes("coordinator")) ? state.me.id : (coordinators[0]?.id || "");
  _orderDraftItems = [{ sku: "", name: deal?.sku || "", unit: "уп.", quantity: 10, unit_price: "" }];

  const card = document.getElementById("modalBody");
  card.classList.add("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${deal ? `Заказ из сделки · ${esc(deal.client)}` : "Новый заказ"}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="f2">
      <label class="field">Канал продаж<select id="noChan">${["Дилер","Авито","Опт","Ozon"].map(c => `<option ${c === autoChan ? 'selected' : ''}>${c}</option>`).join("")}</select></label>
      <label class="field">Координатор *<select id="noCoord">${coordinators.length ? coordinators.map(c => `<option value="${esc(c.id)}" ${c.id === defaultCoordId ? 'selected' : ''}>${esc(c.display_name)}</option>`).join("") : `<option value="">Нет активного координатора</option>`}</select></label>
    </div>
    <div class="f2">
      <label class="field">Клиент
        <select id="noClientId" onchange="onOrderClientChange(this.value)">
          <option value="">— Без привязки / указать получателя —</option>
          ${caps.canCreateClient ? `<option value="__new__">+ Создать нового клиента…</option>` : ""}
          ${state.clients.map(c => `<option value="${esc(c.id)}" ${client && c.id === client.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.phone || c.city || c.kind)})</option>`).join("")}
        </select>
      </label>
      <label class="field">Сделка
        <select id="noDealId"><option value="">— Без сделки —</option>${state.deals.map(d => `<option value="${esc(d.id)}" ${deal && d.id === deal.id ? 'selected' : ''}>${esc(d.client)} · ${fmtRub(d.amount)}</option>`).join("")}</select>
      </label>
    </div>
    <div id="noNewClientBox" style="display:none" class="detail-box">
      <div class="f2"><label class="field">Название / ФИО<input id="noNcName" placeholder="ООО «СтройКерамика»"></label><label class="field">Тип<select id="noNcKind">${CLIENT_KINDS.map(k => `<option>${k}</option>`).join("")}</select></label></div>
      <div class="f2"><label class="field">Телефон<input id="noNcPhone" placeholder="+7 926 000-00-00"></label><label class="field">Город<input id="noNcCity" placeholder="Москва"></label></div>
    </div>
    <div class="field">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span>Товарные позиции (артикул, название, ед., кол-во, цена)</span>
        <button type="button" class="btn text" onclick="_readOrderItemRows();_orderDraftItems.push({sku:'',name:'',unit:'уп.',quantity:1,unit_price:''});_renderOrderItemRows()">+ Добавить позицию</button>
      </div>
      <div id="noItemsWrap" class="item-builder"></div>
    </div>
    <div class="detail-box" style="gap:8px">
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700">
        <input type="checkbox" id="noCreateShip" checked onchange="document.getElementById('noShipFields').style.display=this.checked?'grid':'none'">
        Сразу оформить отгрузку / доставку
      </label>
      <div id="noShipFields" style="display:grid;gap:8px">
        <div class="f3">
          <label class="field">Склад<select id="noWh">${warehouses.map(w => `<option value="${esc(w.id)}">${esc(w.name || w.code)}</option>`).join("")}</select></label>
          <label class="field">Способ<select id="noMethod"><option value="courier">Курьер</option><option value="pickup">Самовывоз</option><option value="carrier">Транспортная компания</option></select></label>
          <label class="field">Дата доставки<input id="noDate" type="date" value="${tomorrowIso()}"></label>
        </div>
        <div class="f2">
          <label class="field">Интервал доставки<input id="noWin" placeholder="10:00–14:00"></label>
          <label class="field">Курьер<select id="noCour"><option value="">Назначить позже</option>${couriers.map(c => `<option value="${esc(c.id)}">${esc(c.display_name)}</option>`).join("")}</select></label>
        </div>
        <div class="f2">
          <label class="field">Получатель<input id="noRecip" value="${esc(client?.name || "")}" placeholder="ФИО или компания"></label>
          <label class="field">Телефон<input id="noPhone" value="${esc(client?.phone || "")}" placeholder="+7 926 000-00-00"></label>
        </div>
        <label class="field">Адрес доставки<input id="noAddr" value="${esc(client?.address || client?.city || "")}" placeholder="Город, улица, дом"></label>
      </div>
    </div>
    <label class="field">Комментарий к доставке / заказу<input id="noNote" placeholder="Пропуск, подъезд, звонить за час"></label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="noSaveBtn" class="btn pri" onclick="saveNewOrder()">Создать заказ</button>
    </div>
  `;
  _renderOrderItemRows();
  document.getElementById("modal").classList.add("show");
}

function onOrderClientChange(val) {
  const box = document.getElementById("noNewClientBox");
  if (box) box.style.display = val === "__new__" ? "grid" : "none";
  if (val && val !== "__new__") {
    const c = state.clients.find(x => x.id === val);
    if (c) {
      const r = document.getElementById("noRecip"), p = document.getElementById("noPhone"), a = document.getElementById("noAddr");
      if (r && !r.value) r.value = c.name || "";
      if (p && !p.value) p.value = c.phone || "";
      if (a && !a.value) a.value = c.address || c.city || "";
    }
  }
}

async function saveNewOrder() {
  await withLock("order-create", async () => {
    const channel = document.getElementById("noChan").value;
    const coordinator_id = document.getElementById("noCoord")?.value || "";
    let client_id = document.getElementById("noClientId")?.value || "";
    const deal_id = document.getElementById("noDealId")?.value || "";
    const createShip = Boolean(document.getElementById("noCreateShip")?.checked);
    const warehouse_id = document.getElementById("noWh")?.value || "";
    const method = document.getElementById("noMethod")?.value || "courier";
    const scheduled_on = document.getElementById("noDate")?.value || "";
    const delivery_window = document.getElementById("noWin")?.value.trim() || "";
    const recipient = document.getElementById("noRecip")?.value.trim() || "";
    const phone = document.getElementById("noPhone")?.value.trim() || "";
    const address = document.getElementById("noAddr")?.value.trim() || "";
    const courier_id = method === "courier" ? (document.getElementById("noCour")?.value || "") : "";
    const comment = document.getElementById("noNote")?.value.trim() || "";

    const rawItems = _readOrderItemRows();
    const items = rawItems
      .filter(i => (i.sku || i.name) && i.quantity > 0)
      .map(i => {
        const obj = { sku: i.sku || i.name.slice(0, 24), name: i.name || i.sku, unit: i.unit || "уп.", quantity: Number(i.quantity).toFixed(3) };
        if (i.unit_price !== "" && !Number.isNaN(Number(i.unit_price))) obj.unit_price = roundMoney(i.unit_price).toFixed(2);
        else obj.unit_price = "0.00";
        return obj;
      });
    if (!items.length) { showToast("Добавьте хотя бы одну позицию с количеством больше 0"); return; }

    const btn = document.getElementById("noSaveBtn");
    if (btn) btn.disabled = true;
    try {
      if (state.live) {
        if (!coordinator_id) { showToast("Выберите действующего координатора"); return; }
        if (client_id === "__new__") {
          const ncName = document.getElementById("noNcName")?.value.trim();
          if (!ncName) { showToast("Укажите имя нового клиента"); return; }
          const createdClient = await Api.createClient({
            name: ncName, kind: document.getElementById("noNcKind")?.value || "Дилер",
            phone: document.getElementById("noNcPhone")?.value.trim() || undefined,
            city: document.getElementById("noNcCity")?.value.trim() || undefined,
          });
          client_id = createdClient.id;
        }
        const orderBody = { channel, coordinator_id, items };
        if (client_id) orderBody.client_id = client_id;
        if (deal_id) orderBody.deal_id = deal_id;
        const createdOrder = await Api.createOrder(orderBody);

        let warnMsg = "";
        if (createShip && createdOrder?.items?.length) {
          try {
            const shipBody = { method, items: createdOrder.items.map(it => ({ item_id: it.id, planned: String(it.quantity) })) };
            if (warehouse_id) shipBody.warehouse_id = warehouse_id;
            if (courier_id) shipBody.courier_id = courier_id;
            if (scheduled_on) shipBody.scheduled_on = scheduled_on;
            if (delivery_window) shipBody.delivery_window = delivery_window;
            if (recipient) shipBody.recipient = recipient;
            if (phone) shipBody.phone = phone;
            if (address) shipBody.address = address;
            if (comment) shipBody.comment = comment;
            await Api.createShipment(createdOrder.id, shipBody);
          } catch (shipErr) {
            warnMsg = `Заказ #${createdOrder.number} создан, но отгрузка не сохранилась: ${Api.friendlyError(shipErr)}`;
          }
        }
        if (comment && createdOrder?.id) await Api.addComment("orders", createdOrder.id, comment).catch(() => {});

        await syncFromLiveApi({ silent: true });
        state.selectedOrderId = createdOrder.id;
        const chTab = normalizeChannel(channel);
        if (getCaps().tabs.includes(chTab)) state.tab = chTab;
        closeModal(); renderAll();
        showToast(warnMsg || `Заказ #${createdOrder.number} (${channel}) создан`);
        return;
      }
      closeModal(); renderAll(); showToast("Заказ создан (демо)");
    } catch (e) { showToast(Api.friendlyError(e)); }
    finally { if (btn) btn.disabled = false; }
  });
}

function openPaymentModal(orderId) {
  const o = state.orders.find(x => x.id === orderId);
  if (!o) return;
  const defSum = !o.hasUnpriced && o.remaining > 0 ? o.remaining : "";
  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>Прямая оплата · ${esc(o.cb || `#${o.number}`)}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="opnote">Стоимость: <b>${o.hasUnpriced ? 'Цена не указана' : fmtRub(o.amount)}</b> · Оплачено: <b>${fmtRub(o.paid)}</b> · Остаток: <b>${o.hasUnpriced ? '—' : fmtRub(o.remaining)}</b></div>
    <div class="f2">
      <label class="field">Сумма, ₽<input id="pmSum" type="number" step="0.01" min="0.01" value="${defSum > 0 ? defSum : ''}"></label>
      <label class="field">Способ<select id="pmMeth">${PAY_METHODS.map(p => `<option>${esc(p)}</option>`).join("")}</select></label>
    </div>
    <label class="field">Дата оплаты<input id="pmDate" type="date" value="${todayIso()}"></label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="pmSaveBtn" class="btn pri" onclick="savePayment('${esc(o.id)}')">Записать оплату</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function savePayment(orderId) {
  await withLock("pay-" + orderId, async () => {
    const sum = roundMoney(document.getElementById("pmSum").value || 0);
    if (!sum || sum <= 0) { showToast("Укажите сумму оплаты"); return; }
    const paid_on = document.getElementById("pmDate")?.value || todayIso();
    const method = document.getElementById("pmMeth").value;
    if (state.live) {
      const epoch = Api.getSessionEpoch();
      const btn = document.getElementById("pmSaveBtn");
      if (!btn || btn.disabled) return;
      btn.disabled = true;
      try {
        await Api.addPayment(orderId, { amount: sum.toFixed(2), paid_on, method });
      } catch (e) {
        if (epoch !== Api.getSessionEpoch()) return;
        if (e.status && e.status < 500) btn.disabled = false;
        showToast(btn.disabled ? "Нет подтверждения. Проверьте платежи заказа перед повтором." : Api.friendlyError(e));
        return;
      }
      if (epoch !== Api.getSessionEpoch()) return;
      if (btn.isConnected) closeModal();
      return afterMoneySaved(epoch, "Оплата записана", async () => {
        await refreshOrdersAndPayments();
        if (epoch !== Api.getSessionEpoch()) return;
        await loadOrderDetail(orderId, { force: true });
        renderOrderSheet();
      });
    }
    closeModal(); renderAll(); renderOrderSheet(); showToast("Оплата записана");
  });
}

/* ==================== КЛИЕНТЫ: CRUD + КОНТАКТЫ + КОММЕНТАРИИ (009) ==================== */
function openNewClientModal() { openEditClientModal(null); }

function openEditClientModal(clientId) {
  const c = clientId ? state.clients.find(x => x.id === clientId) : null;
  const caps = getCaps();
  const salesStaff = state.staff.filter(s => (s.roles || []).includes("sales"));
  const req = c?.company_details || {};

  const card = document.getElementById("modalBody");
  card.classList.add("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${c ? "Редактировать клиента" : "Новый клиент"}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="f2">
      <label class="field">Название компании или ФИО *<input id="ncName" value="${esc(c?.name || "")}" placeholder="ООО «СтройКерамика»"></label>
      <label class="field">Контактное лицо<input id="ncContact" value="${esc(c?.contact_person || "")}" placeholder="Иван Иванов"></label>
    </div>
    <div class="f3">
      <label class="field">Тип клиента<select id="ncKind">${CLIENT_KINDS.map(k => `<option ${c?.kind === k ? 'selected' : ''}>${k}</option>`).join("")}</select></label>
      <label class="field">Статус<select id="ncStatus">${Object.entries(CLIENT_STATUSES).map(([v, l]) => `<option value="${v}" ${(c?.status || "active") === v ? 'selected' : ''}>${l}</option>`).join("")}</select></label>
      <label class="field">Первый контакт<input id="ncFirst" type="date" value="${esc(c?.first_contact || todayIso())}"></label>
    </div>
    <div class="f3">
      <label class="field">Телефон<input id="ncPhone" value="${esc(c?.phone || "")}" placeholder="+7 926 410-22-18" oninput="${c ? '' : 'checkDup()'}"></label>
      <label class="field">Email<input id="ncEmail" type="email" value="${esc(c?.email || "")}" placeholder="info@company.ru"></label>
      <label class="field">ИНН (10 или 12 цифр)<input id="ncInn" value="${esc(c?.inn || "")}" placeholder="7724819201" oninput="${c ? '' : 'checkDup()'}"></label>
    </div>
    <div class="f3">
      <label class="field">Регион<input id="ncRegion" value="${esc(c?.region || "")}" placeholder="Московская обл."></label>
      <label class="field">Город<input id="ncCity" value="${esc(c?.city || "")}" placeholder="Москва"></label>
      <label class="field">Следующий контакт<input id="ncNext" type="datetime-local" value="${c?.next_contact_at ? String(c.next_contact_at).slice(0, 16) : ""}"></label>
    </div>
    <label class="field">Адрес<input id="ncAddr" value="${esc(c?.address || "")}" placeholder="Улица, дом, офис"></label>
    <div class="f3">
      <label class="field">КПП<input id="ncKpp" value="${esc(req.kpp || "")}" placeholder="770101001"></label>
      <label class="field">Банк<input id="ncBank" value="${esc(req.bank || "")}" placeholder="ПАО Сбербанк"></label>
      <label class="field">Расчётный счёт<input id="ncRs" value="${esc(req.rs || "")}" placeholder="40702810..."></label>
    </div>
    <label class="field">Заметка / комментарий<input id="ncComment" value="${esc(c?.comment || "")}" placeholder="Условия работы, предпочтения"></label>
    ${!c && caps.isLead && salesStaff.length ? `
    <label class="field">Ответственный менеджер ${caps.isSales ? "" : "*"}
      <select id="ncMgr">${caps.isSales ? `<option value="">Текущий сотрудник</option>` : ""}${salesStaff.map(s => `<option value="${esc(s.id)}">${esc(s.display_name)}</option>`).join("")}</select>
    </label>` : ""}
    <div id="dupBox"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" class="btn pri" id="ncSave" onclick="saveClient('${esc(clientId || "")}')">${c ? "Сохранить" : "Создать"}</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

let _dupTimer = null;
function checkDup() {
  const rawPh = document.getElementById("ncPhone")?.value.trim() || "";
  const rawInn = document.getElementById("ncInn")?.value.trim() || "";
  const ph = rawPh.replace(/\D/g, "");
  const inn = rawInn.replace(/\D/g, "");
  const found = state.clients.find(c => (ph.length >= 6 && (c.phone || "").replace(/\D/g, "").includes(ph)) || (inn.length >= 6 && (c.inn || "").includes(inn)));
  const box = document.getElementById("dupBox");
  const btn = document.getElementById("ncSave");
  if (box) box.innerHTML = found ? `<div class="err-box">Возможный дубль: ${esc(found.name)} (менеджер ${esc(found.manager)})</div>` : "";
  if (btn) btn.disabled = Boolean(found);

  if (state.live && (ph.length >= 7 || inn.length >= 10) && window.AlmalyOps) {
    clearTimeout(_dupTimer);
    _dupTimer = setTimeout(async () => {
      const dups = await window.AlmalyOps.checkLiveDuplicates(ph.length >= 7 ? rawPh : "", inn.length >= 10 ? rawInn : "");
      const b2 = document.getElementById("dupBox"), btn2 = document.getElementById("ncSave");
      if (!b2 || !btn2) return;
      if (dups.length) {
        b2.innerHTML = `<div class="err-box">Найден дубль в базе${dups[0].archived ? ' (в архиве)' : ''}: ${esc(dups[0].name)} · ИНН ${esc(dups[0].inn || '—')}</div>`;
        btn2.disabled = true;
      }
    }, 260);
  }
}

async function saveClient(editId) {
  await withLock("client-save", async () => {
    const name = document.getElementById("ncName").value.trim();
    if (!name) { showToast("Укажите название клиента"); return; }
    const kind = document.getElementById("ncKind")?.value || "Дилер";
    const contact_person = document.getElementById("ncContact")?.value.trim() || undefined;
    const email = document.getElementById("ncEmail")?.value.trim() || undefined;
    const region = document.getElementById("ncRegion")?.value.trim() || undefined;
    const city = document.getElementById("ncCity")?.value.trim() || undefined;
    const address = document.getElementById("ncAddr")?.value.trim() || undefined;
    const phone = document.getElementById("ncPhone")?.value.trim() || undefined;
    const inn = document.getElementById("ncInn")?.value.trim() || undefined;
    const status = document.getElementById("ncStatus")?.value || "active";
    const first_contact = document.getElementById("ncFirst")?.value || undefined;
    const nextRaw = document.getElementById("ncNext")?.value || "";
    const comment = document.getElementById("ncComment")?.value.trim() || undefined;
    const manager_id = document.getElementById("ncMgr")?.value || undefined;

    const kpp = document.getElementById("ncKpp")?.value.trim();
    const bank = document.getElementById("ncBank")?.value.trim();
    const rs = document.getElementById("ncRs")?.value.trim();
    const company_details = (kpp || bank || rs || inn) ? { ...(kpp ? { kpp } : {}), ...(bank ? { bank } : {}), ...(rs ? { rs } : {}), ...(inn ? { inn } : {}) } : undefined;

    if (inn && !/^\d{10}(\d{2})?$/.test(inn)) { showToast("ИНН должен содержать ровно 10 или 12 цифр"); return; }

    if (state.live) {
      try {
        const body = { name, kind, status };
        if (contact_person) body.contact_person = contact_person;
        if (email) body.email = email;
        if (region) body.region = region;
        if (city) body.city = city;
        if (address) body.address = address;
        if (phone) body.phone = phone;
        if (inn) body.inn = inn;
        if (first_contact) body.first_contact = first_contact;
        if (nextRaw) body.next_contact_at = new Date(nextRaw).toISOString();
        if (comment) body.comment = comment;
        if (company_details) body.company_details = company_details;
        if (!editId && manager_id) body.manager_id = manager_id;
        const saved = editId ? await Api.patchClient(editId, body) : await Api.createClient(body);
        await syncFromLiveApi({ silent: true });
        if (saved?.id) { state.selectedClientId = saved.id; await loadClientExtras(saved.id, { force: true }); }
        closeModal(); renderAll();
        showToast(editId ? "Клиент обновлён" : "Клиент создан");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal(); renderAll(); showToast("Клиент сохранён (демо)");
  });
}

function openClientContactModal(clientId, contactId = "") {
  const extras = state.clientExtrasCache[clientId];
  const ct = contactId ? (extras?.contacts || []).find(x => x.id === contactId) : null;
  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${ct ? "Изменить контакт" : "Новое контактное лицо"}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <label class="field">ФИО / Должность *<input id="ctName" value="${esc(ct?.name || "")}" placeholder="Сергей · снабженец"></label>
    <div class="f2">
      <label class="field">Телефон<input id="ctPhone" value="${esc(ct?.phone || "")}" placeholder="+7 926 ..."></label>
      <label class="field">Email<input id="ctEmail" type="email" value="${esc(ct?.email || "")}" placeholder="sergey@company.ru"></label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" class="btn pri" onclick="saveClientContact('${esc(clientId)}','${esc(contactId)}')">Сохранить</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function saveClientContact(clientId, contactId) {
  await withLock("ct-save", async () => {
    const name = document.getElementById("ctName")?.value.trim();
    if (!name) { showToast("Укажите имя контактного лица"); return; }
    const phone = document.getElementById("ctPhone")?.value.trim() || null;
    const email = document.getElementById("ctEmail")?.value.trim() || null;
    if (state.live) {
      try {
        const body = { name };
        if (phone !== null) body.phone = phone;
        if (email !== null) body.email = email;
        if (contactId) await Api.patchClientContact(clientId, contactId, body);
        else await Api.addClientContact(clientId, body);
        await loadClientExtras(clientId, { force: true });
        closeModal();
        showToast(contactId ? "Контакт обновлён" : "Контакт добавлен");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal();
  });
}

async function deleteClientContact(clientId, contactId) {
  if (!confirm("Удалить контактное лицо?")) return;
  try {
    if (state.live) {
      await Api.deleteClientContact(clientId, contactId);
      await loadClientExtras(clientId, { force: true });
    }
    showToast("Контакт удалён");
  } catch (e) { showToast(Api.friendlyError(e)); }
}

async function submitClientComment(clientId) {
  const inp = document.getElementById("clCommInp");
  const text = inp?.value.trim();
  if (!text) return;
  try {
    if (state.live) {
      await Api.addClientComment(clientId, text);
      if (inp) inp.value = "";
      await loadClientExtras(clientId, { force: true });
      showToast("Комментарий добавлен в историю клиента");
    }
  } catch (e) { showToast(Api.friendlyError(e)); }
}

async function archiveClient(id) {
  if (!confirm("Переместить клиента в архив?")) return;
  if (state.live) {
    try { await Api.archiveClient(id); await syncFromLiveApi({ silent: true }); }
    catch (e) { showToast(Api.friendlyError(e)); return; }
  }
  state.selectedClientId = null; renderAll(); showToast("Клиент перемещён в архив");
}

/* ==================== СДЕЛКИ: CRUD И ПЕРЕДАЧА ==================== */
function openNewDealModal(prefillClientId = null) { openEditDealModal(null, prefillClientId); }
function openEditDealModal(dealId, prefillClientId = null) {
  const d = dealId ? state.deals.find(x => x.id === dealId) : null;
  const card = document.getElementById("modalBody");
  card.classList.add("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${d ? "Редактировать сделку" : "Новая сделка"}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    ${!d ? `<label class="field">Клиент *<select id="dlClient">${state.clients.map(c => `<option value="${esc(c.id)}" ${prefillClientId === c.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.kind)})</option>`).join("")}</select></label>` : `<div class="opnote">Клиент: <b>${esc(d.client)}</b></div>`}
    <div class="f2">
      <label class="field">Этап<select id="dlStage" onchange="document.getElementById('dlRefBox').style.display=this.value==='lost'?'':'none'">${STAGES.filter(s => s.code !== "handoff").map(s => `<option value="${s.code}" ${(d?.stage || "lead") === s.code ? 'selected' : ''}>${s.label}</option>`).join("")}</select></label>
      <label class="field">Сумма сделки, ₽<input id="dlAmt" type="number" step="0.01" min="0" value="${d?.amount || ""}"></label>
    </div>
    <div class="f2">
      <label class="field">Источник<input id="dlSrc" value="${esc(d?.source || "")}" placeholder="Авито / Дилер / Шоу-рум"></label>
      <label class="field">Дата след. контакта<input id="dlNextDt" type="datetime-local" value="${d?.nextContactAt ? String(d.nextContactAt).slice(0, 16) : ""}"></label>
    </div>
    <label class="field">Товар и объём<input id="dlReq" value="${esc(d?.sku || "")}" placeholder="Бетон Крем 60×120 · 80 уп."></label>
    <label class="field">Следующий шаг<input id="dlNext" value="${esc(d?.nextStep || "")}" placeholder="Отправить КП"></label>
    <label class="field" id="dlRefBox" style="display:${d?.stage === 'lost' ? '' : 'none'}">Причина отказа<input id="dlRef" value="${esc(d?.refusalReason || "")}"></label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" class="btn pri" onclick="saveDeal('${esc(dealId || "")}')">${d ? "Сохранить" : "Создать сделку"}</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function saveDeal(editId) {
  await withLock("deal-save", async () => {
    const stage = document.getElementById("dlStage").value;
    const amtRaw = document.getElementById("dlAmt")?.value.trim();
    const source = document.getElementById("dlSrc")?.value.trim() || undefined;
    const requirement = document.getElementById("dlReq")?.value.trim() || undefined;
    const next_step = document.getElementById("dlNext")?.value.trim() || undefined;
    const nextDtRaw = document.getElementById("dlNextDt")?.value || "";
    const refusal_reason = stage === "lost" ? (document.getElementById("dlRef")?.value.trim() || undefined) : undefined;
    if (state.live) {
      try {
        const body = { stage };
        if (amtRaw) body.amount_rub = roundMoney(amtRaw).toFixed(2);
        if (source) body.source = source;
        if (requirement) body.requirement = requirement;
        if (next_step) body.next_step = next_step;
        if (nextDtRaw) body.next_contact_at = new Date(nextDtRaw).toISOString();
        if (refusal_reason) body.refusal_reason = refusal_reason;
        let saved;
        if (editId) saved = await Api.patchDeal(editId, body);
        else {
          const client_id = document.getElementById("dlClient")?.value;
          if (!client_id) { showToast("Выберите клиента"); return; }
          body.client_id = client_id;
          saved = await Api.createDeal(body);
        }
        await syncFromLiveApi({ silent: true });
        if (saved?.id) state.selectedDealId = saved.id;
        closeModal(); renderAll(); showToast(editId ? "Сделка обновлена" : "Сделка создана");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal(); renderAll();
  });
}

async function advanceDeal(id) {
  await withLock("deal-adv-" + id, async () => {
    const d = state.deals.find(x => x.id === id);
    const seq = ["lead", "contact", "negotiation", "interested", "confirmed"];
    const i = seq.indexOf(d?.stage);
    if (!d || i < 0 || i >= seq.length - 1) return;
    const nextStage = seq[i + 1];
    if (state.live) {
      try { await Api.patchDeal(id, { stage: nextStage }); await syncFromLiveApi({ silent: true }); showToast(`Этап: ${(STAGES.find(s => s.code === nextStage) || {}).label}`); return; }
      catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    d.stage = nextStage; renderDeals();
  });
}

async function archiveDeal(id) {
  if (!confirm("Архивировать сделку?")) return;
  if (state.live) {
    try { await Api.archiveDeal(id); await syncFromLiveApi({ silent: true }); }
    catch (e) { showToast(Api.friendlyError(e)); return; }
  }
  state.selectedDealId = null; renderAll(); showToast("Сделка перемещена в архив");
}

async function openHandoffModal(dealId) {
  const d = state.deals.find(x => x.id === dealId);
  if (!d) return;
  let coords = state.live ? await Api.staff("coordinator").catch(() => []) : state.staff.filter(s => (s.roles || []).includes("coordinator"));
  if (!coords.length) { showToast("В системе нет активных координаторов"); return; }
  const card = document.getElementById("modalBody");
  card.classList.remove("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>Передать сделку координатору</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <div class="opnote">Сделка: <b>${esc(d.client)}</b> · ${fmtRub(d.amount)}<br>${esc(d.sku || "")}</div>
    <label class="field">Выберите координатора *<select id="hoCoord">${coords.map(c => `<option value="${esc(c.id)}">${esc(c.display_name)}</option>`).join("")}</select></label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" class="btn pri" onclick="confirmSendHandoff('${esc(dealId)}')">Передать</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function confirmSendHandoff(dealId) {
  await withLock("ho-send-" + dealId, async () => {
    const coordId = document.getElementById("hoCoord")?.value;
    if (!coordId) { showToast("Выберите координатора"); return; }
    if (state.live) {
      try { await Api.handoffDeal(dealId, coordId); await syncFromLiveApi({ silent: true }); closeModal(); showToast("Сделка передана выбранному координатору"); return; }
      catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal(); renderAll();
  });
}

async function acceptHandoff(id) {
  const ho = state.handoffs.find(x => x.id === id);
  if (!ho) return;
  await withLock("ho-acc-" + id, async () => {
    if (state.live) {
      try {
        await Api.acceptDeal(ho.dealId);
        await syncFromLiveApi({ silent: true });
        if (window.AlmalyViews) { window.AlmalyViews._coordTouched = true; window.AlmalyViews.coordQueue = "handoffs_work"; }
        renderAll(); showToast("Передача принята — можно создать заказ из сделки");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
  });
}

/* ==================== ПОРУЧЕНИЯ: СОЗДАНИЕ + РЕДАКТИРОВАНИЕ PATCH /api/tasks/{id} (009) ==================== */
function openNewTaskModal(parentId = "") {
  const caps = getCaps();
  if (!caps.canCreateTask) { showToast("Создавать поручения могут только руководители"); return; }
  window._newTaskParentId = parentId || "";
  const staffList = state.staff.length ? state.staff : [{ id: "st-4", display_name: "Ольга" }];
  const card = document.getElementById("modalBody");
  card.classList.add("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>${parentId ? "Новая подзадача" : "Новое управленческое поручение"}</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <label class="field">Суть поручения *<input id="ntTitle" placeholder="Сверить партию / подготовить отчёт"></label>
    <div class="f3">
      <label class="field">Подразделение<select id="ntDept"><option value="">Без отдела</option><option value="Склад">Склад</option><option value="Продажи">Продажи</option><option value="Логистика">Логистика</option><option value="Финансы">Финансы</option><option value="Координация">Координация</option></select></label>
      <label class="field">Ответственный *<select id="ntOwner">${staffList.map(s => `<option value="${esc(s.id)}">${esc(s.display_name)}</option>`).join("")}</select></label>
      <label class="field">Приоритет<select id="ntPrio"><option value="1">1 — Высокий</option><option value="2" selected>2 — Средний</option><option value="3">3 — Низкий</option></select></label>
    </div>
    <div class="field"><span>Соисполнители</span><div class="chk-grid">${staffList.map(s => `<label class="chk-pill"><input type="checkbox" name="ntAssig" value="${esc(s.id)}">${esc(s.display_name)}</label>`).join("")}</div></div>
    <div class="f3">
      <label class="field">Срок выполнения<input id="ntDue" type="datetime-local"></label>
      <label class="field">Повторяемость<select id="ntRec"><option value="">Разовое</option><option value="daily">Ежедневно</option><option value="weekly">Еженедельно</option></select></label>
      <label class="field">Связанный заказ<select id="ntOrd"><option value="">Без заказа</option>${state.orders.slice(0, 30).map(o => `<option value="${esc(o.id)}">${esc(o.cb || `#${o.number}`)} · ${esc(o.client)}</option>`).join("")}</select></label>
    </div>
    <label class="field">Ожидаемый результат<input id="ntRes" placeholder="Акт сверки и фото в карточке"></label>
    <label class="field">Чек-лист (каждый шаг с новой строки или через запятую)<textarea id="ntSteps" rows="3" style="padding:8px;border-radius:10px;border:1px solid var(--line2);background:var(--surf2);color:var(--ink)" placeholder="Проверить остаток&#10;Приложить фото"></textarea></label>
    <label class="chk-pill" style="width:fit-content"><input type="checkbox" id="ntReview" checked>Требует согласования руководителя</label>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="ntSaveBtn" class="btn pri" onclick="saveNewTask('${esc(parentId)}')">Создать</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function saveNewTask(parentId = "") {
  const effectiveParent = parentId || window._newTaskParentId || "";
  await withLock("task-create", async () => {
    const title = document.getElementById("ntTitle").value.trim();
    if (!title) { showToast("Укажите суть поручения"); return; }
    const department = document.getElementById("ntDept")?.value || undefined;
    const owner_id = document.getElementById("ntOwner")?.value;
    const priority = Number(document.getElementById("ntPrio")?.value || 2);
    const assignees = [...document.querySelectorAll('input[name="ntAssig"]:checked')].map(i => i.value).filter(id => id && id !== owner_id);
    const dueRaw = document.getElementById("ntDue")?.value || "";
    const recurrence_rule = document.getElementById("ntRec")?.value || undefined;
    const order_id = document.getElementById("ntOrd")?.value || undefined;
    const expected_result = document.getElementById("ntRes")?.value.trim() || undefined;
    const requires_review = Boolean(document.getElementById("ntReview")?.checked);
    const steps = (document.getElementById("ntSteps")?.value || "").split(/[\n,]/).map(s => s.trim()).filter(Boolean);

    if (state.live) {
      try {
        const body = { title, owner_id, priority, requires_review, assignees, steps };
        if (effectiveParent) body.parent_id = effectiveParent;
        if (department) body.department = department;
        if (dueRaw) body.due_at = new Date(dueRaw).toISOString();
        if (recurrence_rule) body.recurrence_rule = recurrence_rule;
        if (order_id) body.order_id = order_id;
        if (expected_result) body.expected_result = expected_result;
        const created = await Api.createTask(body);
        window._newTaskParentId = "";
        await syncFromLiveApi({ silent: true });
        if (effectiveParent) await loadTaskDetail(effectiveParent, { force: true });
        if (created?.id && !effectiveParent) { state.selectedTaskId = created.id; await loadTaskDetail(created.id, { force: true }); }
        closeModal(); showToast(effectiveParent ? "Подзадача создана" : "Поручение создано");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal(); renderAll();
  });
}

function openEditTaskModal(taskId) {
  const t = state.tasks.find(x => x.id === taskId);
  if (!t) return;
  const staffList = state.staff.length ? state.staff : [];
  const curAssig = new Set(t.assignees || []);
  const card = document.getElementById("modalBody");
  card.classList.add("wide-m");
  card.innerHTML = `
    <div class="sh-head" style="margin:0"><h2>Редактировать поручение</h2><button class="xbtn" onclick="closeModal()">✕</button></div>
    <label class="field">Суть поручения *<input id="etTitle" value="${esc(t.title)}"></label>
    <div class="f3">
      <label class="field">Подразделение
        <select id="etDept">${["","Склад","Продажи","Логистика","Финансы","Координация"].map(d => `<option value="${d}" ${(t.department || "") === d ? 'selected' : ''}>${d || "Без отдела"}</option>`).join("")}</select>
      </label>
      <label class="field">Приоритет
        <select id="etPrio">${[1,2,3].map(p => `<option value="${p}" ${t.priority === p ? 'selected' : ''}>${p} — ${PRIORITY_RU[p]}</option>`).join("")}</select>
      </label>
      <label class="field">Срок выполнения<input id="etDue" type="datetime-local" value="${t.dueAt ? String(t.dueAt).slice(0, 16) : ""}"></label>
    </div>
    <label class="field">Ожидаемый результат<input id="etRes" value="${esc(t.expectedResult || "")}"></label>
    <div class="field">
      <span>Соисполнители (полная замена состава)</span>
      <div class="chk-grid">${staffList.map(s => `<label class="chk-pill"><input type="checkbox" name="etAssig" value="${esc(s.id)}" ${curAssig.has(s.id) ? 'checked' : ''}>${esc(s.display_name)}</label>`).join("")}</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn ghost" onclick="closeModal()">Отмена</button>
      <button type="button" id="etSaveBtn" class="btn pri" onclick="saveEditTask('${esc(taskId)}')">Сохранить изменения</button>
    </div>
  `;
  document.getElementById("modal").classList.add("show");
}

async function saveEditTask(taskId) {
  await withLock("task-edit-" + taskId, async () => {
    const title = document.getElementById("etTitle")?.value.trim();
    if (!title) { showToast("Укажите суть поручения"); return; }
    const department = document.getElementById("etDept")?.value || null;
    const priority = Number(document.getElementById("etPrio")?.value || 2);
    const dueRaw = document.getElementById("etDue")?.value || "";
    const expected_result = document.getElementById("etRes")?.value.trim() || null;
    const assignees = [...document.querySelectorAll('input[name="etAssig"]:checked')].map(i => i.value);

    const body = { title, priority, assignees };
    if (department) body.department = department;
    if (expected_result !== null) body.expected_result = expected_result;
    if (dueRaw) body.due_at = new Date(dueRaw).toISOString();

    if (state.live) {
      try {
        await Api.editTask(taskId, body);
        delete state.taskDetailsCache[taskId];
        await syncFromLiveApi({ silent: true });
        await loadTaskDetail(taskId, { force: true });
        closeModal(); showToast("Поручение изменено, участники уведомлены");
        return;
      } catch (e) { showToast(Api.friendlyError(e)); return; }
    }
    closeModal(); renderTasks();
  });
}

async function toggleSub(id, i) {
  const t = state.tasks.find(x => x.id === id);
  if (!t || !t.subs[i]) return;
  const next = !t.subs[i].done;
  if (state.live && t.subs[i].id) {
    try {
      await Api.toggleTaskStep(id, t.subs[i].id, next);
      await loadTaskDetail(id, { force: true });
      return;
    } catch (e) { showToast(Api.friendlyError(e)); renderTasks(); return; }
  }
  t.subs[i].done = next; renderTasks();
}

/* ==================== МОДАЛКИ ВХОДА, СМЕНЫ ПАРОЛЯ И ЗАСТАВКИ ==================== */
function closeModal() {
  accountModalOpen = false;
  window._cashDraftKey = null;
  document.getElementById("modal")?.classList.remove("show");
  document.getElementById("modalBody")?.classList.remove("wide-m");
}
function openLoginScreen(errMsg = "") {
  const errEl = document.getElementById("lgErr");
  if (errEl) { errEl.textContent = errMsg || ""; errEl.hidden = !errMsg; }
  const ov = document.getElementById("loginOverlay");
  if (ov) ov.hidden = false;
}
function closeLoginScreen() { const ov = document.getElementById("loginOverlay"); if (ov) ov.hidden = true; }
function openPasswordChangeScreen(me) {
  closeLoginScreen();
  const ov = document.getElementById("pwChangeOverlay"), hint = document.getElementById("pwUserHint"), errEl = document.getElementById("pwErr");
  if (errEl) errEl.hidden = true;
  if (hint && me) hint.textContent = `${me.display_name || me.login}: при первом входе необходимо задать новый пароль (не короче 12 символов).`;
  ["pwCur", "pwNew", "pwNew2"].forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
  if (ov) ov.hidden = false;
}
function closePasswordChangeScreen() { const ov = document.getElementById("pwChangeOverlay"); if (ov) ov.hidden = true; }
function playSplash(ms = 900) {
  const sp = document.getElementById("almalySplash");
  if (!sp) return;
  sp.classList.remove("out");
  const st = sp.querySelector(".sp-stage");
  if (st) st.parentNode.replaceChild(st.cloneNode(true), st);
  clearTimeout(playSplash._t);
  playSplash._t = setTimeout(() => sp.classList.add("out"), ms);
}

document.getElementById("loginForm").onsubmit = demo.enter;
function highlightEntity(entityId) {
  if (!entityId) return false;
  const el = document.querySelector(`[data-entity-id="${CSS.escape(String(entityId))}"]`);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("hl-target");
  void el.offsetWidth;
  el.classList.add("hl-target");
  setTimeout(() => el.classList.remove("hl-target"), 2600);
  return true;
}

async function navigateFromNotification(notice) {
  const caps = getCaps();
  const entityId = notice.entity_id ? String(notice.entity_id) : null;

  // 1. Складские уведомления 009: warehouse.created / warehouse.shipped / warehouse.issue
  if (notice.link_tab === "warehouse" || notice.kind?.startsWith("warehouse.")) {
    if (caps.tabs.includes("warehouse")) {
      state.tab = "warehouse";
      if (entityId && window.AlmalyViews) {
        window.AlmalyViews.whTab = "all";
        window.AlmalyViews.selectedJobId = entityId;
        await window.AlmalyViews.loadJobDetail(entityId);
      }
      renderAll();
      requestAnimationFrame(() => highlightEntity(entityId));
      return;
    }
    if (state.live && entityId && caps.canSeeOrders) {
      try {
        const job = await Api.getWarehouseJob(entityId);
        state.tab = caps.tabs.includes("orders") ? "orders" : "dash";
        renderAll();
        if (job?.order_id) {
          openOrder(job.order_id);
          requestAnimationFrame(() => highlightEntity(entityId));
        }
        return;
      } catch (err) { showToast(Api.friendlyError(err)); return; }
    }
    showToast("Раздел склада недоступен для вашей роли");
    return;
  }

  // 2. Кассы
  if (notice.link_tab === "reports" || notice.kind?.startsWith("cashbook.")) {
    if (!caps.canSeeCashbooks) { showToast("Раздел касс недоступен для вашей роли"); return; }
    let loc = null;
    if (state.live && entityId) { try { loc = await Api.getCashbookEntryLocation(entityId); } catch {} }
    if (loc && loc.cashbook_code) {
      state.selectedCashId = entityId;
      await setCashbookPeriod({ branch: loc.cashbook_code, year: loc.year, month: loc.month });
      state.tab = "reports"; renderAll();
      requestAnimationFrame(() => highlightEntity(entityId));
      return;
    }
    state.tab = "reports"; renderAll();
    if (entityId) highlightEntity(entityId);
    return;
  }

  // 3. Межскладские перемещения
  if (notice.link_tab === "moves" || ["transfer.planned", "transfer.sent", "transfer.received"].includes(notice.kind)) {
    if (!caps.canSeeMoves) { showToast("Раздел перемещений недоступен для вашей роли"); return; }
    if (state.live && window.AlmalyOps) await window.AlmalyOps.syncMovesLive();
    state.tab = "moves";
    if (entityId && window.AlmalyOps) window.AlmalyOps.selectMove(entityId);
    renderAll();
    requestAnimationFrame(() => highlightEntity(entityId));
    return;
  }

  // 4. Доставка и рейсы
  if (notice.link_tab === "delivery" || notice.kind?.startsWith("transfer.")) {
    if (caps.isPureCourier) {
      state.tab = "courier";
      if (entityId) window.AlmalyViews?.selectShipment(entityId);
      renderAll(); requestAnimationFrame(() => highlightEntity(entityId));
      return;
    }
    const targetTab = caps.tabs.includes("orders") ? "orders" : caps.tabs.includes("map") ? "map" : null;
    if (!targetTab) { showToast("Раздел доставки недоступен для вашей роли"); return; }
    let ord = entityId ? state.orders.find(o => o.shipmentId === entityId || o.id === entityId || o.shipments.some(s => s.id === entityId)) : null;
    if (!ord && state.live && entityId) {
      try {
        const sh = await Api.getShipment(entityId);
        await syncFromLiveApi({ silent: true });
        ord = state.orders.find(o => o.id === sh.order_id || o.shipments.some(s => s.id === entityId));
      } catch (err) { showToast(Api.friendlyError(err)); return; }
    }
    state.tab = targetTab; renderAll();
    if (ord) { openOrder(ord.id); requestAnimationFrame(() => highlightEntity(entityId || ord.id)); }
    return;
  }

  // 5. Передача сделки координатору
  if (notice.link_tab === "dash" || notice.kind === "handoff.sent") {
    const targetTab = caps.tabs.includes("dash") ? "dash" : caps.tabs.includes("deals") ? "deals" : null;
    if (!targetTab) { showToast("Раздел недоступен для вашей роли"); return; }
    state.tab = targetTab;
    if (window.AlmalyViews) { window.AlmalyViews._coordTouched = true; window.AlmalyViews.coordQueue = "handoffs_new"; }
    renderAll(); requestAnimationFrame(() => highlightEntity(entityId));
    return;
  }

  // 6. Поручения (включая task.edited!)
  if (notice.link_tab === "tasks" || notice.kind?.startsWith("task.")) {
    state.taskFilter = "all";
    if (entityId) {
      state.selectedTaskId = entityId;
      if (state.live) await loadTaskDetail(entityId, { force: true });
    }
    state.tab = "tasks"; renderAll();
    requestAnimationFrame(() => highlightEntity(entityId));
    return;
  }
}

/* ==================== ОБЩИЙ РЕНДЕР И ИНИЦИАЛИЗАЦИЯ ==================== */
function renderAll() {
  renderNav();
  if (state.mode === "unauth") return;
  const caps = getCaps();
  if (caps.tabs.includes("dash")) renderDash();
  if (caps.tabs.includes("warehouse")) window.AlmalyViews?.renderWarehouse();
  if (caps.tabs.includes("courier")) window.AlmalyViews?.renderCourier();
  if (caps.canSeeCashbooks) renderReports();
  if (caps.canSeeOrders) renderOrders();
  if (caps.canSeeDeals) renderDeals();
  if (caps.canSeeMap) renderMap();
  renderTasks();
  if (caps.canSeeStaff) renderStaff();
  if (caps.canSeeMoves) window.AlmalyOps?.renderMoves();
  if (caps.canSeeAnalytics) window.AlmalyOps?.renderAnalytics();
  window.AlmalyNotifications?.renderBell();
}

window.AlmalyViews?.init({
  isLive: () => state.live,
  getMe: () => state.me,
  getCaps,
  getWarehouses: () => state.warehouses,
  getStaff: () => state.staff,
  getClients: () => state.clients,
  getRawOrders: () => state.rawOrders,
  getRawDocs: () => state.rawDocs,
  getRawJobs: () => state.rawJobs,
  getRawShipments: () => state.rawShipments,
  getRawTransfers: () => state.rawTransfers,
  syncLive: opts => syncFromLiveApi(opts),
  toast: showToast,
});

window.AlmalyOps?.init({
  isLive: () => state.live,
  getMe: () => state.me,
  getCaps,
  getRoleInfo: () => {
    const p = getEffectiveProfile();
    const isWh = p.roles.includes("warehouse");
    return { isWh, warehouseScope: !state.live && isWh ? (p.warehouses[0] || null) : null };
  },
  getWarehouses: () => state.warehouses,
  getStaff: () => state.staff,
  getClients: () => state.clients,
  getTasks: () => state.tasks,
  onUnauthorized: handleUnauthorized,
  renderAll, renderDeals, renderTasks, toast: showToast,
});

window.AlmalyNotifications?.init({
  isLive: () => state.live,
  getRole: () => getEffectiveProfile().roles[0] || "director",
  navigate: navigateFromNotification,
  navigateToFallback: () => { const caps = getCaps(); state.tab = caps.tabs[0] || "tasks"; renderAll(); },
  onUnauthorized: handleUnauthorized,
  onExternalLogout: () => {
    Api.configure({ token: "", mode: "live" });
    resetAllSessionState("unauth"); renderNav(); openLoginScreen();
  },
  openLogin: openLoginScreen,
  toast: showToast,
  onUpdateAccountModal: renderAccountModal,
});

document.getElementById("brandReplayBtn").onclick = () => playSplash(900);
document.getElementById("sideAccountBtn").onclick = openAccountModal;
document.getElementById("mobAccountBtn").onclick = openAccountModal;
document.addEventListener("keydown", e => { if (e.key === "Escape") { closeSheet(); closeModal(); } });

playSplash(700);
if (Api.mode === "live" && Api.token) syncFromLiveApi();

else { renderNav(); openLoginScreen(); }
