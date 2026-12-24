/* company_dispatch.py supplies the manager's templates, date grouping,
   archive controls and search. No storage, external calls or delivery writes. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const channel = raw => {
    const s = String(raw || '');
    if (/яндекс|yandex|^ym(?:_|$)/i.test(s)) return 'Яндекс Маркет';
    if (/ozon|озон/i.test(s)) return 'Ozon';
    if (/avito|авито/i.test(s)) return 'Авито';
    if (/dealer|дилер/i.test(s)) return 'Дилеры';
    if (/showroom|шоурум/i.test(s)) return 'Шоурум';
    if (/manual|обычн/i.test(s)) return 'Обычные';
    return s || 'Прочие';
  };
  const labels = {
    delivered: ['green', 'Доставлен'], in_transit: ['indigo', 'В пути'],
    assigned: ['indigo', 'Назначен'], ready: ['amber', 'Готов к выезду'],
    cancelled: ['red', 'Отменён'], partial: ['amber', 'Частично'],
    failed: ['red', 'Не доставлен'], new: ['amber', 'Нужен рейс'],
    unassigned: ['amber', 'Без курьера'], planned: ['', 'Запланирован'],
    issue: ['red', 'Проблема на складе'], transfer: ['amber', 'Запрос передачи'],
    closed: ['', 'Завершён'],
  };
  const warehouseState = {new:'Ждёт сборки', accepted:'Принято', picking:'В сборке',
    packed:'Собрано', issue:'Проблема', shipped:'Отгружено'};
  let tab = 'today', rows = [], allDates = false;

  // Use one card per shipment, including separate shipments on the same order.
  // The synthetic posting number is private to the in-memory dayBuckets index.
  function adapt(order, run, staff, named) {
    const name = String(run?.courierName || '').trim();
    const driver = staff.has(run?.courier_id) ? run.courier_id : named.get(name) || run?.courier_id || name;
    const courier = run?.method === 'pickup' ? 'Самовывоз' :
      run?.method === 'carrier' ? 'Транспортная компания' :
      (driver ? staff.get(driver) || name || 'Курьер' : 'Без курьера');
    const transport = run?.method === 'courier' && driver ? driver :
      run?.method === 'pickup' || run?.method === 'carrier' ? run.method : 'none';
    const jobs = (order.picks || []).filter(j => !run?.warehouse_id || j.warehouse_id === run.warehouse_id);
    const source = channel(order.channel);
    // A marketplace address can have GPS coordinates before a courier trip exists.
    const trip = Boolean(run && !run.marketOnly);
    const otherFinal = order.external && ['closed', 'cancelled'].includes(order.state) &&
      !/^(доставлен|delivered|отмен[её]н|cancelled|cancel)$/i.test(order.rawStatus || order.sourceStatus);
    const state = otherFinal ? 'closed' : order.state === 'cancelled' ? 'cancelled' : trip ? run.state : 'new';
    const needsDriver = state === 'planned' && transport === 'none';
    const schedule = run ? run.scheduled_on : order.scheduledOn;
    const date = schedule || '';
    const address = run?.address || (!run || !order.partial ? order.address : '') || '';
    const cb = run?.number_1c || (!order.partial ? order.cb : order.docs?.[0]?.num);
    const posting = {
      posting_number: run?.id || order.id, order_number: String(order.number),
      status: state === 'cancelled' ? 'cancelled' : state === 'delivered' ? 'delivered' : 'awaiting_packaging',
      customer: {name:[order.client, run?.recipient].filter(Boolean).join(' '), phone:run?.phone || order.phone},
      products: [{name:order.itemsSummary}]
    };
    const delivery = {date, cb, address, courier, packs:run?.packs_text, comment:[order.salesManager, source].filter(Boolean).join(' ')};
    return {posting, delivery, order, run, trip, source, transport, jobs, state, needsDriver};
  }

  function options(el, title, values) {
    const picked = el.value;
    el.replaceChildren(new Option(title, ''));
    for (const [id, label] of values) el.add(new Option(label, id));
    if (values.has(picked)) el.value = picked;
  }

  function renderCard([, index, info]) {
    const {order, run, trip, delivery, jobs, state, source, needsDriver} = rows[index];
    const transfer = order.shipments?.find(s => s.id === run?.id)?.pendingTransfer;
    const marker = state !== 'planned' ? state : jobs.some(j => j.state === 'issue') ? 'issue' :
      transfer ? 'transfer' : needsDriver ? 'unassigned' : 'planned';
    const [tone, label] = labels[marker] || labels.planned;
    const date = delivery.date;
    const when = [date ? date === todayIso() ? 'Сегодня' : isoToRu(date) : 'Без даты',
      run?.delivery_window].filter(Boolean).join(' · ');
    const status = order.external && order.sourceStatus || label;
    const pill = `<span class="o-pill ${info.late ? 'red' : tone}">${info.late ? 'Просрочен · ' : ''}${e(status)}</span>`;
    const srcClass = source === 'Яндекс Маркет' ? 's-ym' : source === 'Дилеры' ? 's-dl' : source === 'Авито' ? 's-remi' : '';
    const meta = `<span class="src-b ${srcClass}">${e(source)}</span>
      <span class="o-cb">№ ${e(order.number)}</span>
      <span class="o-cb ${delivery.cb ? '' : 'need'}">${e(delivery.cb || 'Без ЦБ')}</span>`;
    const cargo = [delivery.packs || (!order.partial && order.packs > 0 ? order.packs+' уп.' : ''),
      Number(run?.m2) > 0 && !/м[²2]/i.test(delivery.packs) ? Number(run.m2).toLocaleString('ru-RU')+' м²' : '',
      Number(run?.weight_kg) > 0 && !/кг/i.test(delivery.packs) ? Number(run.weight_kg).toLocaleString('ru-RU')+' кг' : '']
      .filter(Boolean).join(' · ');
    const wh = jobs.map(j => (j.whName || j.wh || 'Склад') + ' · ' + (warehouseState[j.state] || j.state)).join(', ');
    const location = delivery.address !== '—' ? delivery.address : '';
    const parties = [order.client, run?.recipient].filter((x,i,a) => x && a.indexOf(x) === i).join(' · ');
    return `<article class="o-card st-${info.kind}${info.late ? ' late' : ''}" data-card="${index}" role="button" tabindex="0">
      ${cardHeader(when, !date, pill, location || (run?.method === 'pickup' ? 'Самовывоз' : ''), meta)}
      <div class="dispatch-recipient">${e(parties)}</div>
      <div class="o-meta">${cargo ? `<span>${ic('box','s')}${e(cargo)}</span>` : ''}
      ${wh ? `<span>${ic('store','s')}${e(wh)}</span>` : ''}</div>
      ${cardFooter(`<span class="dispatch-person">${ic('truck','s')}${e(trip ? delivery.courier : 'Нет рейса')}</span>`, '')}
    </article>`;
  }

  function render() {
    const query = $('find').value.trim();
    const matches = orderMatcher(query);
    const courier = $('dispatchCourier').value, source = $('dispatchSource').value;
    const deliveries = Object.create(null), items = [], closed = [];
    rows.forEach(({posting, delivery, trip, state, needsDriver, transport, source:origin}, i) => {
      if ((source && origin !== source) || (courier && transport !== courier)) return;
      if (query && !matches(delivery, posting)) return;
      // Native dayBuckets knows only delivered and cancelled. A return or
      // unspecified closure is neither, even when scheduled for today.
      if (state === 'closed') {
        closed.push([posting, i, {kind:'other', day:delivery.date}]);
        return;
      }
      if ((trip && !needsDriver) || state === 'cancelled') {
        deliveries[posting.posting_number] = delivery;
      }
      items.push([posting, i]);
    });

    const today = todayIso();
    const b = dayBuckets(items, deliveries, today);
    const other = [];
    for (const item of closed) (item[2].day === today ? other : b.archive).push(item);
    const sections = [];
    const scope = {
      today: [...b.today.work, ...b.today.done, ...b.today.cancel, ...other],
      fresh: [...b.fresh.send, ...b.fresh.nodate],
      ahead: Object.values(b.upcoming).flat(),
      archive: b.archive
    };
    const global = allDates && !!query;
    const button = (key, title, count, selected) => `<button type="button" role="tab" data-otab="${key}"
      aria-selected="${selected}" class="${key === 'fresh' && count ? 'hot' : ''}">${title}<em>${count}</em></button>`;
    $('otabs').innerHTML = (query ? button('any', 'Все даты', items.length + closed.length, global) : '') +
      Object.entries(OTABS).map(([k, v]) => button(k, v, scope[k].length, !global && tab === k)).join('');
    $('dispatchClear').hidden = !(query || courier || source || (tab === 'archive' && ARCH.preset !== 'all'));
    const section = (cls, icon, title, data) => {
      if (!data.length) return;
      sections.push(`<section class="o-sec ${cls}"><h2 class="o-sh">${ic(icon,'s')}<span>${e(title)}</span>
        <em>${data.length}</em></h2><div class="o-cards">${data.map(renderCard).join('')}</div></section>`);
    };
    let toolbar = '';
    if (global) section('', 'search', 'Найдено', Object.values(scope).flat());
    else if (tab === 'today') {
      b.today.work.sort(([,i],[,j]) => {
        const a = rows[i], c = rows[j];
        return a.delivery.date.localeCompare(c.delivery.date) ||
          String(a.run?.delivery_window || '~').localeCompare(c.run?.delivery_window || '~', 'ru', {numeric:true});
      });
      section('s-work', 'truck', 'В работе', b.today.work);
      section('s-done', 'checkc', 'Доставлено', b.today.done);
      section('s-cancel', 'x', 'Отменено', b.today.cancel);
      section('', 'orders', 'Другие завершённые', other);
    } else if (tab === 'fresh') {
      section('s-send', 'send', 'Нужно назначить доставку', b.fresh.send);
      section('s-nodate', 'cal', 'Рейсы без даты', b.fresh.nodate);
    } else if (tab === 'ahead') {
      for (const day of Object.keys(b.upcoming).sort()) section('s-day', 'cal', dayTitle(day), b.upcoming[day]);
    } else {
      toolbar = `<div class="o-arch"><div class="o-seg">${[['1','Вчера'],['7','7 дней'],['30','30 дней'],['all','Всё']]
        .map(([k,v]) => `<button type="button" data-arch="${k}" aria-pressed="${ARCH.preset===k}">${v}</button>`).join('')}</div></div>`;
      section('', 'orders', 'Архив по плановой дате', archiveRange(scope.archive, ...archivePeriod()));
    }
    $('orders').innerHTML = toolbar + (sections.join('') ||
      `<div class="m-empty"><div class="m-empty-ic">${ic('cal')}</div><b>Доставок нет</b>
      <p>Выберите другой период или измените фильтры.</p></div>`);
  }

  // CRM has a plain-text comment, not an Apps Script metadata envelope.
  window.deliveryDetails = comment => ({note:comment || ''});
  window.setCompanyDispatch = ({orders = [], shipments = [], staff = [], theme}) => {
    document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
    const users = new Map(staff.map(s => [s.id,s.display_name]));
    // Delivery exports use names, while CRM shipments use staff IDs. Never
    // collapse two distinct staff members sharing the same display name.
    const named = new Map();
    for (const [id, name] of users) if (name) named.set(name, named.has(name) ? null : id);
    const grouped = new Map();
    for (const s of shipments) {
      if (!grouped.has(s.order_id)) grouped.set(s.order_id, []);
      grouped.get(s.order_id).push(s);
    }
    rows = orders.flatMap(o => {
      // Closed marketplace postings without a trip belong only to the source journal.
      if (o.external && o.delivery === false && ['closed','cancelled'].includes(o.state)) return [];
      const runs = grouped.get(o.id) || o.shipments || [];
      if (runs.length) return runs.map(run => adapt(o,run,users,named));
      return o.state === 'open' || (o.external && o.state === 'new') ? [adapt(o,null,users,named)] : [];
    });
    options($('dispatchSource'), 'Все каналы', new Map(rows.map(r => [r.source,r.source])));
    options($('dispatchCourier'), 'Все курьеры', new Map(rows.map(r => [r.transport,r.delivery.courier])));
    render();
  };

  ARCH.preset = 'all';
  for (const icon of document.querySelectorAll('[data-ic]')) icon.outerHTML = ic(icon.dataset.ic);
  $('searchBox').onsubmit = ev => ev.preventDefault();
  $('find').placeholder = 'ЦБ, адрес, клиент, телефон или № заказа';
  $('find').oninput = () => { allDates = true; render(); };
  $('dispatchSource').onchange = $('dispatchCourier').onchange = render;
  $('dispatchMap').onclick = () => {
    const ids = [...$('orders').querySelectorAll('[data-card]')].map(el=>rows[+el.dataset.card].run?.id).filter(Boolean);
    parent.companyMap(ids);
  };
  $('orders').onkeydown=event=>{
    if(event.target.matches('[data-card]')&&['Enter',' '].includes(event.key)){
      event.preventDefault();event.target.click();
    }
  };
  $('dispatchClear').onclick = () => {
    $('dispatchSource').value = $('dispatchCourier').value = $('find').value = '';
    ARCH.preset = 'all';
    allDates = false;
    render();
  };
  $('otabs').onclick = ev => {
    const key = ev.target.closest('[data-otab]')?.dataset.otab;
    if (!key) return;
    allDates = key === 'any';
    if (!allDates) tab = key;
    render();
    $('otabs').querySelector('[aria-selected="true"]')?.focus({preventScroll:true});
    scrollTo(0,0);
  };
  $('orders').onclick = ev => {
    const preset = ev.target.closest('[data-arch]')?.dataset.arch;
    const card = ev.target.closest('[data-card]');
    if (preset) { ARCH.preset = preset; render(); }
    else if (card) parent.companyOpenOrder(rows[+card.dataset.card].order.id);
  };
})();
