/* Cross-module navigation. Relations are always staff-scoped IDs, never fuzzy
   matches by address, document number or customer name. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const rebuild=rebuildViewModels;
  rebuildViewModels=()=>{
    if(state.live&&state.me?.visibleJobs)state.rawJobs=state.me.visibleJobs;
    rebuild();
  };
  // Native forms draw while the request is still marked as loading. Finish
  // painting only the selected card, once its own request has settled.
  function afterLoad(load,active,paint){
    return async function(id,...args){
      const epoch=Api.getSessionEpoch();
      const result=await load.call(this,id,...args);
      if(epoch===Api.getSessionEpoch()&&state.live&&active(id))paint();
      return result;
    };
  }
  loadOrderDetail=afterLoad(loadOrderDetail,
    id=>state.selectedOrderId===id&&state.orderDetailsCache[id]&&!_orderDetailLoading.has(id),
    ()=>{
      if($('orderSheet').classList.contains('show'))renderOrderSheet();
      if(['orders','dealers','ozon','avito'].includes(state.tab))renderOrders();
    });
  loadClientExtras=afterLoad(loadClientExtras,
    id=>state.tab==='deals'&&state.selectedClientId===id&&state.clientExtrasCache[id]&&!_clientExtrasLoading.has(id),
    ()=>renderDeals());
  loadTaskDetail=afterLoad(loadTaskDetail,
    id=>state.tab==='tasks'&&state.selectedTaskId===id&&state.taskDetailsCache[id]&&!_taskDetailLoading.has(id),
    ()=>renderTasks());
  const views=AlmalyViews;
  views.loadJobDetail=afterLoad(views.loadJobDetail,
    id=>views.selectedJobId===id&&views.jobDetailCache[id]&&!views.jobDetailLoading.has(id),
    ()=>views.renderWarehouse());
  views.loadShipmentDetail=afterLoad(views.loadShipmentDetail,
    id=>views.selectedShipId===id&&views.shipDetailCache[id]&&!views.shipDetailLoading.has(id),
    ()=>views.renderCourier());
  // A refresh has to reload the expanded card, too. Never carry its old status
  // into the next snapshot.
  const sync=syncFromLiveApi;
  syncFromLiveApi=async(...args)=>{
    views.jobDetailCache={};views.shipDetailCache={};
    return sync(...args);
  };
  const nativeDetail=buildOrderDetailHtml;
  const link=(key,id,text)=>`<button class="btn ghost xs" data-related="${key}" data-key="${esc(id)}">${esc(text)} ↗</button>`;
  buildOrderDetailHtml=(o,inSheet=false)=>{
    const html=nativeDetail(o,inSheet);
    if(!o)return html;
    const options=[];
    const caps=getCaps();
    if(caps.canSeeDeals){
      if(state.clients.some(c=>c.id===o.clientId))options.push(link('clients',o.clientId,'Клиент'));
      if(state.deals.some(d=>d.id===o.dealId))options.push(link('deals',o.dealId,'Сделка'));
    }
    if(caps.canSeeCashbooks){
      const entries=o.payments.filter(p=>p.cashbook_entry_id);
      entries.forEach(p=>options.push(link('cash',p.cashbook_entry_id,
        entries.length===1?'Операция в кассе':'Касса · '+p.paid_on+' · '+fmtRub(p.amount))));
      const available=Cashbook.branches.filter(b=>b.kind==='showroom'&&!b.closed);
      if(available.length&&o.remaining>0&&o.state!=='cancelled')options.push(link('sale',o.id,'Принять в кассу'));
    }
    if(!options.length)return html;
    const anchor='<div class="facts">';
    return html.replace(anchor,()=>`<div class="co-related">${options.join('')}</div>${anchor}`);
  };
  // Do not replace a cash entry with stale order details after an async fetch.
  const drawOrder=renderOrderSheet;
  renderOrderSheet=()=>{
    if($('orderSheet').classList.contains('show')&&$('sheetBody').querySelector('.ct-detail'))return;
    drawOrder();
  };
  const open=openOrder;
  openOrder=id=>{
    if(!state.orders.some(o=>o.id===id))return;
    if($('sheetBody').querySelector('.ct-detail'))closeSheet();
    open(id);
    $('sheetBody').scrollTop=0;
  };
  const nativeToast=showToast;
  showToast=msg=>{if(msg!=='Подключено к серверу PostgreSQL')nativeToast(msg)};
  async function openCash(id){
    const epoch=Api.getSessionEpoch();
    try{
      const loc=await Api.getCashbookEntryLocation(id);
      if(epoch!==Api.getSessionEpoch())return;
      closeSheet();
      state.cashQuery='';
      state.cashFilter=state.cashMethod='all';
      state.selectedCashId=id;
      switchTab('reports');
      await setCashbookPeriod({branch:loc.cashbook_code,year:loc.year,month:loc.month});
      if(epoch!==Api.getSessionEpoch()||state.tab!=='reports')return;
      const button=$('pane-reports').querySelector('[data-cash-detail="'+CSS.escape(id)+'"]');
      if(!button)return showToast('Операция не найдена в журнале');
      button.scrollIntoView({block:'center',inline:'nearest'});
      button.click();
    }catch(e){
      if(epoch===Api.getSessionEpoch())showToast(e.status===404?'Касса этой точки недоступна':Api.friendlyError(e));
    }
  }
  function sale(id){
    const available=Cashbook.branches.filter(b=>b.kind==='showroom'&&!b.closed);
    if(!available.length)return showToast('Нет открытых касс');
    closeSheet();
    if(available.length===1)return openCashEntryModal(available[0].code,'sale',id);
    const body=$('modalBody');
    body.classList.remove('wide-m');
    body.innerHTML=`<div class="sh-head"><h2>Куда поступила оплата?</h2><button class="xbtn" aria-label="Закрыть" onclick="closeModal()">✕</button></div>
      ${available.map(b=>`<button class="btn ghost" data-pay-at="${esc(b.code)}">${esc(b.name)}</button>`).join('')}`;
    body.querySelectorAll('[data-pay-at]').forEach(b=>b.onclick=()=>openCashEntryModal(b.dataset.payAt,'sale',id));
    $('modal').classList.add('show');
  }
  function reveal(){
    window.companyReveal?.();
  }
  document.addEventListener('click',e=>{
    if(e.target.closest('.pane.active .crm-left .ocard')&&!e.target.closest('button,a')){
      requestAnimationFrame(reveal);
    }
    const btn=e.target.closest('[data-related]');
    if(!btn)return;
    const {key,related}=btn.dataset;
    if(related==='cash')return openCash(key);
    if(related==='sale')return sale(key);
    closeSheet();
    state.clientKindFilter='all';
    state.dealsQuery='';
    if(related==='clients'){
      state.selectedClientId=key;state.clientTab='main';state.dealsMode='clients';
    }else{
      state.selectedDealId=key;state.dealsMode='list';
    }
    switchTab('deals');
    document.querySelector('#pane-deals .ocard.sel')?.scrollIntoView({block:'nearest'});
    requestAnimationFrame(reveal);
  },true);

  // Optional coordinates for a manual delivery. No customer addresses leave the app.
  function pointFields(prefix){
    const address=$(prefix+'Addr');
    if(!address||$('coLat'))return;
    address.closest('label').insertAdjacentHTML('afterend',`<details class="co-point">
      <summary>Показать на карте по координатам</summary>
      <div class="f2"><label class="field">Широта<input inputmode="decimal" id="coLat" placeholder="55.751"></label>
      <label class="field">Долгота<input inputmode="decimal" id="coLng" placeholder="37.615"></label></div></details>`);
    address.addEventListener('input',()=>{$('coLat').value=$('coLng').value=''});
    $('noClientId')?.addEventListener('change',()=>{$('coLat').value=$('coLng').value=''});
  }
  function readPoint(){
    if(!$('coLat')||$('noCreateShip')&&!$('noCreateShip').checked)return {};
    const [lat,lng]=['coLat','coLng'].map(id=>$(id).value.trim().replace(',','.'));
    if(!lat&&!lng)return {};
    if(!lat||!lng||!(Math.abs(Number(lat))<=85&&Math.abs(Number(lng))<=180)){
      showToast('Проверьте широту и долготу или оставьте оба поля пустыми');
      return null;
    }
    return {lat:Number(lat),lng:Number(lng)};
  }
  const shipment=Api.createShipment.bind(Api);
  Api.createShipment=(id,fields)=>shipment(id,{...fields,...readPoint()});
  const modal=openNewOrderModal,save=saveNewOrder;
  openNewOrderModal=async(...args)=>{await modal(...args);pointFields('no')};
  saveNewOrder=(...args)=>{if(readPoint())return save(...args)};
  const form=AlmalyViews.openCreateShipmentModal.bind(AlmalyViews);
  const add=AlmalyViews.saveShipment.bind(AlmalyViews);
  AlmalyViews.openCreateShipmentModal=async(...args)=>{await form(...args);pointFields('sh')};
  AlmalyViews.saveShipment=(...args)=>{if(readPoint())return add(...args)};
})();
