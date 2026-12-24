/* The same inline SVG is used for the launch animation and the resting logo. */
(() => {
  'use strict';
  const desktop = document.querySelector('.mgr .m-brand .logo');
  const tablet = document.querySelector('.mgr .m-top .logo.m-mob');
  const title = document.querySelector('.mgr .m-top .grow');
  if (!desktop || !tablet || !title) return;
  const entry = document.createElement('div');
  entry.id = 'unitIntro';
  entry.setAttribute('aria-hidden', 'true');
  entry.innerHTML = `<div class="hero-logo-rig no-trans" aria-hidden="true">
    <svg viewBox="35 230 575 170" class="logo-svg" fill-rule="evenodd" aria-label="ALMALI CERAMIC">
      <defs>
        <linearGradient id="unitGlaze" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
          <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.78"/>
          <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
        </linearGradient>
        <clipPath id="unitClip"></clipPath>
      </defs>
      <g class="emblem-carry">
        <polygon class="core-flash" points="110.12,289.21 182.00,291.30 135.85,337.66 63.60,334.60"/>
        <path class="chev-upper" d="M41.12 312.64 L122.01 236.43 L179.12 288.34 L110.12 289.21 L60.15 331.60 Z"/>
        <path class="chev-lower" d="M67.07 337.66 L135.85 337.66 L184.75 294.40 L204.63 312.64 L123.31 390.00 Z"/>
      </g>
      <g>
        <path class="let-top" style="--i:0" d="M247.85 309.86 L232.65 309.86 L232.65 308.29 L245.85 294.78 L247.85 294.78 Z M241.41 284.02 L196.86 327.27 L214.59 327.27 L220.43 320.57 L247.69 321.00 L247.69 327.27 L266.29 327.27 L264.99 284.02 Z"/>
        <path class="let-top" style="--i:1" d="M324.30 315.77 L293.26 314.90 L309.16 283.74 L291.85 283.74 L268.93 327.54 L286.81 327.54 L286.84 327.48 L317.09 328.65 Z"/>
        <path class="let-top" style="--i:2" d="M321.44 327.54 L344.23 283.74 L368.46 283.74 L369.31 308.79 L395.71 283.74 L419.78 284.42 L396.14 327.54 L379.41 327.54 L393.39 300.86 L364.13 327.54 L354.61 327.54 L353.03 301.01 L338.75 327.54 Z"/>
        <path class="let-top" style="--i:3" d="M450.05 309.86 L434.85 309.86 L434.85 308.29 L448.05 294.78 L450.05 294.78 Z M443.61 284.02 L399.06 327.27 L416.80 327.27 L422.64 320.57 L449.89 321.00 L449.89 327.27 L468.50 327.27 L467.20 284.02 Z"/>
        <path class="let-top" style="--i:4" d="M525.96 315.77 L494.92 314.90 L510.81 283.74 L493.51 283.74 L470.59 327.54 L488.47 327.54 L488.50 327.48 L518.75 328.65 Z"/>
        <path class="let-top" style="--i:5" d="M547.04 283.74 L564.34 283.74 L542.00 327.54 L524.12 327.54 Z"/>
      </g>
      <g>
        <path class="let-bot" style="--i:0" d="M209.95 362.70 L228.84 362.70 C228.84 362.70 236.48 346.56 207.79 344.39 C179.10 342.22 167.41 355.78 167.41 355.78 C167.41 355.78 156.31 365.44 157.03 376.12 C157.75 386.78 167.85 388.38 171.88 389.23 C175.92 390.11 194.38 389.23 194.38 389.23 C194.38 389.23 215.72 387.09 223.36 371.08 L205.34 371.08 C205.34 371.08 203.32 377.12 196.83 377.55 C190.34 377.98 182.26 377.86 182.26 377.86 C182.26 377.86 175.06 378.43 176.06 369.92 C177.07 361.41 186.21 356.90 190.20 356.23 C194.38 355.49 213.70 353.19 209.95 362.70 Z"/>
        <path class="let-bot" style="--i:1" d="M241.27 345.84 L218.19 389.63 L268.67 389.63 L274.58 378.43 L240.98 378.43 L243.72 372.23 L276.89 372.23 L282.22 361.70 L249.34 361.70 L252.52 356.03 L286.26 356.03 L291.45 345.26 Z"/>
        <path class="let-bot" style="--i:2" d="M333.12 359.82 C331.54 364.44 325.33 363.56 325.33 363.56 L304.57 363.56 L308.46 356.02 C308.46 356.02 317.69 355.64 324.31 355.49 C330.90 355.35 334.71 355.21 333.12 359.82 Z M344.38 345.26 C334.71 344.39 297.50 345.26 297.50 345.26 L274.00 389.62 L291.45 389.62 L298.81 373.95 L317.12 374.24 C317.12 374.24 325.19 373.52 322.60 380.87 C320.00 388.23 317.99 388.52 317.99 388.52 L335.14 388.52 L342.21 376.69 C342.21 376.69 345.38 370.20 338.88 366.89 C338.88 366.89 349.13 364.00 351.00 358.67 C352.88 353.34 354.04 346.12 344.38 345.26 Z"/>
        <path class="let-bot" style="--i:3" d="M372.93 372.22 L372.93 370.65 L386.12 357.13 L388.13 357.13 L388.13 372.22 Z M406.56 389.63 L405.26 346.37 L381.69 346.37 L337.13 389.63 L354.86 389.63 L360.70 382.92 L387.96 383.35 L387.96 389.63 Z"/>
        <path class="let-bot" style="--i:4" d="M408.44 389.63 L431.22 345.82 L455.44 345.82 L456.31 370.88 L482.70 345.82 L506.78 346.51 L483.14 389.63 L466.41 389.63 L480.39 362.95 L451.12 389.63 L441.60 389.63 L440.01 363.10 L425.74 389.63 Z"/>
        <path class="let-bot" style="--i:5" d="M512.52 345.82 L529.82 345.82 L507.48 389.63 L489.60 389.63 Z"/>
        <path class="let-bot" style="--i:6" d="M574.08 362.70 L592.97 362.70 C592.97 362.70 600.61 346.56 571.92 344.39 C543.22 342.22 531.54 355.78 531.54 355.78 C531.54 355.78 520.44 365.44 521.16 376.12 C521.88 386.78 531.97 388.38 536.01 389.23 C540.05 390.11 558.50 389.23 558.50 389.23 C558.50 389.23 579.85 387.09 587.49 371.08 L569.47 371.08 C569.47 371.08 567.45 377.12 560.96 377.55 C554.47 377.98 546.39 377.86 546.39 377.86 C546.39 377.86 539.19 378.43 540.19 369.92 C541.20 361.41 550.34 356.90 554.32 356.23 C558.50 355.49 577.83 353.19 574.08 362.70 Z"/>
      </g>
      <g clip-path="url(#unitClip)">
        <rect class="glaze-bar" x="0" y="210" width="115" height="210" fill="url(#unitGlaze)"/>
      </g>
    </svg>
  </div>

  <div class="hero-caption">
    <span class="hero-tag">Единая система компании</span>
    <div class="hero-rule" aria-hidden="true"><i></i></div>
  </div>`;
  const rig = entry.querySelector('.hero-logo-rig');
  const mark = rig.querySelector('svg').cloneNode(true);
  mark.querySelectorAll('defs, [clip-path], .core-flash').forEach(node => node.remove());
  const clip = entry.querySelector('#unitClip');
  mark.querySelectorAll('path').forEach(p => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', p.getAttribute('d'));
    clip.append(path);
  });
  const brand = desktop.closest('.m-brand');
  const subtitle = document.createElement('span');
  subtitle.textContent = 'Доставка и управление';
  brand.classList.add('unit-brand');
  brand.setAttribute('aria-label', 'Алмалы Керамик · Доставка и управление');
  desktop.classList.add('unit-logo');
  tablet.classList.add('unit-logo');
  desktop.replaceChildren(mark);
  tablet.replaceChildren(mark.cloneNode(true));
  brand.replaceChildren(desktop, subtitle);

  // The legacy splash remains in charge of its own messages, timers and removal.
  // Never wait for a remote request to grant access to the page.
  const splash = document.getElementById('splash');
  if (!splash) return;
  splash.classList.add('unit-ready');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches || document.hidden || splash.classList.contains('out')) return;
  try {
    if (sessionStorage.getItem('almaly:unit:intro') === '1') return;
    sessionStorage.setItem('almaly:unit:intro', '1');
  } catch { /* Storage is optional. */ }

  let arriving = false, dockTimer, glintTimer, endTimer;
  function finish() {
    clearTimeout(dockTimer);
    clearTimeout(glintTimer);
    clearTimeout(endTimer);
    entry.remove();
    document.body.classList.remove('unit-arriving');
    window.removeEventListener('resize', align);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', finish);
    reduced.removeEventListener?.('change', finish);
  }
  function onKey(e) {
    if (e.key === 'Escape' || e.key === 'Tab') finish();
  }
  function align() {
    let width = Math.min(460, innerWidth * .82, innerHeight * 1.15);
    let x = (innerWidth-width)/2, y = (innerHeight-width*170/575)/2-18;
    if (arriving) {
      const slot = desktop.offsetWidth ? desktop : tablet.offsetWidth ? tablet : title;
      const rect = slot.getBoundingClientRect();
      if (!rect.width || rect.bottom < 0) return finish();
      width = slot === title ? Math.min(120, rect.width) : rect.width;
      x = rect.left;
      y = rect.top + (rect.height-width*170/575)/2;
      entry.classList.toggle('on-dark-sidebar', slot === desktop);
    }
    rig.style.transform = 'translate3d('+x+'px,'+y+'px,0) scale('+(width / 420)+')';
  }
  const theme = document.documentElement.dataset.theme;
  entry.classList.toggle('dark', theme === 'dark' || (!theme && matchMedia('(prefers-color-scheme: dark)').matches));
  entry.addEventListener('click', finish);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', align);
  document.addEventListener('visibilitychange', finish);
  reduced.addEventListener?.('change', finish);
  // Even a missing stylesheet or a backgrounded tab cannot leave an overlay.
  endTimer = setTimeout(finish, 3400);
  entry.classList.add('run');
  document.body.append(entry);
  if (getComputedStyle(entry).position !== 'fixed') return finish();
  align();
  void rig.offsetWidth;
  rig.classList.remove('no-trans');
  dockTimer = setTimeout(() => {
    arriving = true;
    document.body.classList.add('unit-arriving');
    entry.classList.add('entered-crm');
    glintTimer = setTimeout(() => entry.classList.add('arrival-glint'), 750);
    align();
  }, 1930);
})();
