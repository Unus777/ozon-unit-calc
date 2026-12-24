// Standalone preview. No network, credentials, background workers or browser storage.
const demo = (() => {
  const role = document.getElementById('demoRole');
  demoExamples.forEach(({title}, i) => role.add(new Option(title, String(i))));
  const locked = () => {
    const message = 'В демоверсии доступны только учебные данные. Изменения отключены.';
    showToast(message);
    throw Object.assign(new Error(message), {friendly:message});
  };
  let pages = {};
  async function read(method, path) {
    if (method !== 'GET') return locked();
    const [route, params] = path.split('?'), q = new URLSearchParams(params);
    let key = route;
    for (const k of ['role','tab']) if (q.has(k)) key += '?' + k + '=' + q.get(k);
    if (!Object.hasOwn(pages,key)) {
      if (!route.endsWith('/files')) console.warn('Demo: no sample', key);
      return [];
    }
    const value = structuredClone(pages[key]);
    if (q.has('tab')) {
      const term = q.get('q')?.trim().toLowerCase();
      const items = term ? value.items.filter(item => Object.values(item).join(' ').toLowerCase().includes(term)) : value.items;
      const start = Number(q.get('offset')) || 0;
      value.total = items.length;
      value.items = items.slice(start, start + (Number(q.get('limit')) || 40));
    }
    if (Array.isArray(value)) {
      const start = Number(q.get('offset')) || 0;
      return value.filter(row => ['order_id','client_id','warehouse_code'].every(k =>
        !q.has(k) || !(k in row) || String(row[k]) === q.get(k))).slice(start,start+(Number(q.get('limit'))||value.length));
    }
    return value;
  }
  async function enter(e) {
    e.preventDefault();
    pages = demoExamples[role.selectedIndex].pages;
    const btn = document.getElementById('lgSubmitBtn');
    btn.disabled = true;
    try {
      resetAllSessionState('live');
      Api.token = 'demo';
      closeLoginScreen();
      if (!await syncFromLiveApi()) openLoginScreen('Не удалось открыть кабинет.');
    } finally { btn.disabled = false; }
  }
  function exit() { history.replaceState(null, '', location.pathname); location.reload(); }
  return {enter, exit, read, locked};
})();

// Hide controls that open forms for working data. Retain search and detail views.
document.addEventListener('click', event => {
  const button = event.target.closest('button,a,input[type=file]');
  if (!button) return;
  const action = button.getAttribute('onclick') || '';
  if (button.matches('input[type=file],[data-cour-act],a[href^="tel:"],a[href^="mailto:"]') ||
      /\b(save\w*|submit\w*|openNew\w*|openCreate\w*|openEdit\w*|openStaffModal|toggleStaffActive|requestCorrection|addPayment|delete\w*|upload\w*|download\w*|mergeClients|approve\w*|changePassword|sendTransfer|receiveTransfer)\(/.test(action)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    showToast('Демоверсия работает только для просмотра.');
  }
}, true);
