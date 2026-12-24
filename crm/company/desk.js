// Кабинеты компании. Представления используют общие данные и штатные действия CRM.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const views=window.AlmalyViews;
  const caps=()=>getCaps();
  // A filter rebuilds the popover. The global outside click handler otherwise
  // sees the detached filter button as a click outside the popover.
  $('notifPopover').addEventListener('click',event=>event.stopPropagation());

  const build=buildOrderViewModel;
  buildOrderViewModel=(raw,detail,ctx)=>{
    const order=build(raw,detail,ctx);
    const extra=ctx.shipments.filter(s=>s.order_id===order.id).map(s=>ctx.whById[s.warehouse_id]?.code);
    order.warehouses=[...new Set([...order.warehouses,...extra.filter(Boolean)])];
    return order;
  };
  function groupOf(order){
    const jobs=order.picks,ships=order.shipments;
    if(['closed','cancelled'].includes(order.state)||ships.length&&ships.every(s=>['delivered','cancelled'].includes(s.state)))return 'completed';
    if(jobs.some(j=>j.state==='issue')||order.transferReq?.status==='pending'||ships.some(s=>s.state==='failed'))return 'issues';
    if(ships.some(s=>s.state==='in_transit'))return 'in_delivery';
    if(jobs.some(j=>['new','accepted','picking'].includes(j.state)))return 'picking';
    if(jobs.length&&jobs.every(j=>['packed','shipped'].includes(j.state)))return 'ready_ship';
    return order.docs.some(d=>d.kind==='packing')?'ready_wh':'wait_docs';
  }
  const route=()=>new Map(state.rawHandoffs.map(h=>[h.id,h.coordinator_id]));
  const queues={
    handoffs_new:'Входящие',handoffs_work:'Оформить заказ',issues:'Проблемы',wait_docs:'Нужен PDF',
    ready_wh:'Передать на склад',picking:'На сборке',ready_ship:'К отгрузке',in_delivery:'В пути',completed:'Закрытые'
  };
  views.buildCoordinatorQueuesHtml=({orders,handoffs})=>{
    const owners=route(),linked=new Set(orders.map(o=>o.dealId));
    const groups=Object.fromEntries(Object.keys(queues).map(k=>[k,[]]));
    for(const h of handoffs){
      if(!owners.has(h.id))continue;
      if(!h.accepted)groups.handoffs_new.push(h);
      else if(!linked.has(h.dealId))groups.handoffs_work.push(h);
    }
    for(const o of orders)groups[groupOf(o)].push(o);
    const keys=Object.keys(queues).filter(k=>groups[k].length);
    if(!keys.length)return '<p class="co-note">Когда менеджер передаст сделку, она появится здесь.</p>';
    if(!keys.includes(views.coordQueue))views.coordQueue=keys[0];
    const active=views.coordQueue;
    const tabs=keys.map(k=>`<button type="button" class="coord-q" aria-pressed="${active===k}"
      onclick="AlmalyViews.coordQueue='${k}';renderDash()">${queues[k]} <i>${groups[k].length}</i></button>`).join('');
    function handoff(h){
      const mine=caps().isCoordinator&&owners.get(h.id)===state.me.id;
      const link=`<button class="btn ghost xs" data-related="deals" data-key="${esc(h.dealId)}">Открыть сделку</button>`;
      const action=mine&&!h.accepted?`<button class="btn pri xs" onclick="acceptHandoff('${esc(h.id)}')">Принять в работу</button>`:
        mine&&h.accepted&&caps().canCreateOrder?`<button class="btn pri xs" onclick="openNewOrderModalFromDeal('${esc(h.dealId)}')">Создать заказ из сделки</button>`:link;
      return `<article class="ocard co-assigned" data-entity-id="${esc(h.dealId)}">
        <div class="ocard-top"><b>${esc(h.client)}</b><b class="num">${fmtRub(h.amount)}</b></div>
        <div class="ocard-main"><span>${esc(h.sku)}</span></div>
        <div class="ocard-foot"><span>${esc(h.manager)} → ${esc(h.coordinatorName)}</span>${action}</div></article>`;
    }
    function order(o){
      const warehouses=o.warehouses.map(code=>state.warehouses.find(w=>w.code===code)?.name||code);
      return `<article class="ocard" data-entity-id="${esc(o.shipmentId||o.id)}" onclick="openOrder('${esc(o.id)}')">
        <div class="ocard-top"><span class="pill blue">${esc(o.cb||'№ '+o.number)}</span>
        <b class="num">${o.hasUnpriced?'Уточнить цену':fmtRub(o.amount)}</b></div>
        <div class="ocard-main"><b>${esc(o.client)}</b><span>${esc(o.itemsSummary||o.address||'Адрес не указан')}</span></div>
        <div class="ocard-foot"><span>${esc(warehouses.join(' + ')||'Склад не назначен')}</span><span>${esc(o.stageLabel)}</span></div>
        </article>`;
    }
    return `<div class="sec-h"><h3>Очередь работы</h3></div><div class="coord-queues">${tabs}</div>
      <div class="co-work">${groups[active].map(active.startsWith('handoffs')?handoff:order).join('')}</div>`;
  };
  function resetTasks(filter='all'){
    Object.assign(state,{taskQuery:'',taskFilter:filter,taskDeptFilter:'all',taskOwnerFilter:'all',taskPriorityFilter:'all'});
  }
  const dash=renderDash;
  renderDash=()=>{
    dash();
    const [incoming,warehouse,orders,late]=$('pane-dash').querySelectorAll('.opstats button');
    if(!late)return;
    augment($('pane-dash'));
    if(!caps().canSeeCashbooks){
      const count=state.rawHandoffs.filter(h=>!h.accepted_at).length;
      incoming.querySelector('b').textContent=count;
      incoming.onclick=()=>{
        if(!count)return showToast('Новых передач нет');
        views.coordQueue='handoffs_new';renderDash();
        $('pane-dash').querySelector('.coord-queues')?.scrollIntoView({block:'nearest'});
      };
      if(caps().tabs.includes('assembly'))warehouse.onclick=()=>window.companyNavigate('assembly');
    }
    late.onclick=()=>{resetTasks('late');window.companyNavigate('tasks')};
    orders.onclick=()=>{resetOrders();window.companyNavigate('orders')};
  };
  function resetOrders(){
    Object.assign(state,{orderPayFilter:'all',orderQuery:'',orderFilter:'all',avitoDeliveryFilter:'all'});
  }
  const aliases=['ozon','avito','dealers','orders'];
  const nav=renderNav;
  let lastTab;
  renderNav=()=>{
    nav();
    if(aliases.includes(state.tab)&&lastTab!==state.tab)resetOrders();
    lastTab=state.tab;
  };
  const deals=renderDeals;
  renderDeals=()=>{
    deals();
    const pane=$('pane-deals');
    augment(pane,(state.dealsQuery||state.clientKindFilter!=='all')&&(()=>{
      state.dealsQuery='';state.clientKindFilter='all';renderDeals();
    }));
    if(!caps().canCreateDeal){
      pane.querySelectorAll('[onclick^="openHandoffModal"],[onclick^="advanceDeal"]').forEach(button=>button.remove());
    }
    for(const button of pane.querySelectorAll('[onclick^="openNewOrderModalFromDeal"]')){
      const order=state.orders.find(o=>o.dealId&&button.getAttribute('onclick').includes(o.dealId));
      if(!order)continue;
      button.textContent='Ещё заказ';
      const open=document.createElement('button');
      open.className='btn pri sm';open.textContent='Открыть '+(order.cb||'№ '+order.number);
      open.onclick=()=>openOrder(order.id);button.before(open);
    }
  };
  function augment(pane,clear){
    if(!pane)return;
    for(const card of pane.querySelectorAll('article.ocard[onclick]')){
      card.tabIndex=0;card.setAttribute('role','button');
    }
    const bar=pane.querySelector('.bar');
    if(bar&&clear){
      const reset=document.createElement('button');
      reset.className='co-clear';reset.textContent='Сбросить';reset.onclick=clear;
      bar.append(reset);
    }
    const right=pane.querySelector('.crm-right.always');
    if(!['pane-tasks','pane-deals'].includes(pane.id))return;
    if(!right?.firstElementChild){pane.classList.remove('co-detail');return}
    const back=document.createElement('button');
    back.className='btn ghost sm co-return';back.textContent='← К списку';
    back.onclick=()=>{
      pane.classList.remove('co-detail');
      const selected=pane.querySelector('.crm-left .ocard.sel');
      selected?.focus({preventScroll:true});selected?.scrollIntoView({block:'center'});
    };
    right.prepend(back);
  }
  window.companyReveal=()=>{
    if(innerWidth>=960)return;
    const pane=document.querySelector('.pane.active:is(#pane-deals,#pane-tasks)');
    if(!pane?.querySelector('.co-return'))return;
    pane.classList.add('co-detail');
    window.scrollTo(0,0);
  };
  document.addEventListener('click',event=>{
    if(event.target.closest('[data-company],[data-section],#brandReplayBtn')){
      document.querySelectorAll('.co-detail').forEach(p=>p.classList.remove('co-detail'));
    }
    if(event.target.closest('[onclick*="state.selectedTaskId="]')){
      resetTasks();requestAnimationFrame(window.companyReveal);
    }
  },true);
  const taskList=renderTasks;
  renderTasks=()=>{
    taskList();
    const filtered=state.taskQuery||[state.taskFilter,state.taskOwnerFilter,state.taskDeptFilter,state.taskPriorityFilter].some(v=>v!=='all');
    augment($('pane-tasks'),filtered&&(()=>{resetTasks();renderTasks()}));
  };
  const orderList=renderOrders;
  renderOrders=()=>{
    orderList();
    for(const tab of aliases){
      const filtered=state.orderQuery||state.orderPayFilter!=='all'||(tab==='avito'?state.avitoDeliveryFilter:state.orderFilter)!=='all';
      augment($('pane-'+tab),filtered&&(()=>{resetOrders();renderOrders()}));
    }
  };
  const newTask=openNewTaskModal,saveTask=saveNewTask;
  openNewTaskModal=(...args)=>{
    newTask(...args);
    const owner=$('ntOwner'),orders=$('ntOrd');
    if(!owner)return;
    owner.prepend(new Option('Выберите сотрудника','',true,true));
    owner.value='';
    for(const o of state.orders.slice(30))orders.add(new Option((o.cb||'№ '+o.number)+' · '+o.client,o.id));
    const grid=$('modalBody').querySelector('.chk-grid');
    const more=document.createElement('details');
    more.className='co-assist';
    more.innerHTML='<summary>Соисполнители</summary>';
    grid.parentNode.replaceWith(more);more.append(grid);
    const update=()=>{
      const inputs=[...grid.querySelectorAll('input')];
      for(const field of inputs){
        field.disabled=field.value===owner.value;
        if(field.disabled)field.checked=false;
      }
      const n=inputs.filter(f=>f.checked).length;
      more.firstElementChild.textContent='Соисполнители'+(n?' · '+n:'');
    };
    owner.onchange=grid.onchange=update;
  };
  saveNewTask=(...args)=>{
    if(!$('ntOwner').value){$('ntOwner').focus();return showToast('Выберите ответственного')}
    return saveTask(...args);
  };
  const itemRows=_renderOrderItemRows;
  _renderOrderItemRows=()=>{
    if(!$('noItemsWrap'))return;
    itemRows();
    const labels={sku:'Артикул',name:'Товар',unit:'Ед. изм.',qty:'Количество',price:'Цена за ед., ₽'};
    for(const input of $('noItemsWrap').querySelectorAll('[data-f]')){
      const label=document.createElement('label');
      label.textContent=labels[input.dataset.f];input.before(label);label.append(input);
      if(input.type==='number')input.inputMode='decimal';
      if(input.dataset.f==='qty'&&input.value==='0')input.value='';
    }
    for(const del of $('noItemsWrap').querySelectorAll('.xbtn'))del.ariaLabel='Удалить позицию';
  };
  const newOrder=openNewOrderModal;
  openNewOrderModal=async(...args)=>{
    await newOrder(...args);
    const wrap=$('noItemsWrap');
    if(!wrap)return;
    wrap.closest('.field').querySelector('span').textContent='Товары';
    wrap.querySelector('[data-f=qty]').value='';
    const add=wrap.closest('.field').querySelector('button');
    add.onclick=()=>{
      _readOrderItemRows();
      _orderDraftItems.push({sku:'',name:'',unit:'уп.',quantity:'',unit_price:''});
      _renderOrderItemRows();
      wrap.querySelector('.item-row-edit:last-child [data-f=sku]').focus();
    };
    wrap.insertAdjacentHTML('afterend','<small class="co-note">Укажите количество для каждой позиции. Если цена пока неизвестна, оставьте её пустой.</small>');
    const method=$('noMethod'),courier=$('noCour');
    method.onchange=()=>{
      courier.disabled=method.value!=='courier';
      if(courier.disabled)courier.value='';
    };
    if($('noChan').value==='Авито'){
      const kind=$('noNcKind');
      const retail=[...kind.options].find(o=>/частн|розниц|физлицо/i.test(o.textContent));
      if(retail)kind.value=retail.value;
    }
  };
  // Do not silently drop one incomplete line when the other lines are valid.
  const createOrder=Api.createOrder.bind(Api);
  Api.createOrder=body=>{
    const drafts=[...document.querySelectorAll('#noItemsWrap .item-row-edit [data-f=price]')];
    const items=body.items.map((item,index)=>
      drafts[index]?.value===''?{...item,unit_price:null}:item);
    return createOrder({...body,items});
  };
  const submit=saveNewOrder;
  saveNewOrder=(...args)=>{
    const rows=[...$('noItemsWrap').querySelectorAll('.item-row-edit')];
    for(const [index,row] of rows.entries()){
      const input=f=>row.querySelector('[data-f='+f+']');
      const qty=input('qty'),price=input('price');
      if(!input('sku').value.trim()&&!input('name').value.trim()&&!qty.value&&!price.value&&rows.length===1)break;
      const invalid=!input('sku').value.trim()&&!input('name').value.trim()?input('sku'):
        !qty.value||!qty.validity.valid?qty:!price.validity.valid?price:null;
      if(invalid){
        invalid.focus();showToast('Позиция '+(index+1)+' · проверьте поле «'+invalid.parentNode.textContent+'»');return;
      }
    }
    return submit(...args);
  };
  const staffTable=renderStaff,activate=toggleStaffActive;
  renderStaff=()=>{
    const query=$('coStaff')?.value||'';
    staffTable();
    const pane=$('pane-staff'),list=pane.querySelector('.rows');
    if(!list)return;
    const search=document.createElement('input');
    search.id='coStaff';search.type='search';search.placeholder='Имя, роль, склад или касса';search.ariaLabel=search.placeholder;
    search.value=query;
    pane.prepend(search);
    search.oninput=()=>{
      for(const row of list.children)row.hidden=!row.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    };
    search.oninput();
    const self=state.adminStaff.findIndex(s=>s.id===state.me.id);
    list.children[self]?.querySelector('[onclick^=toggleStaffActive]')?.remove();
  };
  toggleStaffActive=id=>{
    const member=state.adminStaff.find(s=>s.id===id);
    if(!member||member.id===state.me.id)return;
    const prompt=member.active?'Отключить доступ и завершить сеансы сотрудника ':'Вернуть доступ сотруднику ';
    if(confirm(prompt+'«'+member.display_name+'»?'))return activate(id);
  };
})();
