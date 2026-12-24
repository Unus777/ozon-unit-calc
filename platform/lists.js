// Projections of the manager's current session. No extra reads, exports or writes.
(() => {
  'use strict';
  const allowed = () => ADMIN() && !DEALER_MODE() && store.get('ozon_key') && store.get('ozon_cid');
  const batch = 40;
  const defaults = () => ({q:'', source:'', from:'', to:'', stage:'', limit:batch});
  const filters = {ledger:defaults(), recipients:defaults()};
  const columns = [['','Всего'],['work','В работе'],['done','Доставлено'],['cancel','Отменено']];
  const clean = value => String(value ?? '').trim().replace(/\s+/g,' ');
  const fold = value => clean(value).toLowerCase().replace(/ё/g,'е');
  const digits = s => s.replace(/\D/g,'');
  const safeLabel = value => clean(value).replace(/(?:\+?\d[ ().-]*){10,}/g,'•••');
  const meta = r => [r.id, r.cb].filter(Boolean).map(e).join(' · ');
  const status = r => `<span class="pl-status pl-${r.stage}">${e(r.label)}</span>`;

  function project(p, d, dealer) {
    const source = dealer ? 'dealer' : srcOfPosting(p.posting_number,p);
    const id = String(dealer ? d.posting : p.posting_number);
    const fbs = !dealer && isFbs(p);
    const state = dealer ? dlState(d) : fbs ? null : cardState(p);
    const kind = fbs ? (p.status==='cancelled'?'cancel':p.status==='delivered'?'done':'work') : state.cat || state.k;
    const label = fbs ? stage(p.status)[1][0] : state.chip || state.label;
    const date = (dealer ? dayIso(dealerOf(d).ordered) : tsDay(p.in_process_at || p.created_at)) || '';
    const name = safeLabel(p?.customer?.name || p?.addressee?.name || deliveryDetails(d?.comment).ozon?.customer || d?.recipient);
    const address = safeLabel(d?.address || p?.customer?.address?.address_tail || p?.customer?.address?.city);
    const raw = clean(d?.phone || p?.customer?.phone || p?.addressee?.phone).replace(/^'/,'');
    const number = digits(raw).replace(/^8(?=\d{10}$)/,'7');
    const full = /^[+\d ().-]+$/.test(raw) && /^7\d{10}$/.test(number) && !d?.ext;
    // Masked/relay numbers and orders without a usable phone remain separate.
    const group = full && name ? number + ':' + fold(name) : '#' + id;
    const phone = number.length >= 4 ? '••• ' + number.slice(-4) : '';
    const cb = clean(d?.cb);
    const terms = fold([id,cb,p?.order_number,name,address,number].join(' '));
    return {source,id,fbs,date,name,address,cb,phone,terms,group,label,stage:['done','cancel'].includes(kind)?kind:'work'};
  }

  function records() {
    const byId = new Map();
    for (const p of ORDERS) {
      if (!p?.posting_number) continue;
      const r = project(p, DELIV[p.posting_number], false);
      byId.set(r.id,r);
    }
    for (const d of DROWS) if (isDealerRow(d)) byId.set(String(d.posting), project(null,d,true));
    return [...byId.values()].sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }

  function match(q) {
    const n = digits(q);
    const term = n.length >= 4 && /^[+\d ().-]+$/.test(q) ? n.replace(/^8(?=\d{10}$)/,'7') : fold(q);
    return r => r.terms.includes(term);
  }

  function orderLink(r) {
    return r.fbs ? `<b>${meta(r)}</b>` :
      `<button type="button" class="pl-link" data-pl-order="${e(r.id)}">${meta(r)} ${ic('chev','s')}</button>`;
  }

  function ledger(rows, f) {
    const shown = rows.filter(r => !f.stage || r.stage===f.stage);
    const stats = columns.map(([id,text]) => `<button type="button" class="pl-${id}" data-pl-stage="${id}" aria-pressed="${id===f.stage}">
      <span>${text}</span><b>${id ? rows.filter(r => r.stage===id).length : rows.length}</b></button>`).join('');
    const body = shown.slice(0,f.limit).map(r => `<tr>
      <td>${isoToRu(r.date)||'Без даты'}</td>
      <td>${orderLink(r)}</td><td>${e(SOURCES[r.source].label)}${r.fbs?' · FBS':''}</td>
      <td>${e(r.name || r.phone || '—')}</td><td>${status(r)}</td></tr>`).join('');
    return `<div class="pl-stats">${stats}</div>
      <p class="pl-hint">По дате заказа · Только загруженные отправления и заказы дилеров. FBS учитывается как складская отгрузка.</p>
      ${body ? `<table><thead><tr><th>Дата заказа</th><th>Заказ · ЦБ</th><th>Канал</th><th>Получатель</th><th>Статус</th></tr></thead>
      <tbody>${body}</tbody></table>${more(shown.length,f.limit)}` : empty()}`;
  }

  function recipients(rows, f, opened) {
    const grouped = new Map();
    for (const r of rows) {
      if (r.fbs || !(r.name || r.phone || r.address)) continue;
      if (!grouped.has(r.group)) grouped.set(r.group,[]);
      grouped.get(r.group).push(r);
    }
    const matches = match(f.q);
    const groups = [...grouped.values()].filter(list => list.some(matches));
    const body = groups.slice(0,f.limit).map(list => {
      const first = list[0];
      const title = first.name || (first.phone ? 'Получатель ' + first.phone : first.address);
      const note = [first.name && first.phone, (first.name || first.phone) && first.address].filter(Boolean).join(' · ');
      const history = list.map(r => `<div class="pl-item"><div>${orderLink(r)}
        <small>${e(SOURCES[r.source].label)} · ${isoToRu(r.date)||'Без даты'}${r.address?' · '+e(r.address):''}</small></div>${status(r)}</div>`).join('');
      return `<details data-pl-group="${e(first.id)}" ${opened.has(first.id)?'open':''}>
        <summary><span class="pl-avatar">${first.name ? e(first.name.slice(0,1).toUpperCase()) : ic('user','s')}</span>
        <span class="pl-name"><b>${e(title)}</b><small>${e(note)}</small></span>
        <span class="pl-count">${list.length}<small>${isoToRu(first.date)||'Без даты'}</small></span>${ic('chev','s')}</summary>
        <div class="pl-history">${history}</div></details>`;
    }).join('');
    return `<p class="pl-hint">Получателей · ${groups.length}. Заказы объединены по имени и полному телефону. При нехватке данных они показаны отдельно.</p>
      ${body ? `<div class="pl-head"><span>Получатель и адрес</span><span>Заказы</span></div>${body}${more(groups.length,f.limit)}` : empty()}`;
  }

  function more(count,limit) {
    return limit<count ? `<button class="pl-more" type="button" data-pl-more>Показать ещё · ${limit} из ${count}</button>` : '';
  }
  function empty() { return '<div class="pl-empty">По этим фильтрам записей нет</div>'; }

  function controls(view, f) {
    const opts = Object.entries(SOURCES).map(([id,src]) =>
      `<option value="${id}" ${id===f.source?'selected':''}>${e(src.label)}</option>`).join('');
    const dates = view==='ledger' ? `<label>С<input type="date" name="from" value="${e(f.from)}"></label>
      <label>По<input type="date" name="to" value="${e(f.to)}"></label>` : '';
    return `<div class="pl-tools"><label class="pl-search">${ic('search','s')}<input type="search" name="q" aria-label="Поиск" autocomplete="off" placeholder="Имя, телефон, заказ, ЦБ, адрес" value="${e(f.q)}"></label>
      <select aria-label="Канал" name="source"><option value="">Все каналы</option>${opts}</select>${dates}
      <button type="button" data-pl-reset>Сбросить</button></div><div class="pl-content"></div>`;
  }

  window.resetPlatformLists = () => Object.assign(filters,{ledger:defaults(),recipients:defaults()});
  function locked(host) {
    window.resetPlatformLists();
    host.innerHTML = '<div class="pl-empty">Для просмотра подключите доставку и Ozon в настройках менеджера.</div>';
  }

  window.platformList = (view, host) => {
    if (!allowed()) return locked(host);
    const f = filters[view];
    let panel = host.querySelector('.pl-panel');
    if (!panel || panel.dataset.plView!==view) {
      panel = document.createElement('section');
      panel.className = 'pl-panel';
      panel.dataset.plView = view;
      panel.innerHTML = controls(view,f);
      host.replaceChildren(panel);
    }
    const rows = records();
    const out = panel.querySelector('.pl-content');
    function update() {
      if (!allowed()) return locked(host);
      const focus = out.contains(document.activeElement) ? document.activeElement : null;
      const opened = new Set([...out.querySelectorAll('details[open]')].map(d=>d.dataset.plGroup));
      const selected = rows.filter(r => !f.source || r.source===f.source);
      if (view==='recipients') out.innerHTML = recipients(selected,f,opened);
      else if (f.from && f.to && f.from > f.to) out.innerHTML = '<div class="pl-empty">Начало периода позже окончания. Уточните даты.</div>';
      else out.innerHTML = ledger(selected.filter(match(f.q)).filter(r =>
        (!f.from || r.date>=f.from) && (!f.to || r.date && r.date<=f.to)),f);
      if (focus) {
        const attr = ['data-pl-stage','data-pl-order','data-pl-more'].find(k => focus.hasAttribute(k));
        if (attr) {
          const same = [...out.querySelectorAll('['+attr+']')].find(x => x.getAttribute(attr)===focus.getAttribute(attr));
          same?.focus({preventScroll:true});
        } else if (focus.matches('summary')) {
          const group = focus.closest('details').dataset.plGroup;
          const same = [...out.querySelectorAll('details')].find(d => d.dataset.plGroup===group);
          same?.querySelector('summary').focus({preventScroll:true});
        }
      }
    }
    panel.oninput = ev => {
      const k = ev.target.name;
      if (!['q','from','to','source'].includes(k)) return;
      f[k] = ev.target.value;
      f.limit = batch;
      update();
    };
    panel.onclick = ev => {
      if (!allowed()) return locked(host);
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-pl-reset')) {
        Object.assign(f,defaults());
        panel.querySelectorAll('input,select').forEach(el => {el.value=''});
      } else if (b.hasAttribute('data-pl-stage')) {
        f.stage = b.dataset.plStage;
        f.limit = batch;
      } else if (b.hasAttribute('data-pl-more')) f.limit+=batch;
      else if (b.hasAttribute('data-pl-order')) {
        const id = b.dataset.plOrder;
        if (DROWS.some(r=>r.posting===id && isDealerRow(r))) return openDealer(id);
        const index = ORDERS.findIndex(p=>p.posting_number===id);
        if (index!==-1 && !isFbs(ORDERS[index])) return openSheet(index);
        return window.platformList(view,host);
      } else return;
      update();
    };
    update();
  };
})();
