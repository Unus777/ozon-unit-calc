// Field staff keep the native actions, API checks and order IDs. Only the dedicated
// warehouse and courier views get the queue and the single-card phone layout.
(() => {
  'use strict';
  const views=AlmalyViews;
  const mobile=matchMedia('(max-width:959px)');
  const fmt=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:3});
  const day=d=>!d?'Без даты':d===todayIso()?'Сегодня':d===tomorrowIso()?'Завтра':d.split('-').reverse().join('.');
  const done=new Set(['shipped','delivered','failed','partial','cancelled']);
  const rank=s=>done.has(s)?2:['in_transit','issue','picking','accepted'].includes(s)?0:1;
  const byDate=(a,b)=>rank(a.state)-rank(b.state)||
    (a.ship_on||a.scheduled_on||'9999').localeCompare(b.ship_on||b.scheduled_on||'9999')||
    (a.delivery_window||'~').localeCompare(b.delivery_window||'~','ru',{numeric:true});
  const text=(node,value)=>{if(node)node.textContent=value};
  const action=(title,style,fn)=>{
    const el=document.createElement('button');
    el.type='button';el.className='btn ghost sm '+style;
    el.textContent=title;el.onclick=fn;
    return el;
  };

  function improveList(card,row,doc,wh){
    card.tabIndex=0;
    card.setAttribute('role','button');
    card.setAttribute('aria-expanded',String(card.classList.contains('sel')&&(!mobile.matches||!!card.closest('.field-open'))));
    card.onkeydown=e=>{
      if(e.key===' '||e.key==='Enter'){e.preventDefault();card.click()}
    };
    const foot=card.querySelector('.ocard-foot');
    if(wh){
      text(card.querySelector('.ocard-top>.mono'),day(row.ship_on));
      const summary=card.querySelector('.ocard-main');
      if(doc?.packs_text)text(summary.querySelector('b'),doc.packs_text.replace(/(\d) (кг|уп\.|м²)/gu,'$1\u00a0$2'));
      text(summary.querySelector('span'),row.instructions||'');
      const site=views.hooks.getWarehouses().find(w=>w.id===row.warehouse_id)?.name;
      text(foot.lastElementChild,site&&foot.firstElementChild.textContent!=='Отв.: '+site?site:'');
      foot.lastElementChild.className='field-site';
    }else{
      text(foot.firstElementChild,[day(row.scheduled_on),row.delivery_window].filter(Boolean).join(' · '));
      text(foot.lastElementChild,[row.weight_kg!=null&&fmt(row.weight_kg)+' кг',row.m2!=null&&fmt(row.m2)+' м²'].filter(Boolean).join(' · '));
    }
  }

  // Fetch only the selected shipment's packing sheets through the staff-scoped API.
  // Never reuse a previous order's PDF or select an unrelated packing number.
  function courierFiles(panel,shipment){
    const files=document.createElement('div');
    files.className='field-files';
    panel.querySelector('.cour-link-row').after(files);
    const load=async()=>{
      const epoch=Api.getSessionEpoch();
      files.textContent='Ищем накладную…';
      try{
        const versions=await readPages(page=>Api.listDocuments({...page,order_id:shipment.order_id,kind:'packing'}));
        const latest=new Map();
        for(const v of versions){
          if(v.order_id!==shipment.order_id||v.kind!=='packing')continue;
          if(shipment.number_1c&&v.number_1c!==shipment.number_1c)continue;
          if((latest.get(v.document_key)?.version||0)<v.version)latest.set(v.document_key,v);
        }
        const list=document.createDocumentFragment();
        for(const v of latest.values()){
          if(!files.isConnected||epoch!==Api.getSessionEpoch())return;
          const rows=await Api.listFiles('documents',v.id);
          for(const row of rows.filter(r=>r.mime==='application/pdf')){
            list.append(action('PDF · '+(v.number_1c||'Накладная')+' · v'+v.version,'field-pdf',()=>AlmalyOps.openFile(row.id,true)));
            list.append(action('Скачать','field-save',()=>AlmalyOps.openFile(row.id,false)));
          }
        }
        if(!files.isConnected||epoch!==Api.getSessionEpoch())return;
        if(!list.childNodes.length)list.append('PDF для этого рейса не найден');
        files.replaceChildren(list);
      }catch(e){
        if(epoch===Api.getSessionEpoch())files.replaceChildren(action('Загрузить накладную повторно','',load));
      }
    };
    // A detail response changes on refresh. Avoid loading for every keystroke.
    files.append(action('Накладная PDF','field-load',load));
  }

  function detail(panel,row,wh,doc){
    const main=panel.querySelector('.detail-head');
    const facts=panel.querySelector('.facts');
    const controls=panel.querySelector('.wh-act-grid');
    const metrics=facts.querySelectorAll('b');
    if(wh){
      const site=views.hooks.getWarehouses().find(w=>w.id===row.warehouse_id);
      text(main.querySelector('small'),[site?.name,day(row.ship_on)].filter(Boolean).join(' · '));
      const items=views.jobDetailCache[row.id]?.job?.items||[];
      if(!items.length||items.some(x=>x.unit&&!/^уп[.]?$/i.test(x.unit)))text(metrics[0],'—');
      text(metrics[1],doc?.weight_kg==null?'—':fmt(doc.weight_kg)+' кг');
      const pdf=panel.querySelector('.line-box button[onclick*="openFile"]')?.closest('.line-box');
      if(pdf&&pdf.parentElement?.parentElement===panel){
        text(pdf.querySelector('span'),'Версия '+doc.version);
        pdf.parentElement.classList.add('field-wh-pdf');
        controls.before(pdf.parentElement);
      }
      const history=panel.lastElementChild;
      if(history?.querySelector(':scope > span')?.textContent==='История статусов'){
        const more=document.createElement('details');
        more.innerHTML='<summary>История статусов</summary>';
        history.querySelector('span').remove();
        panel.append(more);more.append(history);
      }
      if(row.state==='issue')panel.querySelector('.optrack')?.remove();
    }else{
      text(main.querySelector('small'),[day(row.scheduled_on),row.delivery_window].filter(Boolean).join(' · '));
      text(metrics[1],row.weight_kg==null?'—':fmt(row.weight_kg)+' кг');
      const links=panel.querySelector('.cour-link-row');
      const info=panel.querySelector('.detail-box');
      const fields=info.querySelectorAll('.detail-kv');
      const addr=document.createElement('strong');
      addr.className='field-address';addr.textContent=row.address||'Адрес не указан';
      main.after(addr,links,info);
      fields[2]?.remove();fields[3]?.remove();
      for(const field of [...fields].slice(4)){
        const value=field.querySelector('b');
        const n=parseFloat(value.textContent);
        if(Number.isFinite(n))text(value,fmt(n)+' '+value.textContent.split(' ').at(-1));
      }
      if(row.lat!=null&&row.lng!=null){
        links.append(action('На карте','field-map',()=>{switchTab('map');flyToOrder(row.id)}));
      }
      courierFiles(panel,row);
    }
    const note=document.createElement('p');
    note.className='field-tip';
    note.textContent={
      new:'Сверьте накладную и дату перед приёмом.',
      accepted:'Начните сборку, когда возьмётесь за заказ.',
      picking:'Сверьте артикулы и количество по каждой позиции.',
      packed:'Подтвердите отгрузку после передачи товара.',
      issue:'Устраните проблему и верните задание в работу.',
      planned:'Выезд доступен после подтверждения отгрузки складом.',
      in_transit:'При вручении части груза выберите «Частично».'
    }[row.state]||'';
    if(note.textContent)controls?.before(note);
    if(wh&&controls.querySelector('[data-wh-act="shipped"]'))text(controls.querySelector('[data-wh-act="shipped"]'),'Подтвердить отгрузку');
  }

  function attach(wh){
    const name=wh?'warehouse':'courier';
    const pane=document.getElementById('pane-'+name);
    const enabled=()=>state.live&&(wh?getCaps().isPureWarehouse:getCaps().isPureCourier);
    const render=wh?'renderWarehouse':'renderCourier';
    const select=wh?'selectJob':'selectShipment';
    const selected=wh?'selectedJobId':'selectedShipId';
    const query=wh?'whQuery':'courQuery';
    const tab=wh?'whTab':'courTab';
    const hook=wh?'getRawJobs':'getRawShipments';
    const data=views.hooks[hook];
    const native=views[render].bind(views);
    let opened,returnTab,offset=0;
    views.hooks[hook]=()=>enabled()?data().slice().sort(byDate):data();
    if(wh){
      // The native renderer inserts the fallback pack count directly as HTML.
      // Keep arbitrary invoice text out of that slot. It is shown via textContent above.
      const docs=views.hooks.getRawDocs;
      views.hooks.getRawDocs=()=>enabled()?docs().map(d=>({...d,packs_text:''})):docs();
    }

    function back(){
      opened=null;pane.classList.remove('field-open');
      if(returnTab){
        views[tab]=returnTab;returnTab=null;
        views[render]();
      }
      const card=pane.querySelector('.ocard.sel');
      card?.setAttribute('aria-expanded','false');
      window.scrollTo(0,offset);
      card?.focus({preventScroll:true});
      card?.scrollIntoView({block:'nearest'});
    }
    function reset(){
      views[tab]='all';views[query]='';
      if(wh)views.whWarehouseFilter='all';
    }
    const choose=views[select].bind(views);
    views[select]=id=>{
      if(!enabled())return choose(id);
      // A link from the map/notifications must still work when a filter hid the stop.
      if(![...pane.querySelectorAll('.ocard')].some(c=>c.dataset.entityId===id))reset();
      if(mobile.matches)offset=window.scrollY;
      returnTab=null;
      opened=id;
      views[selected]=id;
      views[render]();
      if(mobile.matches){
        window.scrollTo(0,0);
        pane.querySelector('.field-back')?.focus({preventScroll:true});
      }else if(!pane.querySelector('.ocard.sel')?.matches(':hover'))pane.querySelector('.ocard.sel')?.scrollIntoView({block:'nearest'});
    };

    views[render]=()=>{
      if(!enabled())return native();
      const prev=pane.querySelector('input[type=search]');
      const focused=prev&&document.activeElement===prev;
      const cursor=focused&&[prev.selectionStart,prev.selectionEnd];
      const scroll=pane.querySelector('.chips')?.scrollLeft||0;
      const before=pane.classList.contains('field-open');
      const rows=new Map(data().map(r=>[r.id,r]));
      // Keep a selected job open through accepted → picking → packed, even if
      // it was opened from "Новые". Return to that queue on Back or shipment.
      if(wh&&opened&&mobile.matches&&views[tab]!=='all'){
        const status=rows.get(opened)?.state;
        if(views._busy.has('wh-'+opened+'-'+status)){
          if(status==='shipped'){
            views[tab]=returnTab||views[tab];returnTab=null;
          }else if(views.WH_STATES[status]){
            returnTab=returnTab||views[tab];
            views[tab]=views.WH_STATES[status].group;
          }
        }
      }
      if(!mobile.matches)returnTab=null;
      native();
      pane.classList.add('field-pane');
      const selectedRow=pane.querySelector('.ocard.sel');
      const picked=selectedRow?.dataset.entityId;
      if(opened!==picked)opened=null;
      pane.classList.toggle('field-open',Boolean(opened));
      const docs=new Map(state.rawDocs.map(d=>[d.id,d]));
      const chips=pane.querySelector('.chips');
      chips.scrollLeft=scroll;
      const current=chips.querySelector('[aria-pressed=true]');
      if(current){
        const delta=current.getBoundingClientRect().left-chips.getBoundingClientRect().left;
        if(delta<0||delta+current.offsetWidth>chips.clientWidth)chips.scrollLeft+=delta-8;
      }
      const box=pane.querySelector('input[type=search]');
      box.placeholder=wh?'Накладная, инструкция или дата':'Адрес, телефон, ЦБ или имя';
      box.ariaLabel=box.placeholder;
      if(focused){box.focus({preventScroll:true});box.setSelectionRange(...cursor)}
      if(!wh){
        const map=pane.querySelector('.opstats button:last-child em');
        text(map,'адресов на карте');
      }
      const cards=pane.querySelectorAll('.ocard');
      for(const card of cards){
        const row=rows.get(card.dataset.entityId);
        improveList(card,row,docs.get(row.document_version_id),wh);
      }
      const filters=views[query]||views[tab]!=='all'||(wh&&views.whWarehouseFilter!=='all');
      if(filters&&!cards.length){
        const empty=pane.querySelector('.empty-state');
        empty.replaceChildren('Совпадений нет',action('Сбросить фильтры','field-clear',()=>{reset();views[render]()}));
      }
      const panel=pane.querySelector('.detail-card');
      if(panel&&picked){
        const row=rows.get(picked);
        const ret=action(wh?'← К заданиям':'← К рейсам','field-back',back);
        panel.before(ret);
        detail(panel,row,wh,docs.get(row.document_version_id));
      }
      if(before&&!opened&&state.tab===name&&mobile.matches)back();
    };
  }
  attach(true);attach(false);


  // Only deliberate taps submit a final status. Calling the API still runs all
  // server-side checks (warehouse scope, shipment assignment and dispatch gate).
  const finalActions={
    shipped:['Отгрузить со склада?','Товар передан курьеру, перевозчику или получателю?','Подтвердить отгрузку'],
    delivered:['Заказ вручён полностью?','Если передана только часть, отмените и выберите «Частично».','Да, вручён'],
    failed:['Получатель отказался?','Рейс закроется без вручения товара.','Зафиксировать отказ']
  };
  document.addEventListener('click',event=>{
    const button=event.target.closest('.field-pane.active [data-wh-act],.field-pane.active [data-cour-act]');
    if(!button)return;
    const key=button.dataset.whAct||button.dataset.courAct;
    const prompt=finalActions[key];
    if(!prompt)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(document.querySelector('.field-confirm'))return;
    const panel=button.closest('.detail-card');
    const dlg=document.createElement('dialog');
    dlg.className='field-confirm';dlg.setAttribute('aria-labelledby','fieldQuestion');
    const reference=panel.querySelector('h2').textContent;
    const address=panel.querySelector('.field-address')?.textContent;
    dlg.innerHTML=`<form method="dialog"><h2 id="fieldQuestion">${prompt[0]}</h2>
      <b>${esc([reference,address].filter(Boolean).join(' · '))}</b><p>${prompt[1]}</p>
      <button value="ok" class="btn ${key==='failed'?'danger':'pri'}">${prompt[2]}</button>
      <button value="cancel" class="btn ghost" autofocus>Отмена</button></form>`;
    dlg.onclose=()=>{
      dlg.remove();
      if(dlg.returnValue!=='ok')return;
      if(!button.isConnected||!button.closest('.pane.active'))return showToast('Данные обновились. Проверьте карточку.');
      button.onclick();
    };
    document.body.append(dlg);dlg.showModal();
  },true);

  const save=views.savePartialReceipt.bind(views);
  views.savePartialReceipt=async id=>{
    if(!getCaps().isPureCourier)return save(id);
    const rows=document.getElementById('partRcptRows');
    if(!rows||rows.ariaBusy==='true')return;
    const inputs=[...rows.querySelectorAll('input[data-item-id]')];
    const invalid=inputs.find(i=>!i.value||!i.checkValidity()||Math.abs(i.valueAsNumber*1000-Math.round(i.valueAsNumber*1000))>1e-6);
    if(invalid){invalid.focus();return showToast('Введите количество от 0 до плана, не более трёх знаков после запятой')}
    if(inputs.every(i=>i.valueAsNumber===0))return showToast('При полном отказе используйте «Отказ» в карточке рейса');
    if(inputs.every(i=>i.valueAsNumber===Number(i.max)))return showToast('Если вручено всё, подтвердите вручение в карточке рейса');
    rows.ariaBusy='true';
    try{await save(id)}finally{rows.ariaBusy='false'}
  };
})();
