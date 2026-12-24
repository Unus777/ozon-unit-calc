/* Табличные кассовые отчёты для режима компании. Движения и переходящие
   остатки рассчитывает сервер. Фильтры меняют только видимые строки и CSV. */
(() => {
  'use strict';
  const qty = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 3});
  const shortName = b => b.name.replace(/^Шоу-рум\s+/i, '').replace(/\s*\([^)]+\)/g, '');
  const yearMonth = () => Cashbook.year + '-' + String(Cashbook.month).padStart(2, '0');
  const monthLabel = () => MONTHS[Cashbook.month - 1] + ' ' + Cashbook.year;
  const sum = (rows, key, factor = 100) => rows.reduce(
    (total, r) => total + Math.round((Number(r[key]) || 0) * factor), 0
  ) / factor;
  const money = (v, zero = '—') => v ? fmtRub(v) : zero;
  const numCell = (content, tone = '') => `<td class="ct-amount ${tone}">${content}</td>`;
  const balance = n => numCell(fmtRub(n), n < 0 ? 'ct-negative' : 'ct-strong');
  const heading = cells => `<thead><tr>${cells.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>`;
  const chip = (label, warning = false) => `<span class="ct-flag ${warning ? 'ct-warn' : ''}">${esc(label)}</span>`;
  const amount = (label, value, tone = '') => `<div><span>${label}</span><b class="${tone}">${value}</b></div>`;
  const safe = n => amount('Сейф', fmtRub(n), n < 0 ? 'ct-negative' : '');
  const select = (id, label, pairs, selected) => `<select id="${id}" aria-label="${label}">${pairs.map(([value, name]) =>
    `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(name)}</option>`
  ).join('')}</select>`;

  // Preserve typed numbers, quote all cells and neutralize spreadsheet commands.
  function csvCell(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value).replace('.', ',');
    const text = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ');
    const prefix = /^[\s\u200b-\u200f\u2060]*[=+@\-＝＋＠－]/u.test(text) ? "'" : '';
    return '"' + prefix + text.replaceAll('"', '""') + '"';
  }
  function download(rows, code) {
    const body = rows.map(r => r.map(csvCell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', body], {type: 'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Алмалы-${code}-${yearMonth()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function summaryView(all) {
    const labels = ['Точка', 'Продажи', 'Площадь, м²', 'Цена, ₽/м²', 'Расходы', 'Инкассация', 'Сейф в начале', 'Сейф в конце', 'Электронные', 'Операции'];
    const totals = {
      revenue: all.totalRevenue, m2Net: all.totalM2, avgPriceM2: all.avgPriceM2,
      expensesTotal: state.live ? Number(state.liveCashbookSummary.totals.expenses_total) : all.totalExpenses,
      inkass: all.totalInkass, openingSafe: sum(all.list, 'openingSafe'),
      closingSafe: all.totalSafe, closingElec: all.totalElec,
      count: all.list.reduce((s, b) => s + b.rows.length, 0)
    };
    const cells = b => [
      b.revenue, b.m2Net, b.avgPriceM2, b.expensesTotal, b.inkass, b.openingSafe,
      b.closingSafe, b.closingElec, b.rows?.length ?? b.count
    ];
    const renderCells = b => cells(b).map((value, i) => {
      if (i === 6 || i === 7) return balance(value);
      if (i === 8 || i === 1) return numCell(qty.format(value));
      return numCell(i === 2 && b.m2Net <= 0 ? '—' : fmtRub(value), i === 0 && value ? 'ct-positive' : '');
    }).join('');
    const rows = all.list.map(b => `<tr data-branch="${esc(b.branch.code)}">
        <th scope="row"><button type="button" class="ct-link" data-book="${esc(b.branch.code)}">${esc(shortName(b.branch))} <span aria-hidden="true">→</span></button>
        ${b.branch.closed ? chip('Закрыто') : ''}${b.pendingFixes ? chip('Правки · ' + b.pendingFixes, true) : ''}
        ${b.errCount ? chip('Ошибки · ' + b.errCount, true) : ''}</th>
        ${renderCells(b)}</tr>`).join('');
    return {
      html: `<div class="ct-metrics">${amount('Продажи', fmtRub(totals.revenue), 'ct-positive')}
        ${amount('Расходы', fmtRub(totals.expensesTotal))}${safe(totals.closingSafe)}
        ${amount('Электронные', fmtRub(totals.closingElec))}</div>
        <section class="ct-panel"><div class="ct-caption"><h2>Сводка по точкам</h2><span>${monthLabel()}</span></div>
        <div class="ct-scroll" tabindex="0" role="region" aria-label="Сводка по точкам">
        <table class="company-summary">${heading(labels)}<tbody>${rows}</tbody>
        <tfoot><tr><th scope="row">Итого</th>${renderCells(totals)}</tr></tfoot></table></div>
        <p class="ct-note">Выберите точку, чтобы открыть журнал. В продажи входит только категория «Продажа». Инкассация уже включена в расходы.</p></section>`,
      csv: () => [labels, ...all.list.map(b => [b.branch.name, ...cells(b)]), ['Итого', ...cells(totals)]]
    };
  }

  function enrich(res) {
    const raw = new Map((state.liveCashbookStatements?.[res.branch.code]?.entries || []).map(e => [e.id, e]));
    const payments = new Map(state.rawPayments.filter(p => p.cashbook_entry_id).map(p => [p.cashbook_entry_id, p.order_id]));
    const orders = new Map(getCaps().canSeeOrders ? state.orders.map(o => [o.id, o]) : []);
    return res.rows.map(row => {
      const original = raw.get(row.id);
      const order = orders.get(row.orderId || payments.get(row.id));
      const orderLabel = row.orderNo || order?.cb || (order && '#' + order.number) || '';
      const issue = row.fixRequested ? 'На согласовании' : row.fixApproved ? 'Правка разрешена' :
        original?.fix_decided_at ? 'Правка отклонена' : '';
      return {
        ...row, order, orderLabel, issue, source: original?.source || row.source || '',
        recipient: original?.recipient || row.recipient || '', phone: original?.phone || row.phone || '',
        requester: original?.fix_requested_by, netArea: (row.expense ? -1 : 1) * row.m2
      };
    });
  }

  function matches(r) {
    if (state.cashCategory && r.cat !== state.cashCategory) return false;
    if (state.cashFilter === 'in' && !r.income) return false;
    if (state.cashFilter === 'out' && !r.expense) return false;
    if (state.cashFilter === 'fix' && !(r.issue || r.rowErr)) return false;
    if (state.cashMethod === 'safe' && !r.safeDelta) return false;
    if (state.cashMethod === 'elec' && !r.elecDelta) return false;
    const normalize = value => String(value ?? '').toLowerCase().replace(/\s+/g,'').replace(/,/g,'.');
    const search = normalize(state.cashQuery);
    if (!search) return true;
    return [r.date, r.cat, r.orderLabel, r.client, r.order?.client, r.payMethod, r.recipient, r.phone, r.source,
      r.date.split('-').reverse().join('.'),r.comment,
      ...[r.income,r.expense].filter(Boolean).flatMap(n=>[Number(n).toFixed(2),fmtRub(n)])]
      .some(v => normalize(v).includes(search));
  }

  function journal(res) {
    const rows = enrich(res);
    const b = res.branch, office = b.kind === 'office';
    const methods = [['all', 'Все движения'], ['safe', 'Сейф'], ['elec', 'Электронные']];
    const category = [['all','Все операции'], ['in','Приход'], ['out','Расход'], ['fix','Правки и ошибки']];
    const labels = ['Дата', 'Категория', 'Приход', 'Расход', 'Остаток сейфа', 'Заказ', 'Контрагент', 'Оплата',
      ...(!office ? ['м²', 'Δ Сейф', 'Δ Электронные'] : []), 'Комментарий'];
    const exportRow = r => [
      r.date, r.cat, r.income, r.expense, r.balanceAfter, r.orderLabel, r.client || r.order?.client,
      r.payMethod, ...(!office ? [r.netArea, r.safeDelta, r.elecDelta] : []),
      r.comment, r.source, r.recipient, r.issue, r.rowErr
    ];
    const buttons = b.closed ? chip('Месяц закрыт') : `
      <button type="button" class="btn pri sm" data-entry="sale">+ ${office ? 'Приход' : 'Продажа'}</button>
      <button type="button" class="btn ghost sm" data-entry="expense">Расход</button>
      ${office ? '' : '<button type="button" class="btn ghost sm" data-entry="inkass">Инкассация</button>'}`;
    const html = `<div class="ct-metrics">${safe(res.closingSafe)}
      ${office ? amount('Приход', fmtRub(sum(rows, 'income'))) : amount('Электронные', fmtRub(res.closingElec))}
      ${office ? amount('Операции', rows.length) : amount('Продажи', fmtRub(res.revenue), 'ct-positive')}
      ${amount('Расходы', fmtRub(res.expensesTotal))}</div>
      <section class="ct-panel">
        <div class="ct-caption"><div><h2>${esc(shortName(b))} · журнал</h2>
          <span>На начало месяца в сейфе ${fmtRub(res.openingSafe)}${office ? '' : ' · ' + qty.format(res.m2Net) + ' м² за месяц'}</span></div>
          <div class="ct-actions">${buttons}</div>
        </div>
        <div class="ct-filters">
          <input id="cashSearch" type="search" aria-label="Поиск по журналу" placeholder="Заказ, клиент, категория, сумма" value="${esc(state.cashQuery)}">
          ${select('companyCashType', 'Тип операции', category, state.cashFilter)}
          ${select('ctCategory','Категория',[['', 'Все категории'], ...[...new Set(rows.map(r=>r.cat))].sort((a,b)=>a.localeCompare(b,'ru')).map(c=>[c,c])],state.cashCategory)}
          ${office ? '' : select('companyCashMethod', 'Движение денег', methods, state.cashMethod)}
          <button type="button" class="ct-link" data-clear-cash>Сбросить</button>
        </div>
        <div class="ct-scroll" tabindex="0" role="region" aria-label="Движения кассы">
          <table class="company-ledger">${heading(labels)}<tbody></tbody><tfoot></tfoot></table>
        </div>
        <div class="ct-note"><span class="ct-count" role="status"></span>
          ${office ? '' : `<button type="button" data-transfers class="ct-link" ${!getCaps().isLead || b.closed ? 'disabled' : ''}>
            Переводы → ${b.transfersElectronic ? 'электронные' : 'сейф'}</button>`}
        </div>
      </section>`;

    function repaint(pane) {
      const list = rows.filter(matches);
      const table = pane.querySelector('.company-ledger');
      table.tBodies[0].innerHTML = list.map(r => `<tr data-entity-id="${esc(r.id)}" class="${r.id === state.selectedCashId ? 'ct-selected' : ''}">
        <th scope="row"><button type="button" data-cash-detail="${esc(r.id)}" aria-label="Открыть операцию ${esc(r.date)}" class="ct-link">${esc(r.date.split('-').reverse().join('.'))}</button></th>
        <td class="ct-text"><b>${esc(r.cat)}</b>${r.issue ? chip(r.issue, !r.fixApproved) : ''}${r.rowErr ? chip(r.rowErr, true) : ''}</td>
        ${numCell(money(r.income), r.income ? 'ct-positive' : 'ct-muted')}
        ${numCell(money(r.expense), r.expense ? 'ct-negative' : 'ct-muted')}
        ${balance(r.balanceAfter)}
        <td>${r.order ? `<button type="button" class="ct-link" data-cash-order="${esc(r.order.id)}">${esc(r.orderLabel)} ↗</button>` : esc(r.orderLabel || '—')}</td>
        <td class="ct-text">${esc(r.client || r.order?.client || r.recipient || '—')}</td>
        <td>${esc(r.payMethod)}</td>${office ? '' : numCell(r.netArea ? qty.format(r.netArea) : '—') + numCell(money(r.safeDelta)) + numCell(money(r.elecDelta))}
        <td class="ct-text">${esc(r.comment || '—')}</td></tr>`).join('')
        || `<tr><td class="ct-empty" colspan="${labels.length}">${rows.length ? 'По этим условиям нет операций' : 'В этом месяце операций пока нет'}</td></tr>`;
      table.tFoot.innerHTML = list.length ? `<tr><th scope="row">Итого</th><td>${list.length} из ${rows.length}</td>
        ${numCell(fmtRub(sum(list, 'income')))}${numCell(fmtRub(sum(list, 'expense')))}
        ${list.length === rows.length ? balance(res.closingSafe) : numCell('—')}<td colspan="3"></td>
        ${office ? '' : numCell(qty.format(sum(list, 'netArea', 1000))) + numCell(fmtRub(sum(list,'safeDelta'))) + numCell(fmtRub(sum(list,'elecDelta')))}<td></td></tr>` : '';
      pane.querySelector('.ct-count').textContent = `В таблице и CSV — ${list.length} из ${rows.length}. Верхние показатели за весь месяц.`;
      pane.querySelector('[data-clear-cash]').disabled = !(state.cashQuery || state.cashCategory || state.cashFilter !== 'all' || state.cashMethod !== 'all');
    }
    return {
      html, repaint, rows,
      csv: () => [[...labels, 'Источник', 'Получатель', 'Исправление', 'Ошибка'], ...rows.filter(matches).map(exportRow)]
    };
  }


  function showEntry(row, branch) {
    const caps = getCaps();
    if (!row || !caps.canSeeCashbooks) return;
    state.selectedCashId = row.id;
    const mayEdit = caps.isDirector || (row.fixApproved && row.requester === state.me?.id);
    const button = (action, label, cls = 'ghost') =>
      `<button type="button" class="btn ${cls}" data-cash-action="${action}">${label}</button>`;
    const actions = branch.closed ? 'Месяц закрыт' :
      row.fixRequested ? (caps.isDirector ? button('approve', 'Разрешить правку', 'pri') + button('reject', 'Отклонить') : 'Заявка на проверке у директора') :
      mayEdit ? button('edit', 'Редактировать строку') :
      row.fixApproved ? 'Изменить строку может сотрудник, запросивший правку' : button('request', 'Прошу исправить');
    const kv = (label, text) => text ? `<div class="detail-kv"><span>${label}</span><b>${esc(text)}</b></div>` : '';
    const panel = document.getElementById('sheetBody');
    panel.innerHTML = `<section class="ct-detail">
      <div class="detail-head"><div class="grow"><h2>${esc(row.cat)}</h2>
      <small>${esc(branch.name)} · ${esc(row.date)}</small></div>
      <button type="button" class="xbtn" data-cash-action="close" aria-label="Закрыть">✕</button></div>
      <h2 class="${row.income ? 'ct-positive' : 'ct-negative'}">${row.income ? '+' + fmtRub(row.income) : '−' + fmtRub(row.expense)}</h2>
      ${row.order ? button('order', 'Открыть заказ · ' + esc(row.orderLabel)) : kv('Заказ', row.orderLabel)}
      <div>${kv('Оплата', row.payMethod)}${kv('Контрагент', row.client || row.order?.client)}${kv('Телефон', row.phone)}
      ${kv('Источник', row.source)}${kv('Получатель', row.recipient)}${kv('Площадь', row.m2 ? qty.format(row.m2) + ' м²' : '')}
      ${kv('Движение сейфа', fmtRub(row.safeDelta))}${branch.kind === 'office' ? '' : kv('Электронные', fmtRub(row.elecDelta))}
      ${kv('Остаток сейфа', fmtRub(row.balanceAfter))}</div>
      ${row.comment ? `<p>${esc(row.comment)}</p>` : ''}
      ${row.rowErr ? chip(row.rowErr, true) : ''}
      ${row.issue ? `<div class="opnote"><b>${esc(row.issue)}</b><p>${esc(row.fixReason)}</p></div>` : ''}
      <div class="ct-actions">${actions}</div></section>`;
    const sheet = document.getElementById('orderSheet');
    sheet.classList.add('show');
    sheet.setAttribute('aria-hidden', 'false');
    panel.scrollTop = 0;
    panel.querySelector('button').focus({preventScroll:true});
    panel.firstElementChild.onclick = e => {
      const action = e.target.closest('[data-cash-action]')?.dataset.cashAction;
      if (!action) return;
      closeSheet();
      if (action === 'request') requestCashbookFix(row.id);
      if (action === 'approve' || action === 'reject') decideCashbookFix(row.id, action === 'approve');
      if (action === 'edit') openEditCashEntryModal(row.id);
      if (action === 'order') openOrder(row.order.id);
    };
  }

  function clearFilters() {
    state.cashCategory = '';
    state.cashFilter = state.cashMethod = 'all';
    state.cashQuery = '';
    state.selectedCashId = null;
  }

  function render() {
    const pane = document.getElementById('pane-reports');
    if (!pane) return;
    const caps = getCaps();
    if (state.mode === 'unauth' || !caps.canSeeCashbooks) {
      pane.replaceChildren();
      return;
    }
    const header = state.tab === 'reports' ? document.getElementById('topPrimaryAct') : null;
    // Never default a payment to the first point while viewing the overall balance.
    if (header) header.replaceChildren();
    if (state.live && (!Api.cashbookApiAvailable || !state.liveCashbookSummary)) {
      pane.innerHTML = '<div class="empty-state">Кассы недоступны. Обновите данные.</div>';
      return;
    }
    const all = getCashbookAllData();
    if (!all.list.length) {
      pane.innerHTML = '<div class="empty-state">Нет доступных точек</div>';
      return;
    }
    const books = all.list.map(x => x.branch);
    if (books.length === 1) Cashbook.selectedBranch = books[0].code;
    const res = all.list.find(x => x.branch.code === Cashbook.selectedBranch);
    if (!res) Cashbook.selectedBranch = 'all';
    const code = Cashbook.selectedBranch;
    const key = yearMonth() + '/' + code;
    const old = pane.querySelector('.ct-root');
    const same = old?.dataset.period === key;
    const scroller = same && old.querySelector('.ct-scroll');
    if (!same || (state.selectedCashId && !old?.querySelector('[data-entity-id="'+CSS.escape(state.selectedCashId)+'"]'))) {
      const id = state.selectedCashId;
      clearFilters();
      if (res?.rows.some(r => r.id === id)) state.selectedCashId = id;
    }
    if (!res || res.branch.kind === 'office') state.cashMethod = 'all';
    const view = res ? journal(res) : summaryView(all);
    const tabs = books.length === 1 ? books : [{code:'all', name:'Все точки'}, ...books];
    const year = Cashbook.year, month = Cashbook.month;
    pane.innerHTML = `<div class="ct-root" data-period="${esc(key)}">
      <div class="ct-toolbar"><div class="ct-books" role="group" aria-label="Точки">
        ${tabs.map(b => `<button type="button" data-book="${esc(b.code)}" aria-pressed="${b.code === code}">${esc(shortName(b))}</button>`).join('')}
      </div>
      <div class="ct-controls">
        <div class="ct-period">
          <button type="button" data-month-step="-1" aria-label="Предыдущий месяц">‹</button>
          ${select('ctMonth', 'Месяц', MONTHS.map((n,i) => [i+1,n]), month)}
          ${select('ctYear', 'Год', Array.from({length:11}, (_,i) => [year-5+i,year-5+i]).filter(([y]) => y >= 1 && y <= 9999), year)}
          <button type="button" data-month-step="1" aria-label="Следующий месяц">›</button>
        </div>
        ${yearMonth()!==todayIso().slice(0,7)?'<button class="ct-link" type="button" data-now>Сейчас</button>':''}
        <button type="button" class="btn ghost sm" id="companyCashCSV" title="Скачать видимые строки в CSV">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>CSV</button>
      </div></div>${view.html}</div>`;
    const root = pane.firstElementChild;
    const currentTab = root.querySelector('[aria-pressed=true]');
    if (currentTab) currentTab.parentElement.scrollLeft = Math.max(0, currentTab.offsetLeft - 8);
    const redraw = () => view.repaint?.(root);
    redraw();
    if (scroller) {
      const target = root.querySelector('.ct-scroll');
      target.scrollLeft = scroller.scrollLeft;
      target.scrollTop = scroller.scrollTop;
    }
    const change = async period => {
      root.inert = true;
      root.setAttribute('aria-busy','true');
      try { await setCashbookPeriod(period); }
      finally { root.inert = false; root.removeAttribute('aria-busy'); }
    };
    root.oninput = e => {
      if (e.target.id === 'cashSearch') {
        state.cashQuery = e.target.value;
        redraw();
      }
    };
    root.onchange = e => {
      const {id,value} = e.target;
      if (e.target.tagName !== 'SELECT') return;
      if (id === 'ctMonth') return change({month:Number(value)});
      if (id === 'ctYear') return change({year:Number(value)});
      if (id === 'companyCashType') state.cashFilter = value;
      if (id === 'ctCategory') state.cashCategory = value;
      if (id === 'companyCashMethod') state.cashMethod = value;
      redraw();
    };
    root.onclick = e => {
      const target = e.target.closest('button, tr[data-branch], tr[data-entity-id]');
      if (!target) return;
      const d = target.dataset;
      if (d.now!==undefined) {
        const [year,month]=todayIso().split('-').map(Number);
        return change({year,month});
      }
      if (target.id === 'companyCashCSV') return download(view.csv(), code);
      if (d.monthStep) {
        const m = month + Number(d.monthStep);
        const y = year + (m > 12 ? 1 : m < 1 ? -1 : 0);
        if (y >= 1 && y <= 9999) return change({year:y, month:m > 12 ? 1 : m < 1 ? 12 : m});
        return;
      }
      const branch = d.book || d.branch;
      if (branch) return branch !== code ? change({branch}) : undefined;
      if (!res) return;
      if (d.entry) return openCashEntryModal(code, d.entry);
      if (d.transfers !== undefined && caps.isLead && !res.branch.closed) {
        const destination=res.branch.transfersElectronic?'в сейфе':'в электронных средствах';
        if (confirm(`${shortName(res.branch)} · ${monthLabel()}\nУчесть все переводы этого месяца ${destination}? Переходящие остатки пересчитаются.`)) {
          target.disabled=true;
          toggleBranchTransfers(code).finally(()=>{target.disabled=false});
        }
        return;
      }
      if (d.clearCash !== undefined) { clearFilters(); render(); return; }
      if (d.cashOrder && caps.canSeeOrders && state.orders.some(o => o.id === d.cashOrder)) return openOrder(d.cashOrder);
      const id = d.cashDetail || d.entityId;
      if (id) showEntry(view.rows.find(r => r.id === id), res.branch);
    };
  }

  // Keep the native transaction, retry key and money endpoints. The form controls
  // which data belong to the selected order, especially on a second instalment.
  const field=id=>document.getElementById(id);
  const originalEntry=openCashEntryModal;
  const originalSubmit=submitCashRequest;
  submitCashRequest=request=>{
    const area=field('ceM2');
    if(area && request!==uncertainCash && request.body.m2 && area.valueAsNumber>0)
      request.body.m2=area.valueAsNumber.toFixed(3);
    return originalSubmit(request);
  };
  openCashEntryModal=(code,preset='sale',orderId='')=>{
    const branch=Cashbook.branches.find(b=>b.code===code);
    if(!branch)return showToast('Выберите доступную кассу');
    if(branch.closed||uncertainCash?.epoch===Api.getSessionEpoch())return originalEntry(code,preset,orderId);
    // Always construct the optional order picker so expense → sale works too.
    originalEntry(code,'sale');
    const customer=field('ceClient'),area=field('ceM2'),order=field('ceOrderId');
    const number=field('ceOrd'),note=field('ceComm'),sumField=field('ceSum'),date=field('ceDate');
    const op=field('ceOp'),cat=field('ceCat'),pay=field('cePay'),save=field('ceSaveBtn');
    const linked=field('ceRecordPay'),body=field('modalBody');
    const info=field('ceOrderInfo');
    body.scrollTop=0;
    body.querySelector('.xbtn').setAttribute('aria-label','Закрыть без сохранения');
    const title=body.querySelector('h2');
    const office=branch.kind==='office';
    const hint=document.createElement('p');
    hint.className='ct-entry-hint';
    hint.setAttribute('role','status');
    save.parentElement.before(hint);
    if(area){area.step='0.001';area.min='0';area.inputMode='decimal'}
    date.required=true;
    sumField.required=true;
    sumField.inputMode='decimal';
    linked.nextSibling.textContent='Уменьшить долг по заказу';
    if(order){
      order.closest('label').firstChild.textContent='Заказ для оплаты';
      order.options[0].text='Без привязки к заказу';
      op.closest('.f2').nextElementSibling.after(order.closest('label'));
      order.closest('label').after(info);
    }
    const selected=()=>state.orders.find(o=>o.id===order?.value);
    const sale=()=>op.value==='приход' && cat.value==='Продажа';
    function update(){
      const o=selected();
      const direction=op.value==='приход'?'Приход':'Расход';
      const movement=cat.value.includes('→');
      const warnings=[];
      const prompts=[];
      const amount=sumField.valueAsNumber;
      const linkedPayment=sale()&&o&&linked.checked;
      title.textContent=(sale()?'Продажа':!office&&cat.value.startsWith('Инкассация')?'Инкассация':direction)+' · '+shortName(branch);
      if(date.value.slice(0,7)!==yearMonth()&&date.value)warnings.push('Дата вне открытого месяца. Запись попадёт в другой журнал.');
      if(linkedPayment){
        if(!o.hasUnpriced && o.remaining<=0)warnings.push('Этот заказ уже оплачен. Проверьте номер.');
        else if(!o.hasUnpriced&&amount>o.remaining)warnings.push('Сумма превышает остаток '+fmtRub(o.remaining)+'.');
        else if(o.hasUnpriced)prompts.push('Стоимость заказа ещё не указана.');
        else if(amount>0)prompts.push('Останется к оплате '+fmtRub(roundMoney(o.remaining-amount))+'.');
        if(o.paid>0)prompts.push('Повторная оплата. Укажите только ранее не учтённые м².');
      }else if(o){
        prompts.push('Запись попадёт в кассу. Сумма оплаты заказа не изменится.');
      }else if(sale()&&!number.value.trim()){
        prompts.push(order?'Выберите заказ или укажите номер вручную.':'Укажите номер заказа для отчёта.');
      }else if(movement){
        prompts.push('Перемещение денег между сейфом и электронными средствами. Укажите одну сумму.');
      }else if(cat.value==='Инкассация (Алиса)'){
        prompts.push('Укажите сумму, переданную Алиса. В офисе её нужно учесть отдельно.');
      }else if(office){
        prompts.push('Операция изменит остаток сейфа офиса.');
      }else if(pay.value==='перевод'){
        prompts.push(branch.transfersElectronic?'Перевод попадёт в электронные средства.':'Перевод попадёт в сейф.');
      }else if(sale()){
        prompts.push('Ручной номер не меняет оплату заказа.');
      }else if(direction==='Расход'){
        prompts.push('Проверьте статью расхода. Площадь укажите только при возврате товара.');
      }else{
        prompts.push('В выручку входит только категория «Продажа».');
      }
      save.textContent=linkedPayment?'Принять оплату':'Сохранить';
      hint.textContent=(warnings.length?warnings:prompts).join(' ');
      hint.classList.toggle('ct-caution',warnings.length>0);
    }
    function choose(){
      const o=selected();
      // Never retain another customer's data when relinking a draft.
      for(const el of [number,customer,sumField,area,note])el.value='';
      fillCashFromOrder(order.value);
      number.readOnly=!!o;
      if(o?.paid>0)area.value='';
      info.hidden=!o;
      update();
    }
    function category(){
      if(order){
        if(!sale()&&order.value){order.value='';choose()}
        order.closest('label').hidden=!sale();
      }
      cat.closest('.f2').classList.toggle('ct-long-category',cat.value.length>14);
      if(area){
        area.disabled=cat.value.includes('→')||cat.value.startsWith('Инкассация');
        if(area.disabled)area.value='';
      }
      updateCashRecordPayVisibility();
      update();
    }
    op.onchange=()=>{updateCashCatOptions();category()};
    cat.onchange=category;
    if(order)order.onchange=choose;
    for(const element of [date,pay,linked,sumField,number].filter(Boolean))element.addEventListener('input',update);
    if(preset==='expense'||preset==='inkass'){
      op.value='расход';
      updateCashCatOptions();
      const match=[...cat.options].find(x=>(preset==='inkass'?/инкассац/i:/хозрасх/i).test(x.value));
      if(match)cat.value=match.value;
    }
    category();
    if(orderId){
      if(!order||!state.orders.some(o=>o.id===orderId)){
        closeModal();showToast('Заказ не найден в этой кассе');return;
      }
      order.value=orderId;
      choose();
    }
    save.addEventListener('click',event=>{
      const o=selected();
      const cap=sale()&&linked.checked&&o&&!o.hasUnpriced?o.remaining:null;
      sumField.setCustomValidity(cap!==null&&sumField.valueAsNumber>cap?'Остаток к оплате '+fmtRub(cap):'');
      if(![date,sumField,area].filter(Boolean).every(el=>el.reportValidity())){
        event.stopImmediatePropagation();
        sumField.setCustomValidity('');
      }
    },true);
  };


  const ops=window.AlmalyOps;
  const nativeLoad=ops.loadReport, nativeRender=ops.renderAnalytics;
  let revision=0;
  ops.loadReport=function(kind=this.reportKind){
    const sequence=++revision;
    if(!this.reportStart||!this.reportEnd||this.reportStart>this.reportEnd){
      this.reportKind=kind;
      this.reportLoading=false;
      this.reportRows=[];
      this.reportError='Проверьте период. Начальная дата должна быть не позже конечной.';
      this.renderAnalytics();
      return Promise.resolve();
    }
    // A slow response for the previous filter must not replace the new table.
    const request=Object.create(this);
    request.renderAnalytics=()=>{
      if(sequence!==revision)return;
      for(const key of ['reportKind','reportLoading','reportError','reportRows'])this[key]=request[key];
      this.renderAnalytics();
    };
    return nativeLoad.call(request,kind);
  };
  ops.renderAnalytics=function(){
    // The first visible column contains the footer label, never a numeric total.
    const dimension={
      managers:'display_name',customers:'name',funnel:'stage',refusals:'refusal_reason',
      active_clients:'name',inactive:'name',order_statuses:'state',orders:'number',
      warehouse_times:'warehouse_name',departments:'department',employees:'display_name',transfers:'document_ref'
    }[this.reportKind];
    if(this.reportRows?.length && dimension in this.reportRows[0]){
      const keys=[dimension,'orders','revenue','avg_check_rub'].filter(k=>k in this.reportRows[0]);
      this.reportRows=this.reportRows.map(row=>({...Object.fromEntries(keys.map(k=>[k,row[k]])),...row}));
    }
    nativeRender.call(this);
    const pane=field('pane-analytics'),bar=pane?.querySelector('.bar');
    if(!bar)return;
    const chips=bar.querySelector('.chips'),options=[...chips.children];
    const menu=document.createElement('select');
    menu.id='ctReport';
    menu.setAttribute('aria-label','Вид отчёта');
    options.forEach((b,i)=>menu.add(new Option(b.textContent,i,false,b.getAttribute('aria-pressed')==='true')));
    menu.onchange=()=>options[menu.selectedIndex].click();
    chips.before(menu);
    bar.querySelectorAll('input[type=date]').forEach((el,i)=>el.setAttribute('aria-label',i?'Конец периода':'Начало периода'));
    bar.querySelector('.btn.sm').disabled=!!this.reportError||this.reportLoading;
    if(this.reportKind==='refusals'){
      const count=pane.querySelector('thead th.r');
      if(count)count.textContent='Отказов';
    }
    pane.querySelectorAll('tbody tr[onclick]').forEach(row=>{
      row.tabIndex=0;
      row.onkeydown=e=>{
        if(e.key==='Enter'||e.key===' '){e.preventDefault();row.click()}
      };
    });
  };

  renderReports = render;
  if (state.tab === 'reports' && state.mode !== 'unauth') render();
})();

// Managers follow assignment progress here. Only a warehouse account can change it.
window.companyAssembly=pane=>{
  if(!getCaps().tabs.includes('assembly'))return;
  const filter=name=>pane.querySelector('[name="'+name+'"]');
  const old=['stock','step','query'].map(name=>filter(name)?.value||'');
  const index=list=>new Map(list.map(item=>[item.id,item]));
  const orders=index(state.orders),warehouses=index(state.warehouses),docs=index(state.rawDocs),staff=index(state.staff);
  const phases=AlmalyViews.WH_STATES;
  const jobs=state.rawJobs.filter(j=>orders.has(j.order_id)).sort((a,b)=>
    Number(b.state==='issue')-Number(a.state==='issue')||
    Number(a.state==='shipped')-Number(b.state==='shipped')||a.ship_on.localeCompare(b.ship_on));
  pane.innerHTML=`<div class="ct-root"><section class="ct-panel">
    <div class="ct-caption"><h2>Сборка и отгрузка</h2><span role="status"></span></div>
    <div class="ct-filters">
    <input name="query" type="search" aria-label="Поиск заданий" placeholder="Накладная, заказ, клиент, артикул">
    <select name="stock" aria-label="Склад"><option value="">Все склады</option>
    ${state.warehouses.map(w=>`<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>
    <select name="step" aria-label="Этап сборки"><option value="">Все этапы</option>
    <option value="pending">Не отгружено</option>
    ${Object.entries(phases).map(([k,v])=>`<option value="${k}">${v.label}</option>`).join('')}</select></div>
    <div class="ct-scroll" tabindex="0" role="region" aria-label="Задания склада"><table><thead><tr>
    ${['Накладная','Этап','Отгрузка','Склад','Клиент','Координатор','Исполнитель','Задание'].map(h=>`<th scope="col">${h}</th>`).join('')}
    </tr></thead><tbody></tbody></table></div>
    <p class="ct-note">Откройте накладную для перехода к заказу, документам и истории. Этап отмечает сотрудник склада.</p>
    </section></div>`;
  ['stock','step','query'].forEach((name,i)=>filter(name).value=old[i]);
  function refresh(){
    const query=filter('query').value.trim().toLowerCase(),step=filter('step').value,wh=filter('stock').value;
    const rows=[];
    for(const j of jobs){
      if(wh&&j.warehouse_id!==wh)continue;
      if(step==='pending'?j.state==='shipped':step&&j.state!==step)continue;
      const d=docs.get(j.document_version_id),o=orders.get(j.order_id);
      const label=d?.number_1c||'№ '+o.number;
      const st=phases[j.state]||phases.new;
      const operator=staff.get(j.assignee_id)?.display_name||'Весь склад';
      if(query&&![label,o.number,o.client,o.itemsSummary,o.manager,operator,j.instructions].join(' ').toLowerCase().includes(query))continue;
      rows.push(`<tr><th scope="row"><button data-job-order="${esc(o.id)}" class="ct-link">${esc(label)} ↗</button></th>
        <td><span class="pill ${st.tone}">${st.label}</span></td><td>${esc(j.ship_on.split('-').reverse().join('.'))}</td>
        <td>${esc(warehouses.get(j.warehouse_id)?.name)}</td><td>${esc(o.client)}</td><td>${esc(o.manager)}</td>
        <td>${esc(operator)}</td><td>${esc(j.instructions||'—')}</td></tr>`);
    }
    pane.querySelector('tbody').innerHTML=rows.join('')||'<tr><td colspan="8">Нет заданий по фильтру</td></tr>';
    pane.querySelector('[role=status]').textContent='Показано '+rows.length+' из '+jobs.length;
  }
  filter('query').oninput=filter('step').onchange=filter('stock').onchange=refresh;
  pane.onclick=e=>{
    const btn=e.target.closest('[data-job-order]');
    if(btn)window.companyOpenOrder(btn.dataset.jobOrder);
  };
  refresh();
};
