/* ==========================================================================
   api.js — Клиент FastAPI бэкенда almaly-crm (строго по docs/api-contract.md
   и api/models.py, миграции 001–009)
   • Изоляция сессий и отмена незавершённых запросов через AbortController
   • Единый перевод технических ошибок FastAPI в понятные русские сообщения
   • Генерация UUID для idempotency_key
   ========================================================================== */
(function () {
  function genUuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }

  const ERROR_MAP = {
    // Auth & Staff
    invalid_credentials: "Неверный логин или пароль",
    account_inactive: "Учётная запись отключена — обратитесь к руководителю",
    password_change_required: "Требуется обязательная смена пароля",
    weak_password: "Пароль слишком простой — минимум 12 символов",
    invalid_password: "Неверный текущий пароль",
    wrong_password: "Неверный текущий пароль",
    password_unchanged: "Новый пароль должен отличаться от текущего",
    duplicate_login: "Сотрудник с таким логином уже существует",
    last_director: "Нельзя отключить последнего активного директора",
    too_many_attempts: "Слишком много попыток входа — повторите позже",
    role_forbidden: "Недостаточно прав для этого действия",
    owner_required: "Недостаточно прав — карточка закреплена за другим менеджером",
    forbidden: "Недостаточно прав для этого действия",
    not_found: "Запись не найдена или недоступна",
    resource_not_found: "Запись не найдена или недоступна",

    // Orders, Warehouse & Delivery
    warehouse_dispatch_required: "Склад ещё не подтвердил отгрузку",
    invalid_transition: "Недопустимый переход статуса",
    invalid_state: "Недопустимое состояние записи",
    shipment_closed: "Нельзя редактировать завершённый или отменённый рейс",
    shipment_not_planned: "Действие доступно только для запланированного рейса",
    courier_locked: "Курьер зафиксирован вручную",
    invalid_coordinator: "Выбранный сотрудник не является координатором",
    invalid_courier: "Выбранный сотрудник не является курьером",
    invalid_assignee: "Выбранный сотрудник не найден, отключён или не привязан к этому складу",
    invalid_manager: "Выбранный менеджер не найден или отключён",
    invalid_warehouse: "Склад не найден",
    same_warehouse: "Склад отправки и склад приёмки должны различаться",
    origin_warehouse_required: "Подтвердить отправку может только склад-отправитель",
    destination_warehouse_required: "Подтвердить приёмку может только склад-получатель",
    quantity_unavailable: "Указанное количество превышает доступный остаток по заказу",
    packing_document_required: "Требуется упаковочный лист 1С (PDF)",
    transfer_pending: "По этому рейсу уже есть активный запрос на передачу",
    already_accepted: "Передача уже принята в работу",

    // Cashbooks & Linked Payments (009)
    month_closed: "Месяц закрыт для редактирования",
    fix_not_approved: "Сначала запросите разрешение директора на исправление",
    correction_approval_required: "Сначала запросите разрешение директора на исправление",
    correction_in_progress: "Запрос на исправление уже отправлен директору",
    no_pending_request: "Нет активного запроса на исправление",
    already_requested: "Запрос на исправление уже отправлен",
    empty_update: "Нет изменений для сохранения",
    invalid_cashbook_entry: "Проверьте корректность полей кассовой операции",
    payment_key_conflict: "Конфликт ключа операции — параметры отличаются от исходного платежа",
    payment_order_locked: "Нельзя сменить привязанный заказ у уже проведённого кассового платежа",
    payment_exceeds_total: "Сумма оплаты превышает неоплаченный остаток по заказу",
    payment_key_required_with_flag: "Для связанной оплаты заказа требуется ключ идемпотентности",
    order_sale_required: "Связанная оплата заказа доступна только для прихода «Продажа» с указанным способом оплаты",

    // Clients & Tasks (008–009)
    client_conflict: "Конфликт реквизитов клиента (ИНН в карточке и реквизитах должен совпадать)",
    client_archived: "Клиент находится в архиве",
    merge_conflict: "Невозможно объединить: различаются тип клиента или ИНН",
    same_client: "Выберите другую карточку для объединения",
    unfinished_steps: "Сначала отметьте все шаги чек-листа",
    review_required: "Сначала отправьте поручение на согласование",
    task_closed: "Нельзя редактировать выполненное или отменённое поручение",
    invalid_task_edit: "Укажите корректные поля для изменения поручения",
    schedule_requires_due: "Для повторяющегося поручения обязательно укажите срок с часовым поясом",
    under_review: "Поручение на согласовании — изменение шагов временно заблокировано",
    step_not_found: "Шаг чек-листа не найден",

    // Files, Reports & Push
    hash_mismatch: "Контрольная сумма файла SHA-256 не совпала",
    document_mismatch: "Файл PDF не совпадает с SHA-256 версии документа",
    file_too_large: "Файл превышает допустимый размер (8 МБ)",
    too_large: "Файл превышает допустимый размер (8 МБ)",
    unsupported_media_type: "Допустимы только файлы PDF, JPEG и PNG",
    unsupported_type: "Допустимы только файлы PDF, JPEG и PNG",
    invalid_signature: "Содержимое файла повреждено или не соответствует формату",
    invalid_period: "Дата начала периода не может быть позже даты окончания",
    subscription_in_use: "Устройство привязано к другому сотруднику — обновляем подписку",
    subscription_limit: "Достигнут лимит (20 устройств на сотрудника)",
    push_test_rate_limit: "Тестовое уведомление можно отправлять не чаще раза в 10 секунд",
  };

  function friendlyError(err) {
    if (!err) return "Неизвестная ошибка";
    if (err.name === "AbortError") return "Запрос отменён";
    const code = String(err.code || err.message || "").trim();
    if (ERROR_MAP[code]) return ERROR_MAP[code];
    if (err.status === 401) return "Сессия истекла — войдите заново";
    if (err.status === 403) {
      if (code === "password_change_required") return ERROR_MAP.password_change_required;
      return "Недостаточно прав для этого действия";
    }
    if (err.status === 404) return "Запись не найдена или недоступна";
    if (err.status === 409) return ERROR_MAP[code] || "Конфликт состояния записи — обновите данные";
    if (err.status === 413) return "Файл превышает допустимый размер (8 МБ)";
    if (err.status === 415) return "Неподдерживаемый формат файла (допустимы PDF, JPEG, PNG)";
    if (err.status === 422) return ERROR_MAP[code] || "Проверьте корректность заполненных полей";
    if (err.status === 429) return ERROR_MAP[code] || "Слишком много запросов — повторите чуть позже";
    if (err.status >= 500) return "Временная ошибка сервера — повторите позже";
    if (/Failed to fetch|NetworkError|Load failed|fetch/i.test(code)) {
      return "Нет связи с сервером — проверьте подключение";
    }
    if (/[А-Яа-яЁё]/.test(code) && code.length < 180) return code;
    return "Ошибка при выполнении запроса — попробуйте ещё раз";
  }

  let activeControllers = new Set();
  let sessionEpoch = 0;

  function makeSignal(externalSignal) {
    const ctrl = new AbortController();
    activeControllers.add(ctrl);
    if (externalSignal) {
      if (externalSignal.aborted) ctrl.abort();
      else externalSignal.addEventListener("abort", () => ctrl.abort(), { once: true });
    }
    return { ctrl, cleanup: () => activeControllers.delete(ctrl) };
  }

  const Api = {
    baseUrl: '', token: '', mode: 'live', lastError: null,
    cashbookApiAvailable: false,
    friendlyError,
    uuid: genUuid,

    getSessionEpoch() { return sessionEpoch; },

    abortAll() {
      sessionEpoch++;
      for (const c of activeControllers) {
        try { c.abort(); } catch {}
      }
      activeControllers.clear();
      return sessionEpoch;
    },

    req: demo.read,
    me() { return this.req("GET", "/api/auth/me"); },
    listAdminStaff() { return this.req("GET", "/api/admin/staff"); },
    createAdminStaff(body) { return this.req("POST", "/api/admin/staff", body); },
    patchAdminStaff(id, body) { return this.req("PATCH", `/api/admin/staff/${encodeURIComponent(id)}`, body); },
    staff(role, extra = {}, permitted = null) {
      if (role) {
        return this.req("GET", `/api/staff${qs({ role, ...extra })}`)
          .then(rows => Array.isArray(rows) ? rows.map(s => ({ ...s, roles: Array.isArray(s.roles) ? s.roles : [role] })) : []);
      }
      const roles = permitted || ["director", "operations", "sales", "coordinator", "warehouse", "courier"];
      return Promise.all(roles.map(r =>
        this.req("GET", `/api/staff?role=${r}`)
          .then(rows => Array.isArray(rows) ? rows.map(s => ({ ...s, _r: r })) : [])
          .catch(() => [])
      )).then(groups => {
        const seen = new Map();
        groups.flat().forEach(s => {
          if (!s?.id) return;
          if (!seen.has(s.id)) seen.set(s.id, { id: s.id, display_name: s.display_name, roles: [] });
          const entry = seen.get(s.id);
          if (s._r && !entry.roles.includes(s._r)) entry.roles.push(s._r);
        });
        return [...seen.values()];
      });
    },
    warehouses() { return this.req("GET", "/api/warehouses"); },

    // --- Read collections & Details (001–009) ---
    listClients(params = {}) { return this.req("GET", "/api/clients" + qs(params)); },
    getClient(id) { return this.req("GET", `/api/clients/${encodeURIComponent(id)}`); },
    listDeals(params = {}) { return this.req("GET", "/api/deals" + qs(params)); },
    getDeal(id) { return this.req("GET", `/api/deals/${encodeURIComponent(id)}`); },
    listOrders(params = {}) { return this.req("GET", "/api/orders" + qs(params)); },
    getOrder(id) { return this.req("GET", `/api/orders/${encodeURIComponent(id)}`); },
    listDocuments(params = {}) { return this.req("GET", "/api/documents" + qs(params)); },
    listPayments(params = {}) { return this.req("GET", "/api/payments" + qs(params)); },
    listWarehouseJobs(params = {}) { return this.req("GET", "/api/warehouse-jobs" + qs(params)); },
    getWarehouseJob(id) { return this.req("GET", `/api/warehouse-jobs/${encodeURIComponent(id)}`); },
    listShipments(params = {}) { return this.req("GET", "/api/shipments" + qs(params)); },
    getShipment(id) { return this.req("GET", `/api/shipments/${encodeURIComponent(id)}`); },
    listTransferRequests(params = {}) { return this.req("GET", "/api/transfer-requests" + qs(params)); },
    listTasks(params = {}) { return this.req("GET", "/api/tasks" + qs(params)); },
    getTask(id) { return this.req("GET", `/api/tasks/${encodeURIComponent(id)}`); },
    listActivity(params = {}) { return this.req("GET", "/api/activity" + qs(params)); },

    // --- Clients & Contacts & History & Summary (009) ---
    createClient(body) { return this.req("POST", "/api/clients", body); },
    patchClient(id, body) { return this.req("PATCH", `/api/clients/${encodeURIComponent(id)}`, body); },
    archiveClient(id) { return this.req("DELETE", `/api/clients/${encodeURIComponent(id)}`); },
    listClientContacts(clientId) {
      return this.req("GET", `/api/clients/${encodeURIComponent(clientId)}/contacts`);
    },
    addClientContact(clientId, body) {
      return this.req("POST", `/api/clients/${encodeURIComponent(clientId)}/contacts`, body);
    },
    patchClientContact(clientId, contactId, body) {
      return this.req("PATCH", `/api/clients/${encodeURIComponent(clientId)}/contacts/${encodeURIComponent(contactId)}`, body);
    },
    deleteClientContact(clientId, contactId) {
      return this.req("DELETE", `/api/clients/${encodeURIComponent(clientId)}/contacts/${encodeURIComponent(contactId)}`);
    },
    listClientHistory(clientId, params = {}) {
      return this.req("GET", `/api/clients/${encodeURIComponent(clientId)}/history${qs(params)}`);
    },
    addClientComment(clientId, comment) {
      return this.req("POST", `/api/clients/${encodeURIComponent(clientId)}/comments`, { comment });
    },
    getClientSummary(clientId, { start, end } = {}) {
      return this.req("GET", `/api/clients/${encodeURIComponent(clientId)}/summary${qs({ start, end })}`);
    },

    // --- Deals & Orders ---
    createDeal(body) { return this.req("POST", "/api/deals", body); },
    patchDeal(id, body) { return this.req("PATCH", `/api/deals/${encodeURIComponent(id)}`, body); },
    archiveDeal(id) { return this.req("DELETE", `/api/deals/${encodeURIComponent(id)}`); },
    handoffDeal(id, coordinator_id) {
      return this.req("POST", `/api/deals/${encodeURIComponent(id)}/handoff`, { coordinator_id });
    },
    acceptDeal(id) { return this.req("POST", `/api/deals/${encodeURIComponent(id)}/accept`); },

    createOrder(body) { return this.req("POST", "/api/orders", body); },
    addDocument(orderId, body) { return this.req("POST", `/api/orders/${encodeURIComponent(orderId)}/documents`, body); },
    addPayment(orderId, body) { return this.req("POST", `/api/orders/${encodeURIComponent(orderId)}/payments`, body); },

    createWarehouseJob(orderId, body) {
      return this.req("POST", `/api/orders/${encodeURIComponent(orderId)}/warehouse-jobs`, body);
    },
    patchWarehouseJob(jobId, state, comment) {
      const body = comment ? { state, comment } : { state };
      return this.req("PATCH", `/api/warehouse-jobs/${encodeURIComponent(jobId)}`, body);
    },
    updateWarehouseJob(jobId, body) {
      return this.req("PATCH", `/api/warehouse-jobs/${encodeURIComponent(jobId)}`, body);
    },

    createShipment(orderId, body) {
      return this.req("POST", `/api/orders/${encodeURIComponent(orderId)}/shipments`, body);
    },
    patchShipment(shipmentId, body) {
      return this.req("PATCH", `/api/shipments/${encodeURIComponent(shipmentId)}`, body);
    },
    assignCourier(shipmentId, courier_id, mode = "manual") {
      return this.req("PUT", `/api/shipments/${encodeURIComponent(shipmentId)}/courier`, { courier_id, mode });
    },
    requestTransfer(shipmentId, target_id, reason) {
      return this.req("POST", `/api/shipments/${encodeURIComponent(shipmentId)}/transfer-requests`, { target_id, reason });
    },
    decideTransfer(reqId, state) {
      return this.req("POST", `/api/transfer-requests/${encodeURIComponent(reqId)}/decision`, { state });
    },
    departShipment(shipmentId) { return this.req("POST", `/api/shipments/${encodeURIComponent(shipmentId)}/depart`); },
    receiptShipment(shipmentId, delivered) {
      return this.req("POST", `/api/shipments/${encodeURIComponent(shipmentId)}/receipt`, { delivered });
    },

    createTask(body) { return this.req("POST", "/api/tasks", body); },
    patchTask(id, state) { return this.req("PATCH", `/api/tasks/${encodeURIComponent(id)}`, { state }); },
    editTask(id, body) { return this.req("PATCH", `/api/tasks/${encodeURIComponent(id)}`, body); },

    // --- Migration 004 & 009: Cashbook & Linked Payments ---
    listCashbooks() { return this.req("GET", "/api/cashbooks"); },
    getCashbookSummary(year, month) { return this.req("GET", `/api/cashbooks/summary${qs({ year, month })}`); },
    listCashbookEntries(code, year, month) {
      return this.req("GET", `/api/cashbooks/${encodeURIComponent(code)}/entries${qs({ year, month })}`);
    },
    createCashbookEntry(code, body) {
      return this.req("POST", `/api/cashbooks/${encodeURIComponent(code)}/entries`, body);
    },
    patchCashbookMonth(code, year, month, transfers_electronic) {
      return this.req("PATCH", `/api/cashbooks/${encodeURIComponent(code)}/months/${year}/${month}`, { transfers_electronic });
    },
    requestCashbookCorrection(entryId, reason) {
      return this.req("POST", `/api/cashbook-entries/${encodeURIComponent(entryId)}/correction-request`, { reason });
    },
    decideCashbookCorrection(entryId, approved) {
      return this.req("POST", `/api/cashbook-entries/${encodeURIComponent(entryId)}/correction-decision`, { approved });
    },
    patchCashbookEntry(entryId, body) {
      return this.req("PATCH", `/api/cashbook-entries/${encodeURIComponent(entryId)}`, body);
    },

    // --- Migration 006: Delivery Bridge ---
    getBridgeStatus() { return this.req("GET", "/api/bridge/status"); },
    listBridgeOutbox(status = "pending") { return this.req("GET", `/api/bridge/outbox${qs({ status })}`); },

    // --- Migration 007: Personal Notifications & Web Push ---
    listNotifications({ unread = false, limit = 50, offset = 0 } = {}) {
      return this.req("GET", `/api/notifications${qs({ unread: unread ? "true" : "false", limit, offset })}`);
    },
    markNotificationRead(id) {
      return this.req("POST", `/api/notifications/${encodeURIComponent(id)}/read`);
    },
    getVapidPublicKey() { return this.req("GET", "/api/push/vapid-public-key"); },
    subscribePush(subscriptionJson) { return this.req("POST", "/api/push/subscribe", subscriptionJson); },
    unsubscribePush(endpoint) { return this.req("DELETE", "/api/push/subscribe", { endpoint }); },
    sendTestPush() { return this.req("POST", "/api/push/test"); },

    // --- Migration 008–009: Transfers, Files, History, Assignments, Merge, Reports ---
    getUnreadNotificationCount() { return this.req("GET", "/api/notifications/unread-count"); },
    markAllNotificationsRead() { return this.req("POST", "/api/notifications/read-all"); },
    getCashbookEntryLocation(entryId) {
      return this.req("GET", `/api/cashbook-entries/${encodeURIComponent(entryId)}`);
    },
    listHandoffs(pending = false) {
      return this.req("GET", `/api/handoffs${qs({ pending: pending ? "true" : "false" })}`);
    },
    listWarehouseStaff(warehouse_code) {
      return this.req("GET", `/api/staff${qs({ role: "warehouse", warehouse_code })}`);
    },
    listTransfers({ warehouse_id, pending, limit = 50, offset = 0 } = {}) {
      return this.req("GET", `/api/transfers${qs({ warehouse_id, pending: pending ? "true" : undefined, limit, offset })}`);
    },
    getTransfer(id) { return this.req("GET", `/api/transfers/${encodeURIComponent(id)}`); },
    createTransfer(body) { return this.req("POST", "/api/transfers", body); },
    sendTransfer(id) { return this.req("POST", `/api/transfers/${encodeURIComponent(id)}/send`); },
    receiveTransfer(id) { return this.req("POST", `/api/transfers/${encodeURIComponent(id)}/receive`); },

    listHistory(resource, id) {
      return this.req("GET", `/api/${resource}/${encodeURIComponent(id)}/history`);
    },
    addComment(resource, id, comment) {
      return this.req("POST", `/api/${resource}/${encodeURIComponent(id)}/comments`, { comment });
    },
    listFiles(resource, id) {
      return this.req("GET", `/api/${resource}/${encodeURIComponent(id)}/files`);
    },
    uploadFile: demo.locked, downloadFileBlob: demo.locked,
    toggleTaskStep(taskId, stepId, done) {
      return this.req("PATCH", `/api/tasks/${encodeURIComponent(taskId)}/steps/${encodeURIComponent(stepId)}`, { done });
    },
    reportTaskDelay(taskId, comment) {
      return this.req("POST", `/api/tasks/${encodeURIComponent(taskId)}/delay`, { comment });
    },
    updateTaskState(taskId, state) {
      return this.req("PATCH", `/api/tasks/${encodeURIComponent(taskId)}`, { state });
    },

    findDuplicateClients({ phone, inn } = {}) {
      return this.req("GET", `/api/clients/duplicates${qs({ phone, inn })}`);
    },
    mergeClients(targetId, sourceId) {
      return this.req("POST", `/api/clients/${encodeURIComponent(targetId)}/merge`, { source_id: sourceId, confirm: true });
    },

    getAnalyticsReport(kind, { start, end } = {}) {
      return this.req("GET", `/api/reports/${encodeURIComponent(kind)}${qs({ start, end })}`);
    },
    downloadAnalyticsCsv: demo.locked,
  };

  function qs(params) {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
    if (!entries.length) return "";
    return "?" + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  }

  window.AlmalyApi = Api;
})();
