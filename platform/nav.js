/* Unit Calc uses its existing authenticated session. Private CRM opens in its own origin. */
(() => {
  'use strict';
  const side = document.querySelector('.m-sidenav');
  const foot = document.querySelector('.m-side-foot');
  const mobile = document.querySelector('.m-nav-in');
  const panel = $('unitPanel');
  const isList = view => ['recipients','ledger'].includes(view);
  const mac = /Macintosh|Mac OS X/.test(navigator.userAgent) && !/iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const query = new URLSearchParams(location.search);
  if (!side || !mobile || !panel || DEALER_MODE() || query.get('classic') === '1') return;

  // Keep the five original destinations if an asset did not load.
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;
  const cards = typeof window.platformList === 'function';
  const jump = '<svg class="ic unit-jump" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg>';
  const labels = {
    managers: ['team','Менеджеры'], clients: ['user','База клиентов'],
    tasks: ['checkc','Поручения'], deals: ['chart','Сделки'], journal: ['cash','Кассы точек'],
    analytics: ['chart','Аналитика'], assembly: ['box','Склады'], dash: ['lock','Личный кабинет']
  };
  const button = (attrs, icon, title, badge = '') =>
    `<button type="button" ${attrs}>${ic(icon)}<span>${title}</span>${badge}</button>`;
  const cabinet = key => {
    const [icon, name] = labels[key];
    return mac
      ? `<a class="unit-link" data-cabinet="${key}" href="http://127.0.0.1:8820/#${key}" target="_blank" rel="noopener noreferrer" title="Открыть на рабочем Маке · вход сотрудника">${ic(icon)}<span>${name}</span>${jump}</a>`
      : button('data-private="'+key+'"',icon,name,ic('lock','s'));
  };
  const badge = key => `<i class="m-badge" data-${key} hidden></i>`;
  const group = (name,icon,items) => `<section><h2>${ic(icon)}${name}</h2>${items.join('')}</section>`;
  const menu =
    group('Логистика','truck',[
      button('data-view="orders" data-market="all"','orders','Заказы',badge('badge')),
      ...SOURCE_FILTERS.map(key=>button(`data-market="${key}" class="unit-shop"`,'store',SOURCES[key].label)),
      button('data-view="dealers"','store','Дилеры',badge('dbadge')),
      button('data-view="map"','map','Карта'),
      button('data-view="courier" data-team','team','Курьеры'),
      button('data-view="calc"','calc','Расчёт ₽/м²'),
      cabinet('assembly')
    ])+
    group('CRM','user',[
      ...(cards ? [button('data-view="recipients" data-owner-panel','phone','Получатели')] : []),
      cabinet('managers'),cabinet('clients'),cabinet('deals'),cabinet('tasks')
    ])+
    group('Отчётность','chart',[
      ...(cards ? [button('data-view="ledger" data-owner-panel','note','Отчёт по заказам')] : []),
      button('data-payouts data-owner-panel','cash','Выплаты курьерам'),
      cabinet('journal'), cabinet('analytics')
    ]);
  const settings = button('data-view="settings"','settings','Настройки');
  const profile = `<div class="unit-profile">${cabinet('dash')}<small>На рабочем Маке</small></div>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'unit-menu';
  dialog.setAttribute('aria-label','Разделы платформы');
  dialog.innerHTML = `<div class="unit-head"><strong>Разделы</strong>${button('data-dismiss aria-label="Закрыть"','x','')}</div>${profile}<nav class="unit-links">${menu}${settings}</nav>`;
  const note = document.createElement('dialog');
  note.className='unit-note';
  note.setAttribute('aria-label','Доступ к CRM');
  note.innerHTML=`<h2></h2><p>Для этого раздела нужен вход в CRM на рабочем Маке. Удалённый доступ к базе сотрудников пока не подключён.</p>${button('data-dismiss class="m-btn pri"','back','К доставке')}`;
  document.body.append(dialog,note);
  const welcome = document.createElement('section');
  welcome.id='unitWelcome';
  welcome.className='m-card';
  welcome.innerHTML=`<div class="unit-sign">${ic('lock')}<div><h2>Кабинет сотрудника</h2><p>Клиенты, поручения и кассы на рабочем Маке</p></div></div>${cabinet('dash')}`;
  const access=$('keys');
  const deliverySetup=document.createElement('details');
  deliverySetup.className='unit-setup';
  deliverySetup.innerHTML='<summary>Подключить Ozon на этом устройстве</summary>';
  while (access.firstChild) deliverySetup.append(access.firstChild);
  access.append(deliverySetup);
  access.before(welcome);
  const sideItems = document.createElement('div');
  sideItems.innerHTML = menu;
  for (const attr of ['data-badge','data-dbadge']) {
    const badge = side.querySelector('['+attr+']');
    for (const root of [sideItems,dialog]) {
      const replacement=root.querySelector('['+attr+']');
      if (badge && replacement) replacement.replaceWith(badge.cloneNode(true));
    }
  }
  side.replaceChildren(...sideItems.children);
  side.classList.add('unit-links');
  foot.innerHTML = settings + profile;
  const more = mobile.querySelector('[data-view="settings"]');
  more.removeAttribute('data-view');
  more.setAttribute('aria-haspopup','dialog');
  more.dataset.unitMenu='';
  more.innerHTML=ic('more')+'Меню';
  mobile.querySelector('[data-view="orders"]').innerHTML=ic('orders')+'Заказы'+mobile.querySelector('[data-badge]').outerHTML;
  VIEWS.orders = 'Заказы';
  if (cards) Object.assign(VIEWS,{recipients:'Получатели',ledger:'Отчёт по заказам'});
  document.body.classList.add('unit-platform');

  function mark(el, active) {
    if (active) el.setAttribute('aria-current','page');
    else el.removeAttribute('aria-current');
  }
  function refresh() {
    const view = document.body.dataset.view;
    const dealer = DEALER_MODE();
    const connected = Boolean(!dealer && store.get('ozon_cid') && store.get('ozon_key'));
    const owner = Boolean(connected && ADMIN());
    const source = owner && SOURCE_FILTERS.includes(SF) ? SF : 'all';
    welcome.hidden = dealer || connected || view!=='orders';
    if (!connected && view!=='orders') deliverySetup.open=true;
    document.body.classList.toggle('unit-filtered', source!=='all');
    const title = view==='orders' && source!=='all' ? SOURCES[source].label : VIEWS[view];
    if (title) $('ltTitle').textContent = title;
    if (welcome.hidden === false) {
      $('ltTitle').textContent = 'Алмалы Керамик';
      $('ltSub').hidden = true;
    } else if (view==='orders') $('ltSub').hidden = false;
    document.title = $('ltTitle').textContent + ' · Алмалы';
    for (const el of document.querySelectorAll('.unit-links [data-market]')) {
      const market = el.dataset.market;
      el.hidden = market!=='all' && !owner;
      mark(el,view==='orders' && market===source);
    }
    for (const el of document.querySelectorAll('[data-owner-panel]')) el.hidden = !owner;
    const paying=view==='courier' && CTAB==='pay';
    for (const el of document.querySelectorAll('.unit-links [data-view], .unit-links [data-payouts]')) {
      if (!el.hasAttribute('data-market')) mark(el,el.hasAttribute('data-payouts') ? paying : view===el.dataset.view && !paying);
    }
    mark(more,['settings','ledger','recipients','calc'].includes(view));
    if (isList(view) && owner) {
      panel.hidden=false;
      window.platformList(view,panel);
      let notice = panel.querySelector('.unit-status');
      const failures = Object.entries(SRC_STATE).filter(([,state])=>state.error || state.configured===false)
        .map(([source])=>SOURCES[source].label);
      if (window.unitDeliveryFailed || DL_ERR) failures.push('Дилеры');
      if (window.unitOrdersFailed) failures.push('Ozon');
      if (failures.length || !DL_LOADED) {
        if (!notice) {
          notice=document.createElement('p');
          notice.className='unit-status';
          notice.setAttribute('role','status');
          panel.prepend(notice);
        }
        notice.textContent=failures.length
          ? 'Данные неполные. Не удалось обновить '+failures.join(', ')+'.'
          : 'Идёт загрузка заказов…';
      } else notice?.remove();
    } else {
      panel.hidden=true;
      if (!owner && cards) window.resetPlatformLists();
      if (panel.childElementCount) panel.replaceChildren();
    }
  }
  window.unitRefresh = () => {
    try { refresh(); }
    catch {
      panel.hidden=true;
      panel.replaceChildren();
      if (isList(document.body.dataset.view)) toast('Раздел временно недоступен. Откройте «Заказы».', true);
    }
  };

  function showMarket(key) {
    if (!store.get('ozon_cid') || !store.get('ozon_key')) {setView('orders');return;}
    if (!ADMIN() || !SOURCE_FILTERS.includes(key)) key='all';
    SF=key;
    store.set('src_filter',SF);
    clearOrderSearch();
    CF='all';
    if (key !== 'all') {
      const b=BUCKETS();
      const periods = [
        ['today',b.today.work.concat(b.today.done,b.today.cancel)],
        ['fresh',b.fresh.send.concat(b.fresh.nodate)],
        ['ahead',Object.values(b.upcoming).flat()],
        ['archive',b.archive]
      ];
      OTAB=periods.find(([,items])=>items.some(srcPass))?.[0] || 'today';
      if (OTAB==='archive') ARCH.preset='all';
    } else if (OTAB==='fbs') OTAB='today';
    setView('orders');
    drawOrders(true);
  }

  document.addEventListener('click',ev=>{
    if (ev.target.closest('[data-ctab]')) unitRefresh();
  });
  more.addEventListener('click',()=>{
    if (!$('sheet').hidden) closeSheet();
    dialog.showModal();
    dialog.scrollTop=0;
  });
  for (const modal of [dialog,note]) {
    modal.addEventListener('click', ev=>{
      if (ev.target===modal || ev.target.closest('[data-dismiss]')) modal.close();
    });
  }
  document.addEventListener('click',event=>{
    const target=event.target.closest('.unit-links button, .unit-link, [data-private], [data-payouts]');
    if (!target || DEALER_MODE()) return;
    if (dialog.open) dialog.close();
    const data=target.dataset;
    if (data.private) {
      note.querySelector('h2').textContent=labels[data.private][1];
      note.showModal();
    } else if (data.market!==undefined || data.payouts!==undefined) {
      // Only these shortcuts override the native data-view handler.
      event.stopPropagation();
      if (!$('sheet').hidden) closeSheet();
      if (data.market!==undefined) showMarket(data.market);
      else if (ADMIN()) { CTAB='pay'; setView('courier'); }
    } else if (data.team!==undefined) CTAB='now';
  },true);
  window.addEventListener('storage', ev=>{
    if (!ev.key || ['ozon_cid','ozon_key','dlv_admin','dlv_dealer'].includes(ev.key)) {
      panel.hidden=true;
      panel.replaceChildren();
      if (cards) window.resetPlatformLists();
      if (isList(document.body.dataset.view)) location.reload();
    }
  });
  unitRefresh();
  if (query.get('section')==='cabinet') {
    dialog.showModal();
    history.replaceState(null,'',location.pathname);
  }
})();
