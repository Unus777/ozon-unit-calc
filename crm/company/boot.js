// До запуска приложения закрепляем единственный API того же origin.
// Пока не установлены обработчики разделов, синхронизацию не начинаем.
(() => {
  const api = window.AlmalyApi;
  api.baseUrl = location.origin;
  api.mode = 'live';
  api.token = '';
  const originalMe = api.me.bind(api);
  api.me = async () => {
    const profile = await originalMe();
    if (!profile.must_change_password) {
      const access = await api.req('GET', '/api/company/access');
      profile.channels = access.channels;
      profile.dedicated = access.dedicated;
      profile.channelRules = access.channel_rules;
      profile.board = await api.req('GET', '/api/company/board');
      // Sales can read progress for their own orders, but cannot manage the warehouse.
      if(profile.roles.includes('sales')&&!profile.roles.some(r=>['director','operations','coordinator','warehouse'].includes(r))){
        profile.visibleJobs=await readPages(page=>api.listWarehouseJobs(page));
      }
    }
    return profile;
  };
  document.body.classList.add('company-starting');
})();
