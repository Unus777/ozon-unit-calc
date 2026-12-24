/* Руководство · данные только из CRM, переходы по UUID штатных карточек. */
(() => {
  'use strict';
  const base = '/api/company/managers';
  const tabs = {
    clients: ['Клиенты', 'Название, адрес или телефон', 'Клиенты ещё не закреплены за менеджером'],
    deals: ['Сделки', 'Клиент, этап или следующий шаг', 'У менеджера пока нет сделок'],
    orders: ['Заказы', 'Заказ, накладная или клиент', 'Связанных заказов пока нет'],
    delivery: ['Доставка', 'Клиент, номер заказа или накладная', 'Совпадений с дилерскими заказами нет'],
    activity: ['Действия', 'Клиент, заказ или комментарий', 'У менеджера пока нет записей в журнале']
  };
  const events = {
    'client.created':'Добавил клиента', 'client.updated':'Обновил клиента', 'client.merged':'Объединил клиентов',
    'client.comment':'Добавил комментарий к клиенту', 'contact.created':'Добавил контакт',
    'contact.updated':'Изменил контакт', 'contact.deleted':'Удалил контакт', archived:'Перенёс в архив',
    'deal.created':'Добавил сделку', 'deal.updated':'Обновил сделку', 'handoff.sent':'Передал координатору',
    'handoff.accepted':'Принял сделку', 'order.created':'Создал заказ', 'order.comment':'Прокомментировал заказ',
    'payment.recorded':'Внёс оплату', 'payment.synchronized':'Сверил оплату', 'document.added':'Добавил накладную',
    'warehouse.created':'Передал на склад', 'shipment.created':'Создал доставку',
    'shipment.updated':'Обновил доставку', 'shipment.assigned':'Назначил курьера',
    'task.created':'Поставил задачу', 'task.edited':'Изменил задачу', 'task.accepted':'Принял задачу',
    'task.working':'Начал работу', 'task.review':'Отправил на согласование',
    'task.done':'Завершил задачу', 'task.cancelled':'Отменил задачу', 'task.delay':'Сообщил о задержке'
  };
  const states = {open:'Открыт',closed:'Закрыт',cancelled:'Отменён'};
  const payments = {paid:'Оплачен',unpaid:'Не оплачен',unknown:'Оплата не указана',partial:'Частичная оплата',refunded:'Возврат'};
  const arrow = '<svg aria-hidden="true" class="ic m20-next" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
  const host = () => document.getElementById('pane-managers');
  const lead = () => state.live && state.me?.id && getCaps().isLead;
  const stamp = () => Api.getSessionEpoch() + ':' + state.me?.id;
  const join = (...items) => items.filter(Boolean).join(' · ');
  const date = value => value ? new Date(value).toLocaleString('ru-RU', {
    day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
  }) : '';
  const money = n => n == null ? 'Сумма не указана' : fmtRub(Number(n));
  const size = 40;
  let id, tab = 'clients', query = '', offset = 0, summary, request, timer;

  function totals(force = false) {
    // Reuse a single request while the native client pane changes selection.
    const owner = stamp();
    if (!force && summary?.owner === owner && summary.clients === state.clients) return summary;
    const fresh = {owner, clients:state.clients, rows:Api.req('GET', base)};
    summary = fresh;
    return fresh;
  }
  function cards(rows, compact = false) {
    return rows.map(m => {
      const current = !compact && id === m.id;
      const stats = ['clients','deals','orders'].map(key =>
        '<span>' + tabs[key][0] + '<b>' + esc(m[key]) + '</b></span>').join('');
      const last = m.last_action ? 'Последнее действие · ' + date(m.last_action) : 'Действий пока нет';
      return '<button type="button" class="m20-person" data-m-user="' + esc(m.id) + '" data-code="' + esc(m.code) + '"' +
        (compact ? '' : ' aria-pressed="' + current + '"') + '>' +
        '<span class="m20-avatar">' + esc(m.name.charAt(0)) + '</span><span class="m20-name"><b>' +
        esc(m.name) + '</b><small class="m20-total">Клиенты · ' + esc(m.clients) + '</small>' +
        (compact ? '' : '<small class="m20-last">' + esc(last) + '</small>') +
        (m.active ? '' : '<small>Доступ отключён</small>') + '</span>' + arrow +
        (compact ? '' : '<span class="m20-stats">' + stats + '</span>') + '</button>';
    }).join('');
  }
  function row(item) {
    let kind = tab, key = item.id, main, sub, extra, detail;
    if (tab === 'clients') {
      main = item.name;
      sub = join(item.contact_person, item.phone, item.city || item.address) || item.kind;
      extra = 'Сделки · ' + item.deals + '    Заказы · ' + item.orders;
      detail = item.next_contact_at ? 'Связаться ' + date(item.next_contact_at) : '';
    } else if (tab === 'deals') {
      main = item.client;
      sub = join(item.requirement, item.next_step);
      extra = item.stage;
      detail = join(money(item.amount_rub), date(item.next_contact_at));
    } else if (tab === 'orders') {
      main = join('№ ' + item.number, item.client);
      sub = join(item.invoice, item.channel, date(item.created_at));
      extra = money(item.total_rub);
      detail = join(states[item.state] || item.state, payments[item.payment_state] || item.payment_state);
    } else {
      main = events[item.event_type] || item.event_type;
      sub = join(item.client, item.number && '№ ' + item.number, item.task, item.comment);
      extra = date(item.occurred_at);
      kind = item.order_id ? 'orders' : item.deal_id ? 'deals' : 'clients';
      key = item.order_id || item.deal_id || item.client_id;
    }
    const body = '<span><b>' + esc(main) + '</b><small>' + esc(sub) + '</small></span>' +
      '<span class="m20-side"><b>' + esc(extra) + '</b><small>' + esc(detail) + '</small></span>';
    if (!key) return '<div class="m20-row">' + body + '</div>';
    // The native list otherwise defaults to its first client on a stale key.
    const attrs = !state[kind]?.some(record => record.id === key) ? 'data-m-missing' :
      kind === 'orders' ? 'data-m-order="' + esc(key) + '"' :
      'data-related="' + kind + '" data-key="' + esc(key) + '"';
    return '<button type="button" class="m20-row" ' + attrs + '>' + body + arrow + '</button>';
  }
  function failed(error) {
    return '<div class="m20-empty">' + esc(Api.friendlyError(error)) +
      ' <button type="button" class="btn ghost sm" data-m-retry>Повторить</button></div>';
  }
  function stop() {
    clearTimeout(timer);
    request?.abort();
  }
  function deliveryCount(manager, data) {
    if (!lead() || id !== manager || !host()?.isConnected) return;
    const target = host().querySelector('[data-m-tab="delivery"] small');
    if (!target) return;
    target.textContent = String(data.candidates + data.confirmed);
    target.title = 'На сверке · '+data.candidates+' / Подтверждено · '+data.confirmed;
  }

  function deliveryRows(data) {
    const term = query.trim().toLowerCase();
    const rows = data.items.filter(r => join(r.client,r.number,r.cb,r.status).toLowerCase().includes(term));
    const header = '<div class="m20-summary">Подтверждено · ' + esc(data.confirmed) +
      ' &nbsp; На сверке · ' + esc(data.candidates) +
      '<small>Телефон совпал с контактом клиента. Откройте заказ и сверьте данные перед привязкой. Связь сохраняется только в CRM.</small></div>';
    return header + (rows.map(r => '<div class="m20-delivery"><button class="m20-row" data-delivery-id="' + esc(r.id) +
      '"><span><b>' + esc(join('№ '+r.number,r.client)) + '</b><small>' + esc(join(r.cb,r.status,r.day)) +
      '</small></span><span class="m20-side">'+(r.confirmed?'Связан':'На сверке')+'</span>' + arrow +
      '</button><button class="btn sm '+(r.confirmed?'ghost':'pri')+'" data-link-order="'+esc(r.id)+'" data-link-client="'+
      esc(r.client_id)+'" data-unlink="'+Number(r.confirmed)+'">'+(r.confirmed?'Отвязать':'Связать')+'</button></div>').join('') ||
      '<div class="m20-empty">'+(term?'Совпадений по запросу нет':tabs.delivery[2])+'</div>');
  }

  async function linkDelivery(btn) {
    const {linkOrder,linkClient,unlink} = btn.dataset;
    const remove = unlink === '1', owner = stamp(), manager = id;
    const title = btn.closest('.m20-delivery').querySelector('b').textContent;
    if(!window.confirm((remove?'Отменить связь в CRM?':'Подтвердить клиента заказа в CRM?')+'\n'+title))return;
    btn.disabled = true;
    try {
      const url = '/api/company/delivery-links/'+encodeURIComponent(linkOrder);
      if(remove)await Api.req('DELETE',url+'?client_id='+encodeURIComponent(linkClient));
      else await Api.req('PUT',url+'?manager_id='+encodeURIComponent(manager),{client_id:linkClient});
      summary?.deliveries?.delete(manager);
      if(owner===stamp())showToast(remove?'Связь отменена':'Клиент заказа подтверждён');
    }catch(e){
      if(owner===stamp())showToast(e.status===409?'Данные изменились. Проверьте заказ ещё раз.':Api.friendlyError(e));
    }finally{
      if(owner===stamp()&&manager===id&&tab==='delivery'&&lead())loadRows();
    }
  }

  async function loadRows(delay = 0) {
    stop();
    const out = host()?.querySelector('.m20-content');
    if (!out || !lead() || state.tab !== 'managers') return;
    if (delay) {
      timer = setTimeout(loadRows, delay);
      return;
    }
    const owner = stamp();
    const {signal} = request = new AbortController();
    const current = () => !signal.aborted && out.isConnected && owner === stamp() && lead();
    out.setAttribute('aria-busy','true');
    try {
      if(tab==='delivery'){
        const data = await Api.req('GET','/api/company/manager-deliveries/'+id,null,{signal});
        if(current()){ deliveryCount(id,data); out.innerHTML=deliveryRows(data); }
        return;
      }
      const params = new URLSearchParams({tab, q:query.trim(), offset, limit:size});
      const data = await Api.req('GET', base + '/' + id + '?' + params, null, {signal});
      if (!current()) return;
      if (!data.items.length && offset) {
        offset = Math.max(0, Math.ceil(data.total / size) - 1) * size;
        return loadRows();
      }
      const text = query.trim() ? 'По вашему запросу ничего не найдено' : tabs[tab][2];
      const range = (offset + 1) + '–' + (offset + data.items.length) + ' из ' + data.total;
      out.innerHTML = data.items.length ? data.items.map(row).join('') +
        '<div class="m20-pages"><span>' + esc(range) + '</span>' +
        (data.total > size ? '<button class="btn ghost sm" data-m-page="-1"' + (offset ? '' : ' disabled') +
          '>Назад</button><button class="btn ghost sm" data-m-page="1"' +
          (offset + size < data.total ? '' : ' disabled') + '>Далее</button>' : '') + '</div>' :
        '<div class="m20-empty">' + text + '</div>';
    } catch (error) {
      if (current()) out.innerHTML = failed(error);
    } finally {
      if (current()) out.removeAttribute('aria-busy');
    }
  }

  function choose(manager, section) {
    id = manager;
    tab = section;
    query = '';
    offset = 0;
  }
  function paint(rows) {
    const pane = host();
    if (!rows.length) {
      pane.innerHTML = '<div class="m20-empty">Нет подключённых менеджеров продаж</div>';
      return;
    }
    if (!rows.some(m => m.id === id)) choose(rows[0].id, 'clients');
    const manager = rows.find(m => m.id === id);
    if (!pane.querySelector('.m20-content')) {
      pane.innerHTML = '<div class="m20-cards"></div><section class="m20-panel">' +
        '<div class="m20-tools"><div class="m20-tabs"></div><div class="search">' +
        '<svg class="ic s" aria-hidden="true" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m17 17 5 5"/></svg>' +
        '<input type="search" maxlength="120" autocomplete="off"></div></div>' +
        '<div class="m20-content"></div></section>';
      const input = pane.querySelector('input');
      input.oninput = () => { query = input.value; offset = 0; loadRows(220); };
    }
    const input = pane.querySelector('input');
    const preserve = input.value === query && input.placeholder === tabs[tab][1] &&
      pane.querySelector('.m20-person[aria-pressed="true"]')?.dataset.mUser === id;
    if (input.value !== query) input.value = query;
    input.placeholder = tabs[tab][1];
    input.setAttribute('aria-label', input.placeholder);
    pane.querySelector('.m20-cards').innerHTML = cards(rows);
    pane.querySelector('.m20-tabs').innerHTML = Object.keys(tabs).map(key =>
      '<button data-m-tab="' + key + '" aria-pressed="' + (key === tab) + '">' +
      tabs[key][0] + '<small>' + (key==='delivery'?'':esc(manager[key])) + '</small></button>').join('');
    if(tab!=='delivery'){
      const owner = stamp();
      const view = summary;
      if (!view.deliveries) view.deliveries = new Map();
      if (!view.deliveries.has(manager.id)) {
        view.deliveries.set(manager.id,Api.req('GET','/api/company/manager-deliveries/'+manager.id));
      }
      view.deliveries.get(manager.id).then(data=>{
        if(summary===view && stamp()===owner && tab!=='delivery') deliveryCount(manager.id,data);
      }).catch(()=>view.deliveries.delete(manager.id));
    }
    if (!preserve) pane.querySelector('.m20-content').innerHTML = '<div class="m20-empty">Загружаем…</div>';
    pane.onclick = e => {
      const btn = e.target.closest('button');
      if (!btn || !lead()) return;
      if (btn.hasAttribute('data-m-retry')) return window.renderManagers020();
      if (btn.hasAttribute('data-m-missing')) return showToast('Карточка недоступна. Обновите данные.');
      if(btn.dataset.linkOrder)return linkDelivery(btn);
      if(btn.dataset.deliveryId)return window.openFeedOrder020(btn.dataset.deliveryId);
      const {mUser,mTab,mPage,mOrder} = btn.dataset;
      if (mOrder) {
        if (state.orders.some(o => o.id === mOrder)) window.companyOpenOrder(mOrder);
        else showToast('Заказ отсутствует в текущей загрузке. Обновите данные.');
      } else if (mPage) {
        offset += size * Number(mPage);
        loadRows();
        pane.querySelector('.m20-tools').scrollIntoView({block:'nearest'});
      } else if (mUser || mTab) {
        choose(mUser || id, mTab || 'clients');
        paint(rows);
        pane.querySelector(mUser ? '.m20-person[aria-pressed="true"]' : '.m20-tabs [aria-pressed="true"]')
          ?.focus({preventScroll:true});
      }
    };
    loadRows();
  }
  window.renderManagers020 = async () => {
    const pane = host();
    if (!pane || !lead() || state.tab !== 'managers') return;
    const view = totals(true);
    const current = () => summary === view && view.owner === stamp() && lead() && state.tab === 'managers';
    if (!pane.childElementCount) pane.innerHTML = '<div class="m20-empty">Загружаем менеджеров…</div>';
    try {
      const rows = await view.rows;
      if (current()) paint(rows);
    } catch (error) {
      if (!current()) return;
      pane.innerHTML = failed(error);
      pane.onclick = () => window.renderManagers020();
      summary = null;
    }
  };
  const renderClients = renderDeals;
  renderDeals = () => {
    renderClients();
    if (!lead() || state.tab !== 'deals' || state.dealsMode !== 'clients') return;
    const pane = document.getElementById('pane-deals');
    if (!pane) return;
    const strip = document.createElement('div');
    strip.className = 'm20-cards m20-strip';
    pane.prepend(strip);
    const view = totals();
    view.rows.then(rows => {
      if (!strip.isConnected || view.owner !== stamp() || !lead()) return;
      strip.innerHTML = cards(rows, true);
      strip.onclick = e => {
        const card = e.target.closest('[data-m-user]');
        if (!card || !lead()) return;
        choose(card.dataset.mUser, 'clients');
        window.companyNavigate('managers');
      };
    }).catch(() => {
      if (summary === view) summary = null;
      strip.remove();
    });
  };
  const clearSession = resetAllSessionState;
  resetAllSessionState = (...args) => {
    stop();
    choose(null, 'clients');
    summary = null;
    const pane = host();
    if (pane) { pane.onclick = null; pane.replaceChildren(); }
    document.querySelector('.m20-strip')?.remove();
    return clearSession(...args);
  };
})();
