/* 020. Read-only projections, scoped by the server before entering this tab. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const filters = new Map();
  const panes = new Set();
  const board = () => state.me?.board || {};
  const join = (...values) => values.filter(Boolean).join(' · ');
  const iso = d => d && d.split('-').reverse().join('.');
  const plurals = new Intl.PluralRules('ru');
  const records = n => n+' '+({one:'запись',few:'записи'}[plurals.select(n)]||'записей');
  const status = s => ({done:'Завершён',work:'В работе',new:'Новый',cancel:'Отменён',
    cancelled:'Отменён',delivered:'Доставлен',delivering:'В пути',awaiting_packaging:'Ожидает сборки',
    awaiting_deliver:'Ожидает отгрузки',arbitration:'Спор',driver_pickup:'У курьера',
    returned:'Возвращён',partially_returned:'Частичный возврат'})[s] || s;
  const feeds = {ozonFeed:'Ozon', yandex:'Яндекс Маркет', dealerFeed:'Дилеры', portal:'Заявки', routes:'*'};
  const matches = (key,r) => feeds[key] === '*' || r.channel === feeds[key];
  const items = r => Array.isArray(r.items) ? r.items : [];
  function stamp(value) {
    if (!value) return 'нет данных';
    const dt = new Date(value.replace(' UTC','Z').replace(' ','T'));
    if (!Number.isFinite(dt.getTime())) return 'время неизвестно';
    return dt.toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',
      hour:'2-digit',minute:'2-digit'});
  }
  window.countFeed020 = key => feeds[key] && board().rows?.filter(r=>r.active && matches(key,r)).length;
  window.external020 = () => {
    const orders=[], shipments=[];
    for(const r of board().rows||[]) {
      if(r.channel==='Заявки')continue;
      const id='ext-'+r.id;
      const stage=!r.active?(/отмен|cancel|return/i.test(r.status)?'cancelled':'delivered'):
        /в пути|у курьера|delivering|driver_pickup/i.test(r.status)?'in_transit':'planned';
      const run={id,marketOnly:!r.delivery,order_id:id,courier_id:r.driver||null,courierName:r.driver,method:'courier',
        scheduled_on:r.day,delivery_window:r.window,recipient:r.name,phone:r.phone,address:r.address,
        number_1c:r.cb,state:stage,lat:r.pt?.[1],lng:r.pt?.[0],packs_text:r.packs};
      // A marketplace posting on its own is not an assigned courier trip.
      const runs=r.delivery || r.pt ? [run] : [];
      shipments.push(...runs);
      orders.push({id,delivery:Boolean(r.delivery),channel:r.channel,number:r.number,cb:r.cb,client:r.name||'',address:r.address||'',
        phone:r.phone||'',itemsSummary:r.packs || items(r).map(i=>i.name||i.art||i.offer).join(', '),
        picks:[],docs:[],shipments:runs,state:!r.active?(stage==='cancelled'?'cancelled':'closed'):'new',
        scheduledOn:r.day,rawStatus:r.status,sourceStatus:status(r.status),external:true});
    }
    return {orders,shipments};
  };
  function journal(key,b,f) {
    if(key==='journal'){
      if(!Object.hasOwn(b.books,f.branch))f.branch=Object.keys(b.books)[0];
      return [['Дата','№ заказа','Тип','Категория','Источник','м²','Способ оплаты','Приход','Расход','Сейф'],
        [...(b.books[f.branch]||[])].reverse()];
    }
    if(key==='shiplog')return [['Дата','Заказ','Собран','Отгружен'],[...b.warehouse].reverse()];
    if(key==='stock')return [['Артикул','Наименование','Формат','Покрытие',
      ...(['tver','warehouse2'].includes(b.profile)?['Тверь','Резерв Тверь']:
        ['Москва','Тверь','Резерв Москва','Резерв Тверь'])],b.stock];
    if(key==='assignlog')return [['Дата','Поручение','Срок','Ответственный','Статус'],[...b.tasks].reverse()];
    if(key==='unassigned')return [['Организация','Контакт','Телефон','Адрес','В источнике'],b.unassigned];
  }
  const option = (v,title,chosen) => '<option value="'+esc(v)+'" '+(chosen===v?'selected':'')+'>'+esc(title)+'</option>';
  const listText = r => [r.number,r.cb,r.address,r.phone,r.name,r.person,r.driver,r.packs,r.status,
    status(r.market),...items(r).flatMap(i=>[i.name,i.art,i.offer])].join(' ').toLowerCase();
  function draw(key,pane,f) {
    const b=board();
    const sheet=journal(key,b,f);
    const q=f.q.toLowerCase().trim();
    let rows;
    if(sheet){
      rows=sheet[1].filter(r=>!q||r.join(' ').toLowerCase().includes(q));
    }else{
      rows=(b.rows||[]).filter(r=>matches(key,r)&&(!q||listText(r).includes(q))
        &&(!f.driver||f.driver===r.driver)
        &&({all:true,active:r.active,pdf:r.doc,check:r.different,free:!r.driver}[f.mode]));
      rows.sort((a,b)=>+b.active-+a.active||String(b.day||b.created||'').localeCompare(a.day||a.created||''));
    }
    const last=Math.max(0,Math.ceil(rows.length/50)-1);
    f.page=Math.min(f.page,last);
    const slice=rows.slice(f.page*50,f.page*50+50);
    const table=()=>'<div class="s20-table"><table><thead><tr>'+sheet[0].map(t=>'<th>'+esc(t)+'</th>').join('')+
      '</tr></thead><tbody>'+slice.map(row=>'<tr>'+row.map(v=>'<td>'+esc(String(v??''))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
    const list=()=>'<div class="s20-list">'+slice.map(r=>'<button class="s20-row" data-id="'+esc(r.id)+'">'+
      '<div><b>'+esc(r.number)+'</b><small>'+esc(join(r.shop||r.channel,r.cb,r.doc&&'PDF'))+'</small></div>'+
      '<div><strong>'+esc(r.address||r.name||items(r)[0]?.name||'Адрес не указан')+'</strong><small>'+
      esc(join(iso(r.day),r.window,r.driver||!r.delivery&&key!=='portal'&&'Нет рейса в доставке',r.name))+'</small></div>'+
      '<span class="'+(r.different?'warn':r.active?'live':'')+'">'+esc(join(r.different&&'Сверить',status(r.status))||'Без статуса')+
      '</span></button>').join('')+'</div>';
    pane.querySelector('.s20-content').innerHTML=rows.length?(sheet?table():list()):
      '<div class="s20-empty">Нет записей по заданным условиям</div>';
    pane.querySelector('.s20-page').innerHTML='<span>'+records(rows.length)+'</span>'+(last?
      '<button data-step="-1" '+(!f.page?'disabled':'')+'>Назад</button>'+(f.page+1)+' / '+(last+1)+
      '<button data-step="1" '+(f.page===last?'disabled':'')+'>Дальше</button>':'');
  }
  window.renderFeed020 = key => {
    if(!state.live)return;
    const b=board(), pane=$('pane-'+key);
    const f=filters.get(key)||{q:'',driver:'',mode:'all',page:0,branch:''};
    filters.set(key,f);panes.add(pane);
    const sheet=journal(key,b,f);
    const drivers=[...new Set((b.rows||[]).filter(r=>matches(key,r)).map(r=>r.driver).filter(Boolean))].sort();
    if(!drivers.includes(f.driver))f.driver='';
    const source=join('Таблицы '+stamp(b.sheetsAt),key==='ozonFeed'&&'Ozon '+stamp(b.ozonAt),
      key==='yandex'&&'Маркет '+stamp(b.marketAt),key==='journal'&&b.month);
    const stale=[b.sheetsAt,key==='yandex'&&b.marketAt,key==='ozonFeed'&&b.ozonAt].some(t=>
      t&&Date.now()-new Date(t.replace(' UTC','Z').replace(' ','T')).getTime()>7200000);
    pane.innerHTML='<div class="s20-bar"><input type="search" aria-label="Поиск по разделу" placeholder="'+
      (sheet?'Поиск по таблице':'Номер, ЦБ, адрес, клиент, товар')+'" value="'+esc(f.q)+'">'+
      (sheet?'':'<select aria-label="Состояние" data-field="mode">'+
        Object.entries({all:'Все заказы',active:'В работе',...(key==='portal'?{}:{pdf:'С накладной',free:'Без курьера',check:'Сверить статус'})})
        .map(([v,n])=>option(v,n,f.mode)).join('')+'</select>')+
      (drivers.length?'<select aria-label="Курьер" data-field="driver">'+option('','Все курьеры',f.driver)+drivers.map(n=>option(n,n,f.driver)).join('')+'</select>':'')+
      (key==='journal'?'<select aria-label="Точка" data-field="branch">'+Object.keys(b.books).map(k=>option(k,k,f.branch)).join('')+'</select>':'')+
      '<button data-reset>Сбросить</button></div><div class="s20-meta"><small>'+esc(source)+' · МСК'+(stale?' · Проверьте обновление':'')+'</small>'+
      '<div class="s20-page"></div></div><div class="s20-content"></div>';
    const render=()=>draw(key,pane,f);
    pane.querySelector('input').oninput=e=>{f.q=e.target.value;f.page=0;render()};
    pane.onchange=e=>{const field=e.target.dataset.field;if(field){f[field]=e.target.value;f.page=0;render()}};
    pane.onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      if(btn.hasAttribute('data-reset')){filters.delete(key);window.renderFeed020(key)}
      if(btn.dataset.step){f.page+=Number(btn.dataset.step);render();window.scrollTo(0,0)}
      if(btn.dataset.id)window.openFeedOrder020(btn.dataset.id);
    };
    render();
  };
  const pdf=demo.locked;
  window.openFeedOrder020 = id => {
    if(!state.live)return;
    const r=board().rows?.find(row=>row.id===id.replace(/^ext-/,''));
    if(!r)return showToast('Обновите список заказов');
    const card=$('modalBody');
    card.classList.add('wide-m');
    const fields=[
      ['Источник',join(r.channel,r.shop)],['Статус',status(r.status)],['На площадке',status(r.market)],
      ['Доставка',join(iso(r.day),r.window)],['Курьер',r.driver],['Накладная',r.cb],
      ['Заказчик',r.name],['Контакт',r.person],['Телефон',r.phone],['Адрес',r.address],
      ['Способ',r.method],['Оплата',r.payment],['Упаковки',r.packs]];
    card.innerHTML='<div class="sh-head"><h2>№ '+esc(r.number)+'</h2><button class="xbtn" aria-label="Закрыть" onclick="closeModal()">×</button></div>'+
      '<p class="s20-note">'+esc(join('Только чтение',r.different&&'Статусы расходятся',!r.delivery&&r.channel!=='Заявки'&&'Рейс пока не найден'))+'</p>'+
      '<dl class="s20-fields">'+fields.filter(([,v])=>v).map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl>'+
      items(r).map(i=>'<div class="s20-item"><b>'+esc(i.name||i.art||i.offer||'Позиция')+'</b><small>'+
        esc(join(i.art||i.offer,i.format,i.qty&&'Кол-во '+i.qty,i.packs&&i.packs+' уп.',i.sqm&&i.sqm+' м²',i.kg&&i.kg+' кг',i.wh))+'</small></div>').join('')+
      '<div class="s20-actions">'+(r.doc?'<button class="btn pri" data-pdf>Скачать PDF</button>':'')+
        (r.pt&&getCaps().canSeeMap&&state.tab!=='map'?'<button class="btn" data-location>На карте</button>':'')+'</div>';
    $('modal').classList.add('show');
    const download=card.querySelector('[data-pdf]');
    if(download)download.onclick=()=>pdf(r,download);
    const location=card.querySelector('[data-location]');
    if(location)location.onclick=()=>window.companyMap(['ext-'+r.id]);
  };
  window.clearFeed020=()=>{
    filters.clear();
    for(const pane of panes){pane.replaceChildren();pane.onclick=pane.onchange=null}
    panes.clear();
    if($('modalBody').querySelector('.s20-fields')){closeModal();$('modalBody').replaceChildren()}
  };
  // Do not steal focus or reset a manager's draft on a scheduled refresh.
  })();
