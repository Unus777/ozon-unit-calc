// One animated SVG follows the actual login, password and navigation layouts.
// The forms retain their original event handlers and authentication state.
(() => {
  const entry = document.getElementById('entry020');
  const login = document.getElementById('loginOverlay');
  const password = document.getElementById('pwChangeOverlay');
  const stage = entry.querySelector('.entry-stage');
  const rig = entry.querySelector('.hero-logo-rig');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  stage.append(login, password);
  document.getElementById('lgSubmitBtn').textContent = 'Открыть демо';

  // Use the same paths for the resting logo so the last frame never jumps.
  const mark = rig.querySelector('svg').cloneNode(true);
  mark.setAttribute('class','entry-mark');
  mark.querySelectorAll('defs, [clip-path], .core-flash').forEach(el => el.remove());
  document.querySelector('#brandReplayBtn img').replaceWith(mark);
  const mobile = document.createElement('span');
  mobile.className = 'entry-mobile-slot';
  document.querySelector('#mainTop .grow').prepend(mobile);

  let pose = 'center', intro = true, ready = false;
  let dockTimer, arrivalTimer, hideTimer;
  function place(animate) {
    const w = innerWidth, h = innerHeight;
    let width = Math.min(460, w * .82);
    let x = (w - width) / 2, y = (h - width * 170 / 575) / 2 - 18;
    let dark = false;
    if (pose === 'sidebar') {
      const slot = mark.getBoundingClientRect().width ? mark : mobile;
      const rect = slot.getBoundingClientRect();
      if (!rect.width) return false; // full-screen map
      width = rect.width;
      x = rect.left; y = rect.top;
      dark = slot === mark;
    } else if (pose !== 'center') {
      const slot = pose.querySelector('.login-logo-box');
      const card = pose.querySelector('.login-card');
      width = slot.offsetWidth;
      x = (w - width) / 2;
      // Layout measurements ignore the form's animated scale and translation.
      y = stage.getBoundingClientRect().top + card.clientTop + slot.offsetTop;
    }
    entry.classList.toggle('on-dark-sidebar', dark);
    rig.classList.toggle('no-trans', !animate);
    rig.style.transform = 'translate3d('+x+'px,'+y+'px,0) scale('+(width / 420)+')';
    if (!animate) {
      void rig.offsetWidth;
      rig.classList.remove('no-trans');
    }
    return true;
  }
  function stopArrival() {
    clearTimeout(arrivalTimer);
    clearTimeout(hideTimer);
    document.body.classList.remove('entry-arriving');
    entry.classList.remove('arrival-glint');
  }
  function hide() {
    stopArrival();
    entry.hidden = true;
  }
  function arrive() {
    pose = 'sidebar';
    entry.classList.remove('docked-login');
    entry.classList.add('entered-crm');
    if (entry.classList.contains('instant') || !place(true)) return hide();
    document.body.classList.add('entry-arriving');
    arrivalTimer = setTimeout(() => {
      if (!place(false)) return hide();
      entry.classList.add('arrival-glint');
    }, 880);
    hideTimer = setTimeout(hide, 1680);
  }
  function update() {
    if (intro || document.body.classList.contains('company-starting')) return;
    const form = !password.hidden ? password : !login.hidden ? login : null;
    if (form) {
      ready = false;
      if (pose === form) return;
      stopArrival();
      const reopening = pose === 'sidebar';
      pose = form;
      entry.hidden = false;
      entry.classList.remove('entered-crm');
      entry.classList.add('docked-login');
      place(!reopening);
    } else if (ready && pose !== 'sidebar') arrive();
  }
  // The navigation exists only after a successful authenticated data load.
  window.companyEntryReady = () => { ready = true; update(); };
  const observer = new MutationObserver(update);
  for (const form of [login,password]) observer.observe(form,{attributes:true,attributeFilter:['hidden']});
  observer.observe(document.body,{attributes:true,attributeFilter:['class']});

  function align() {
    if (entry.hidden) return;
    if (pose === 'sidebar' && !document.body.classList.contains('entry-arriving')) return;
    place(false);
  }
  window.addEventListener('resize',align);
  entry.addEventListener('scroll',align);
  // A validation message can change the height of the login card.
  const size = new ResizeObserver(() => {
    if ((pose===login || pose===password) && !pose.hidden) place(true);
  });
  size.observe(stage);

  function finish(skip) {
    if (!intro) return;
    intro = false;
    clearTimeout(dockTimer);
    entry.removeEventListener('click',skipIntro);
    document.removeEventListener('keydown',onKey);
    if (skip) entry.classList.add('instant');
    update();
  }
  function skipIntro() { finish(true); }
  function onKey(e) { if (e.key==='Escape') skipIntro(); }
  motion.addEventListener('change', () => {
    if (!motion.matches) return;
    entry.classList.add('instant');
    skipIntro();
    if (pose==='sidebar') hide();
  });
  entry.hidden = false;
  place(false);
  entry.classList.add('run');
  if (motion.matches) skipIntro();
  else {
    entry.addEventListener('click',skipIntro);
    document.addEventListener('keydown',onKey);
    dockTimer = setTimeout(() => finish(false),2150);
  }
})();
