/* SEGEMAT · aplicación (sin compilación, JavaScript puro) */
(() => {
  'use strict';

  // ================= utilidades =================
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => 'RD$ ' + Number(n || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const moneyShort = (n) => {
    const a = Math.abs(n);
    const s = a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k' : Math.round(a);
    return (n < 0 ? '-' : '') + s;
  };
  const iso = (d) => { const z = new Date(d); z.setMinutes(z.getMinutes() - z.getTimezoneOffset()); return z.toISOString().slice(0, 10); };
  const today = () => iso(new Date());
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const dateFmt = (d) => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const dateTimeFmt = (d) => d ? new Date(String(d).replace(' ', 'T') + 'Z').toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const initials = (n) => String(n || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const offerActive = (s) => s.offer_price !== null && s.offer_price !== undefined && s.offer_price !== '' && (!s.offer_until || s.offer_until >= today());
  const effectivePrice = (s) => (offerActive(s) ? Number(s.offer_price) : Number(s.price));

  // Teléfono → formato internacional para WhatsApp (República Dominicana por defecto)
  function waPhone(p) {
    let d = String(p || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.length === 10 && /^(809|829|849)/.test(d)) d = '1' + d;
    return d;
  }
  const fixDots = (t) => String(t).replace(/\.\.(?=\s|$)/g, '.');
  const waLink = (phone, text) => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(fixDots(text))}`;
  function shareWhatsApp(text, phone) {
    window.open(phone ? waLink(phone, text) : `https://wa.me/?text=${encodeURIComponent(fixDots(text))}`, '_blank');
  }
  // Barra de rango de fechas reutilizable: pestañas rápidas + Desde/Hasta siempre visibles
  function rangeBar(cur, from, to, opts = ['semana', 'mes', 'mespasado', 'anio']) {
    const names = { semana: 'Esta semana', mes: 'Este mes', mespasado: 'Mes pasado', anio: 'Este año', todo: 'Todo' };
    return `<div class="toolbar range-bar"><div class="tabs">${opts.map((k) => `<button data-period="${k}" class="${cur === k ? 'active' : ''}">${names[k]}</button>`).join('')}</div>
      <label class="range-date"><span>Desde</span><input type="date" data-from value="${from}"></label>
      <label class="range-date"><span>Hasta</span><input type="date" data-to value="${to}"></label></div>`;
  }
  function bindRange(main, onPeriod, onDates) {
    $$('[data-period]', main).forEach((b) => (b.onclick = () => onPeriod(b.dataset.period)));
    const f = $('[data-from]', main), t = $('[data-to]', main);
    if (f) f.onchange = t.onchange = () => { if (f.value && t.value) onDates(f.value <= t.value ? f.value : t.value, f.value <= t.value ? t.value : f.value); };
  }
  const wazeLink = (c) => c.lat != null ? `https://waze.com/ul?ll=${c.lat},${c.lng}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(c.address || c.name)}&navigate=yes`;
  const mapsLink = (c) => c.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.address || c.name)}`;

  async function api(path, opts = {}) {
    const res = await fetch('/api/' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (res.status === 401 && !opts.noAuthRedirect) { state.user = null; renderAuth(); throw new Error('Sesión cerrada'); }
    if (!res.ok) throw new Error(data?.error || 'Error de conexión');
    return data;
  }

  function toast(msg, isErr) {
    const t = document.createElement('div');
    t.className = 'toast' + (isErr ? ' err' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2800);
  }
  const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e.message !== 'Sesión cerrada') toast(e.message, true); } };

  // ================= iconos =================
  const I = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    invoice: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>',
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M17 3.5a4 4 0 0 1 0 8M22 21c0-3-1.5-5-4-5.7"/>',
    tool: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.5 2.5-2.3-.7-.7-2.3z"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    cal: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/>',
    map: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    log: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2M7 6V4h10v2"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
    wa: '<path d="M3 21l1.6-4.7A8.5 8.5 0 1 1 8 19.6z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-1.8-1-1 .8c-1-.4-1.9-1.3-2.3-2.3l.8-1-1-1.8z"/>',
    pdf: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M12 11v6M9 14l3 3 3-3"/>',
    phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
    nav: '<path d="M3 11 21 3l-8 18-2-8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    tag: '<path d="M20 12 12 20 3 11V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    minus: '<path d="M5 12h14"/>',
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
    book: '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 21.5A2.5 2.5 0 0 1 6.5 19H20v3H6.5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/>',
    printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>',
    rocket: '<path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 15l-3-3a12 12 0 0 1 9-9h6v6a12 12 0 0 1-9 9z"/><circle cx="15" cy="9" r="1.5"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || ''}</svg>`;

  // ================= estado =================
  const state = { user: null, settings: {}, cache: {} };
  const isAdmin = () => state.user?.role === 'admin';
  const isStaff = () => ['admin', 'gerente'].includes(state.user?.role);
  const ROLE_NAMES = { admin: 'Administrador', gerente: 'Gerente', tecnico: 'Técnico', pendiente: 'Sin rol (en espera)' };
  const TECH_PAGES = ['trabajos', 'instructivo', 'ajustes'];
  const canSee = (page) => isStaff() ? (page !== 'usuarios' || isAdmin()) : TECH_PAGES.includes(page);
  async function load(name, force) {
    if (!force && state.cache[name]) return state.cache[name];
    state.cache[name] = await api(name);
    return state.cache[name];
  }
  const invalidate = (...names) => names.forEach((n) => delete state.cache[n]);

  const SERVICE_CATEGORIES = ['Electricidad', 'Plomería', 'Sheetrock (paneles de yeso)', 'Pintura', 'Aire acondicionado', 'Construcción', 'Albañilería', 'Herrería', 'Carpintería', 'Impermeabilización', 'Mantenimiento general', 'Limpieza'];
  const EXPENSE_CATEGORIES = ['Materiales', 'Combustible', 'Transporte', 'Sueldos', 'Herramientas', 'Alquiler', 'Servicios (luz, agua, internet)', 'Publicidad', 'Otros'];

  // ================= tema e instalación =================
  const THEMES = ['auto', 'light', 'dark'];
  const themeName = { auto: 'Automático', light: 'Claro', dark: 'Oscuro' };
  function currentTheme() { try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; } }
  function setTheme(t) {
    try { t === 'auto' ? localStorage.removeItem('theme') : localStorage.setItem('theme', t); } catch (e) {}
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    $$('[data-theme-btn]').forEach((b) => (b.innerHTML = themeBtnInner()));
  }
  const themeBtnInner = () => { const t = currentTheme(); return `${icon(t === 'dark' ? 'moon' : t === 'light' ? 'sun' : 'auto')}<span>Tema: ${themeName[t]}</span>`; };
  const cycleTheme = () => setTheme(THEMES[(THEMES.indexOf(currentTheme()) + 1) % 3]);

  let installEvt = null;
  // Ya instalada (abierta como app): no mostrar los botones de instalar
  const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const installBtn = (cls = '') => isInstalled() ? '' : `<button type="button" class="btn ${cls}" data-install>${icon('download')}<span>Instalar la app en este equipo</span></button>`;
  const hideInstall = () => $$('[data-install]').forEach((b) => b.classList.add('hidden'));
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
  window.addEventListener('appinstalled', () => { installEvt = null; hideInstall(); toast('¡App instalada! Ya la tienes en tu pantalla de inicio o escritorio.'); });
  // iPhone: Apple no deja instalar con un toque; se muestra una guía corta que apunta al botón Compartir
  function iosInstallTip() {
    $('.ios-tip')?.remove();
    const share = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
    const addHome = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
    const el = document.createElement('div');
    el.className = 'ios-tip';
    el.innerHTML = `<div class="ios-arrow up"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7M8 7h9v9"/></svg></div>
      <div class="ios-box"><button type="button" class="ios-x" aria-label="Cerrar">${icon('x')}</button>
        <img src="/icons/icon-192.png" alt="" class="ios-logo"><b>Instalar SEGEMAT en 2 toques</b>
        <div class="ios-step"><span class="ios-ic">${share}</span><span>Toca <b>Compartir</b> (el cuadrito con la flecha), junto a la dirección de la página. En Chrome no uses el menú de tres puntos.</span></div>
        <div class="ios-step"><span class="ios-ic">${addHome}</span><span>Toca <b>Agregar a pantalla de inicio</b> y luego <b>Agregar</b></span></div>
        <div class="small muted">Apple no permite que las páginas se instalen solas en iPhone; en Android y computadora se instala directo.</div></div>
      <div class="ios-arrow down"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16M5 13l7 7 7-7"/></svg></div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.onclick = (e) => { if (e.target === el || e.target.closest('.ios-x')) close(); };
    setTimeout(close, 30000);
  }
  async function installApp() {
    const ua = navigator.userAgent;
    const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    if (ios) return iosInstallTip();
    // Chrome/Edge a veces tarda un poco en dejar instalar: esperamos un momento
    if (!installEvt) await new Promise((res) => { const t = setTimeout(res, 2500); window.addEventListener('beforeinstallprompt', () => { clearTimeout(t); setTimeout(res, 50); }, { once: true }); });
    if (installEvt) {
      installEvt.prompt();
      const r = await installEvt.userChoice; installEvt = null;
      if (r.outcome === 'accepted') hideInstall();
      return;
    }
    const dev = /android/i.test(ua) ? 'android' : 'pc';
    const steps = {
      android: '<ol><li>Abre la app en <b>Chrome</b>.</li><li>Toca el menú de los <b>tres puntos</b> (arriba a la derecha).</li><li>Toca <b>"Instalar aplicación"</b> o <b>"Agregar a pantalla principal"</b>.</li><li>Confirma. El ícono de SEGEMAT aparece con tus otras apps.</li></ol>',
      iphone: '<ol><li>Abre la app en <b>Safari</b>.</li><li>Toca el botón <b>Compartir</b> (el cuadro con la flecha hacia arriba).</li><li>Baja y toca <b>"Agregar a pantalla de inicio"</b>.</li><li>Toca <b>Agregar</b>. El ícono de SEGEMAT aparece en tu pantalla.</li></ol>',
      pc: '<ol><li>Abre la app en <b>Chrome</b> o <b>Edge</b>.</li><li>Haz clic en el ícono de <b>instalar</b> (una pantalla con una flecha) a la derecha de la barra de direcciones, o en el menú <b>⋮ → "Instalar SEGEMAT"</b>. En Edge: <b>… → Aplicaciones → Instalar este sitio como aplicación</b>.</li><li>Confirma. Queda en el escritorio y en el menú de inicio, y se abre en su propia ventana.</li></ol>',
    };
    const names = { android: 'Android', iphone: 'iPhone / iPad', pc: 'Computadora' };
    modal({
      title: 'Instalar la app',
      body: `<div class="tabs" style="margin-bottom:12px">${Object.keys(steps).map((k) => `<button type="button" data-dev="${k}" class="${k === dev ? 'active' : ''}">${names[k]}</button>`).join('')}</div>
        <div data-steps class="guide-body" style="padding:0">${steps[dev]}</div>
        <p class="small muted" style="margin-bottom:0">La app instalada se abre como cualquier otra, sin la barra del navegador, y se actualiza sola.</p>`,
      buttons: [{ label: 'Entendido', primary: true }],
      onOpen: (d) => $$('[data-dev]', d).forEach((b) => (b.onclick = () => { $$('[data-dev]', d).forEach((x) => x.classList.toggle('active', x === b)); $('[data-steps]', d).innerHTML = steps[b.dataset.dev]; })),
    });
  }
  // Conecta todos los botones de instalar que haya en pantalla
  const bindInstall = () => $$('[data-install]').forEach((b) => (b.onclick = installApp));
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

  // ================= diálogos =================
  function modal({ title, body, buttons = [], wide, onOpen }) {
    const d = document.createElement('dialog');
    if (wide) d.className = 'wide';
    d.innerHTML = `
      <div class="dlg-head"><h2>${esc(title)}</h2><button class="btn ghost icon" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="dlg-body">${body}</div>
      ${buttons.length ? `<div class="dlg-foot">${buttons.map((b, i) => b === 'spacer' ? '<span class="spacer"></span>' :
        `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''} ${b.wa ? 'wa' : ''}" data-i="${i}">${b.icon ? icon(b.icon) : ''}${esc(b.label)}</button>`).join('')}</div>` : ''}`;
    document.body.appendChild(d);
    const close = () => { d.close(); d.remove(); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    $('[data-close]', d).onclick = close;
    $$('[data-i]', d).forEach((btn) => {
      btn.onclick = async () => {
        const b = buttons[+btn.dataset.i];
        if (!b.onClick) return close();
        btn.disabled = true;
        try { const r = await b.onClick(d, close); if (r !== false && !b.keepOpen) close(); }
        catch (e) { if (e.message !== 'Sesión cerrada') toast(e.message, true); }
        finally { btn.disabled = false; }
      };
    });
    d.showModal();
    onOpen && onOpen(d, close);
    return { el: d, close };
  }
  function closeAllDialogs() {
    for (const d of $$('dialog')) { d.close(); d.parentNode && d.parentNode.removeChild(d); }
  }
  const confirmBox = (text, label = 'Eliminar') => new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: 'Confirmar', body: `<p>${esc(text)}</p>`,
      buttons: [{ label: 'Cancelar', onClick: () => { done = true; resolve(false); } }, { label, danger: /Eliminar|Anular/.test(label), primary: !/Eliminar|Anular/.test(label), onClick: () => { done = true; resolve(true); } }],
    });
    m.el.addEventListener('close', () => { if (!done) resolve(false); });
  });
  const formData = (el) => {
    const o = {};
    $$('[name]', el).forEach((f) => { o[f.name] = f.type === 'checkbox' ? f.checked : f.value; });
    return o;
  };
  const field = (label, name, value = '', type = 'text', extra = '') =>
    `<label class="field"><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(value ?? '')}" ${extra}></label>`;
  const area = (label, name, value = '') => `<label class="field"><span>${esc(label)}</span><textarea name="${name}">${esc(value ?? '')}</textarea></label>`;
  const select = (label, name, options, value) =>
    `<label class="field"><span>${esc(label)}</span><select name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const datalist = (id, items) => `<datalist id="${id}">${items.map((i) => `<option value="${esc(i)}">`).join('')}</datalist>`;

  // ================= mapas (Leaflet bajo demanda) =================
  let leafletReady = null;
  function loadLeaflet() {
    if (leafletReady) return leafletReady;
    leafletReady = new Promise((res, rej) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css';
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = '/vendor/leaflet/leaflet.js';
      s.onload = () => res(window.L); s.onerror = () => { leafletReady = null; rej(new Error('No se pudo cargar el mapa (¿sin internet?)')); };
      document.head.appendChild(s);
    });
    return leafletReady;
  }
  const DR_CENTER = [18.73, -70.16];
  async function makeMap(el, center, zoom) {
    const L = await loadLeaflet();
    const map = L.map(el, { zoomControl: true }).setView(center || DR_CENTER, zoom || 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    setTimeout(() => map.invalidateSize(), 150);
    return map;
  }
  const pinIcon = () => window.L.divIcon({ className: '', html: '<div class="pin"></div>', iconSize: [28, 28], iconAnchor: [14, 28], popupAnchor: [0, -26] });
  function parseCoords(text) {
    const t = String(text || '');
    const m = t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || t.match(/^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
  }

  // ================= autenticación =================
  async function boot() {
    const inv = location.hash.match(/^#\/bienvenida\/([a-f0-9]+)/);
    if (inv) return renderInvite(inv[1]);
    let me = null;
    try { me = await api('me', { noAuthRedirect: true }); } catch (e) {}
    if (!me && /^#\/registro/.test(location.hash)) return renderRegister();
    try {
      if (!me) throw new Error('sin sesión');
      state.user = me.user; state.settings = me.settings;
      if (me.user.role === 'pendiente') return renderWaiting();
      renderShell();
    } catch (e) {
      renderAuth();
    }
  }

  async function renderAuth() {
    let needsSetup = false;
    try { needsSetup = (await api('setup', { noAuthRedirect: true })).needsSetup; } catch (e) {}
    document.body.style.background = '#0b0b0c';
    $('#root').innerHTML = `
      <div class="auth"><form class="box form" autocomplete="on">
        <img src="/icons/logo-600.jpg" alt="SEGEMAT S.R.L.">
        ${needsSetup ? `
          <h2 style="text-align:center">Configuración inicial</h2>
          <p class="small" style="color:#9b988f;text-align:center;margin:0">Crea la cuenta del administrador. Luego podrás crear los usuarios de los demás.</p>
          ${field('Nombre de la empresa', 'company_name', 'SEGEMAT S.R.L.')}
          ${field('Tu nombre', 'name', '', 'text', 'required autocomplete="name"')}
          ${field('Usuario', 'username', '', 'text', 'required autocapitalize="none" autocomplete="username"')}
          ${field('Clave (mínimo 6 caracteres)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"')}
          <button class="btn primary block">Crear y entrar</button>` : `
          <h2 style="text-align:center">Iniciar sesión</h2>
          ${field('Usuario, correo o celular', 'username', '', 'text', 'required autocapitalize="none" autocomplete="username"')}
          ${field('Clave', 'password', '', 'password', 'required autocomplete="current-password"')}
          <button class="btn primary block">Entrar</button>
          <p class="small" style="color:#9b988f;text-align:center;margin:4px 0 0">¿Eres nuevo? <a href="#/registro" data-register style="color:#f0c24b">Solicitar acceso</a></p>`}
      </form></div>`;
    $('.auth form').insertAdjacentHTML('beforeend', installBtn('ghost block install-auth')); bindInstall();
    const rl = $('[data-register]'); if (rl) rl.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', '#/registro'); renderRegister(); };
    $('.auth form').onsubmit = guard(async (e) => {
      e.preventDefault();
      const data = formData(e.target);
      await api(needsSetup ? 'setup' : 'login', { method: 'POST', body: data, noAuthRedirect: true });
      document.body.style.background = '';
      boot();
    });
  }

  // Registro: la persona llena todos sus datos y queda esperando que el administrador le asigne un rol
  function renderRegister() {
    document.body.style.background = '#0b0b0c';
    $('#root').innerHTML = `
      <div class="auth"><form class="box form" autocomplete="on" style="max-width:460px">
        <img src="/icons/logo-600.jpg" alt="SEGEMAT S.R.L.">
        <h2 style="text-align:center">Solicitar acceso</h2>
        <p class="small" style="color:#9b988f;text-align:center;margin:0">Llena tus datos. El administrador recibirá tu solicitud y te asignará un rol.</p>
        ${field('Nombre completo', 'name', '', 'text', 'required autocomplete="name"')}
        <div class="row">${field('Cédula', 'cedula', '', 'text', 'required inputmode="numeric" placeholder="000-0000000-0"')}${field('Teléfono / WhatsApp', 'phone', '', 'tel', 'required autocomplete="tel" placeholder="809-000-0000"')}</div>
        ${field('Correo (opcional)', 'email', '', 'email', 'autocomplete="email"')}
        ${field('Dirección (opcional)', 'address', '', 'text', 'autocomplete="street-address"')}
        ${select('Tu especialidad', 'segment', [['', 'Varias / todas'], ...SEGMENTS.map((x) => [x, x])], '')}
        ${field('Usuario para entrar (sin espacios)', 'username', '', 'text', 'required autocapitalize="none" autocomplete="username" placeholder="ej.: juan.perez"')}
        <div class="row">${field('Clave (mínimo 6)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"')}${field('Repite la clave', 'password2', '', 'password', 'required minlength="6" autocomplete="new-password"')}</div>
        <button class="btn primary block">Enviar solicitud</button>
        <a class="small" href="/" style="color:#9b988f;text-align:center">Ya tengo usuario: iniciar sesión</a>
        ${installBtn('ghost block install-auth')}
      </form></div>`;
    bindInstall();
    $('.auth form').onsubmit = guard(async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      if (f.password !== f.password2) throw new Error('Las dos claves no son iguales');
      await api('register', { method: 'POST', body: f, noAuthRedirect: true });
      history.replaceState(null, '', '/#/inicio');
      boot();
    });
  }
  function renderWaiting() {
    document.body.style.background = '#0b0b0c';
    const u = state.user, s = state.settings;
    const msg = fixDots(`Hola, soy ${u.name}. Acabo de registrarme en la app de ${s.company_name || 'SEGEMAT'} con el usuario *${u.username}*. ¿Me puede asignar un rol? Gracias.`);
    $('#root').innerHTML = `
      <div class="auth"><div class="box form">
        <img src="/icons/logo-600.jpg" alt="SEGEMAT S.R.L.">
        <h2 style="text-align:center">Solicitud enviada</h2>
        <p class="small" style="color:#cfccc3;text-align:center;margin:0">Hola ${esc(u.name.split(' ')[0])}. Tu cuenta está esperando que el administrador te asigne un rol. Cuando lo haga, vuelve a entrar y verás tus módulos.</p>
        ${s.company_phone ? `<a class="btn wa block" target="_blank" rel="noopener" href="${waLink(s.company_phone, msg)}">${icon('wa')}Avisar al administrador por WhatsApp</a>` : ''}
        <button class="btn primary block" data-retry>Ya me asignaron el rol</button>
        <button class="btn ghost block" data-out style="color:#9b988f">Cerrar sesión</button>
      </div></div>`;
    $('[data-retry]').onclick = () => boot();
    $('[data-out]').onclick = guard(async () => { await api('logout', { method: 'POST' }); state.user = null; renderAuth(); });
  }

  // ================= estructura =================
  const NAV = [
    ['inicio', 'Inicio', 'home'],
    ['trabajos', 'Trabajos asignados', 'briefcase'],
    ['facturas', 'Facturas', 'invoice'],
    ['clientes', 'Clientes', 'users'],
    ['mapa', 'Mapa', 'map'],
    ['servicios', 'Servicios', 'tool'],
    ['inventario', 'Inventario', 'box'],
    ['alertas', 'Alertas', 'bell'],
    ['mantenimientos', 'Mantenimientos', 'cal'],
    ['ganancias', 'Ganancias', 'chart'],
    ['gastos', 'Gastos', 'wallet'],
    ['caja', 'Caja chica', 'cash'],
    'sep',
    ['actividad', 'Actividad', 'log'],
    ['usuarios', 'Usuarios', 'shield'],
    ['instructivo', 'Instructivo', 'book'],
    ['ajustes', 'Ajustes', 'gear'],
  ];

  function renderShell() {
    document.body.style.background = '';
    const u = state.user;
    $('#root').innerHTML = `
      <div class="app">
        <aside class="sidebar">
          <div class="brand"><img src="/icons/icon-192.png" alt=""><div><b>${esc((state.settings.company_name || 'SEGEMAT').replace(/\s*S\.?R\.?L\.?$/i, ''))}</b><span>Gestión</span></div></div>
          <nav class="nav">${NAV.map((n) => n === 'sep' ? (isStaff() ? '<div class="sep"></div>' : '') : !canSee(n[0]) ? '' :
            `<a href="#/${n[0]}" data-route="${n[0]}">${icon(n[2])}<span>${n[1]}</span></a>`).join('')}</nav>
          <div class="foot">
            ${isInstalled() ? '' : `<button class="btn ghost" data-install style="justify-content:flex-start">${icon('download')}<span>Instalar la app</span></button>`}
            <button class="btn ghost" data-theme-btn style="justify-content:flex-start">${themeBtnInner()}</button>
            <div class="user-chip"><div class="avatar">${esc(initials(u.name))}</div><div style="flex:1;min-width:0"><div style="font-weight:600">${esc(u.name)}</div><div class="small muted">${ROLE_NAMES[u.role] || u.role}</div></div>
              <button class="btn ghost icon" data-logout title="Cerrar sesión" aria-label="Cerrar sesión">${icon('out')}</button></div>
          </div>
        </aside>
        <div>
          <header class="topbar"><button class="btn ghost icon" data-menu aria-label="Menú">${icon('menu')}</button><img src="/icons/icon-192.png" alt=""><b>SEGEMAT</b>
            ${isInstalled() ? '' : `<button class="btn ghost icon topbar-install" data-install aria-label="Instalar la app" title="Instalar la app">${icon('download')}</button>`}
            <button class="btn ghost icon" data-theme-quick aria-label="Cambiar tema">${icon('auto')}</button></header>
          <main id="main"></main>
        </div>
        <nav class="bottom-nav">${isStaff() ? `
          <a href="#/inicio" data-route="inicio">${icon('home')}Inicio</a>
          <a href="#/trabajos" data-route="trabajos" style="position:relative">${icon('briefcase')}Trabajos</a>
          <a href="#/facturas" data-route="facturas">${icon('invoice')}Facturas</a>
          <a href="#/alertas" data-route="alertas" style="position:relative">${icon('bell')}Alertas</a>
          <button data-menu>${icon('more')}Más</button>` : `
          <a href="#/trabajos" data-route="trabajos" style="position:relative">${icon('briefcase')}Trabajos</a>
          <a href="#/instructivo" data-route="instructivo">${icon('book')}Instructivo</a>
          <a href="#/ajustes" data-route="ajustes">${icon('gear')}Ajustes</a>
          <button data-menu>${icon('more')}Más</button>`}
        </nav>
      </div>`;
    bindInstall();
    $$('[data-theme-btn]').forEach((b) => (b.onclick = cycleTheme));
    $('[data-theme-quick]').onclick = () => { cycleTheme(); toast('Tema: ' + themeName[currentTheme()]); };
    $('[data-logout]').onclick = guard(async () => { await api('logout', { method: 'POST' }); state.user = null; state.cache = {}; renderAuth(); });
    $$('[data-menu]').forEach((b) => (b.onclick = openMenu));
    $$('.sidebar a').forEach((a) => a.addEventListener('click', closeMenu));
    route();
    updateAlertBadge();
  }
  function openMenu() {
    $('.sidebar').classList.add('open');
    const s = document.createElement('div'); s.className = 'scrim'; s.onclick = closeMenu; document.body.appendChild(s);
  }
  function closeMenu() { $('.sidebar')?.classList.remove('open'); $('.scrim')?.remove(); }

  const PAGES = {};
  async function route() {
    if (!state.user) return;
    closeAllDialogs();
    closeMenu();
    const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'inicio').split('/');
    const home = isStaff() ? 'inicio' : 'trabajos';
    const page = PAGES[name] && canSee(name) ? name : home;
    $$('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === page));
    const main = $('#main');
    if (!main) return;
    main.innerHTML = '<div class="empty">Cargando…</div>';
    window.scrollTo(0, 0);
    try { await PAGES[page](main, arg); }
    catch (e) { if (e.message !== 'Sesión cerrada') main.innerHTML = `<div class="empty">No se pudo cargar: ${esc(e.message)}</div>`; }
  }
  window.addEventListener('hashchange', route);
  const refresh = () => route();

  // ================= INICIO =================
  PAGES.inicio = async (main) => {
    const d = await api('dashboard');
    const h = new Date().getHours();
    const hello = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    main.innerHTML = `
      <div class="page-head"><div><h1>${hello}, ${esc(state.user.name.split(' ')[0])}</h1><div class="muted small">${new Date().toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
        <div class="actions"><button class="btn primary" data-new-inv>${icon('plus')}Nueva factura</button><button class="btn" data-new-quote>${icon('tag')}Cotización</button></div></div>
      ${pushNudge()}
      ${isAdmin() && d.pendingUsers ? `<a class="card pad notice" href="#/usuarios">${icon('shield')}<div><b>${d.pendingUsers} ${d.pendingUsers === 1 ? 'persona pidió' : 'personas pidieron'} acceso a la app.</b><div class="small muted">Toca aquí para revisar sus datos y asignarles un rol.</div></div></a>` : ''}
      ${monthCards(d.month)}
      <div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Trabajos realizados este mes <span class="muted">(${d.jobsDone.n})</span></h2><a href="#/trabajos" class="small">Ver trabajos</a></div>
        <div class="list">${d.jobsDone.list.length ? d.jobsDone.list.map((j) => `
          <a class="item" href="#/trabajos" data-job="${j.id}" style="color:inherit;text-decoration:none"><div class="main"><div class="title">${esc(j.title)}</div><div class="sub">${esc([j.client_name || 'Sin cliente', j.segment, j.tech_name].filter(Boolean).join(' · '))}</div></div>
          <div class="end"><span class="badge ok">${dateFmt(iso(new Date(String(j.resolved_at).replace(' ', 'T') + 'Z')))}</span></div></a>`).join('') : '<div class="empty">Todavía no hay trabajos resueltos este mes.</div>'}</div>
        <div class="small muted" style="padding:8px 16px 12px">${d.month.invoices} ${d.month.invoices === 1 ? 'factura emitida' : 'facturas emitidas'} este mes.</div></div>
      <div class="grid two">
        <div class="card"><div class="card-head"><h2>Mantenimientos próximos</h2><a href="#/alertas" class="small">Ver alertas</a></div>
          <div class="list">${d.maintenances.length ? d.maintenances.map((m) => `
            <a class="item" href="#/mantenimientos" style="color:inherit;text-decoration:none"><div class="main"><div class="title">${esc(m.title)}</div><div class="sub">${esc(m.client_name || 'Sin cliente')}</div></div>
            <div class="end"><span class="badge ${m.due_date < today() ? 'vencido' : 'pendiente'}">${m.due_date < today() ? 'Vencido' : dateFmt(m.due_date)}</span></div></a>`).join('') : '<div class="empty">Nada en los próximos 14 días.</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>Inventario bajo</h2><a href="#/inventario" class="small">Inventario</a></div>
          <div class="list">${d.lowStock.length ? d.lowStock.map((p) => `
            <a class="item" href="#/inventario" style="color:inherit;text-decoration:none"><div class="main"><div class="title">${esc(p.name)}</div><div class="sub">Mínimo: ${+p.min_stock} ${esc(p.unit || '')}</div></div>
            <div class="end"><span class="badge low">${+p.stock} ${esc(p.unit || '')}</span></div></a>`).join('') : '<div class="empty">Todo el inventario está bien.</div>'}</div></div>
      </div>
      <div class="card" style="margin-top:14px"><div class="card-head"><h2>Actividad reciente</h2><a href="#/actividad" class="small">Ver todo</a></div>
        <div class="list activity">${activityRows(d.activity)}</div></div>`;
    $('[data-new-inv]', main).onclick = () => invoiceEditor({ kind: 'factura' });
    $('[data-new-quote]', main).onclick = () => invoiceEditor({ kind: 'cotizacion' });
    $$('[data-job]', main).forEach((el) => (el.onclick = (e) => { e.preventDefault(); jobView(+el.dataset.job); }));
    const g = $('[data-goal]', main); if (g) g.onclick = () => goalEditor(d.month.goal);
  };

  // Seis cuadros del mes: arriba lo que entró, salió y quedó; abajo la meta, el punto de equilibrio y el desvío
  function monthCards(m) {
    const pct = (n) => Number(n).toLocaleString('es-DO', { maximumFractionDigits: 0 }) + '%';
    // En los cuadros se redondea a pesos completos para que quepa bien en el celular
    const money = (n) => 'RD$ ' + Math.round(Number(n || 0)).toLocaleString('es-DO');
    const red = 'color:var(--red)', green = 'color:var(--green)';
    const goalPct = m.goal > 0 ? (m.billed / m.goal) * 100 : 0;
    const be = m.breakeven;
    const beTxt = be === null ? (m.net > 0 ? 'Sin gastos' : '—') : pct(be);
    const beSub = be === null ? 'Registra los gastos del mes para calcularlo'
      : be >= 100 ? 'Ya se cubrieron los gastos del mes'
      : m.breakevenSales ? `Faltan ${money(Math.max(0, m.breakevenSales - m.net))} en ventas para cubrirlos` : 'Aún no cubre los gastos del mes';
    const card = (label, value, sub, style = '', extra = '') => `<div class="card kpi"${extra}><div class="label">${label}</div><div class="value" style="${style}">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
    return `<div class="grid kpis six">
      ${card('Facturado del mes', money(m.billed), `${m.invoices} ${m.invoices === 1 ? 'factura' : 'facturas'}`)}
      ${card('Gastos del mes', money(m.spent), `Incluye ${money(m.materials)} de materiales`, red)}
      ${card('Ganancia del mes', money(m.profit), 'Sin ITBIS, menos materiales y gastos', m.profit < 0 ? red : 'color:var(--accent)')}
      ${card('Meta operativa', m.goal > 0 ? money(m.goal) : 'Sin definir',
        m.goal > 0 ? `<div class="meter"><i style="width:${Math.min(100, goalPct)}%"></i></div>Llevas el ${pct(goalPct)}${isAdmin() ? ' · toca para cambiarla' : ''}` : (isAdmin() ? 'Toca aquí para ponerla' : 'El administrador la pone en Ajustes'),
        '', isAdmin() ? ' data-goal role="button" tabindex="0" style="cursor:pointer"' : '')}
      ${card('Punto de equilibrio', beTxt, beSub, be === null ? '' : be >= 100 ? green : red)}
      ${card('Desvío operativo', m.deviation === null ? '—' : (m.deviation > 0 ? '+ ' : m.deviation < 0 ? '− ' : '') + money(Math.abs(m.deviation)),
        m.deviation === null ? 'Pon una meta para ver el desvío' : m.deviation >= 0 ? 'Por encima de la meta' : 'Falta para llegar a la meta', m.deviation === null ? '' : m.deviation >= 0 ? green : red)}
    </div>`;
  }
  function goalEditor(goal) {
    modal({
      title: 'Meta operativa del mes',
      body: `<div class="form">${field('¿Cuánto quieres facturar cada mes? (RD$)', 'monthly_goal', goal || '', 'number', 'min="0" step="0.01" inputmode="decimal"')}
        <p class="small muted" style="margin:0">Con esta meta la app calcula cuánto llevas y el <b>desvío</b> (lo que falta o lo que pasaste). Se puede cambiar cuando quieras aquí o en Ajustes.</p></div>`,
      buttons: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async (d) => {
        await api('settings', { method: 'PUT', body: { monthly_goal: String(+formData(d).monthly_goal || 0) } });
        state.settings = await api('settings'); toast('Meta guardada'); refresh();
      } }],
    });
  }
  const activityRows = (rows) => rows.length ? rows.map((a) => `
    <div class="item"><div class="avatar" style="width:28px;height:28px;font-size:.7rem">${esc(initials(a.user_name))}</div>
      <div class="main"><div style="white-space:normal"><b>${esc(a.user_name)}</b> ${esc(a.action)} ${esc(a.entity || '')}${a.detail ? ': <span class="muted">' + esc(a.detail) + '</span>' : ''}</div></div>
      <div class="end small muted">${dateTimeFmt(a.created_at)}</div></div>`).join('') : '<div class="empty">Sin actividad todavía.</div>';

  // ================= FACTURAS Y COTIZACIONES =================
  let invTab = 'factura', invFilter = 'todas', invSearch = '';
  PAGES.facturas = async (main, arg) => {
    if (arg === 'pendiente') { invTab = 'factura'; invFilter = 'pendiente'; history.replaceState(null, '', '#/facturas'); }
    const rows = await api('invoices?kind=' + invTab);
    const isF = invTab === 'factura';
    const pendingTotal = rows.filter((r) => r.status === 'pendiente').reduce((s, r) => s + r.total, 0);
    main.innerHTML = `
      <div class="page-head"><h1>${isF ? 'Facturas' : 'Cotizaciones'}</h1>
        <div class="actions"><button class="btn primary" data-new>${icon('plus')}${isF ? 'Nueva factura' : 'Nueva cotización'}</button></div></div>
      <div class="toolbar">
        <div class="tabs"><button data-tab="factura" class="${isF ? 'active' : ''}">Facturas</button><button data-tab="cotizacion" class="${!isF ? 'active' : ''}">Cotizaciones</button></div>
        ${isF ? `<div class="tabs">${['todas', 'pendiente', 'cobrada', 'anulada'].map((f) => `<button data-filter="${f}" class="${invFilter === f ? 'active' : ''}">${{ todas: 'Todas', pendiente: 'Pendientes', cobrada: 'Cobradas', anulada: 'Anuladas' }[f]}</button>`).join('')}</div>` : ''}
        <input class="search" type="search" placeholder="Buscar por número o cliente" value="${esc(invSearch)}">
      </div>
      ${isF && pendingTotal > 0 ? `<p class="small muted" style="margin:-4px 0 12px">Pendiente de cobro: <b>${money(pendingTotal)}</b></p>` : ''}
      <div class="card"><div class="list" id="inv-list"></div></div>`;
    const draw = () => {
      const q = invSearch.toLowerCase();
      const list = rows.filter((r) => (!isF || invFilter === 'todas' || r.status === invFilter) && (!q || (r.number + ' ' + (r.client_name || '')).toLowerCase().includes(q)));
      $('#inv-list').innerHTML = list.length ? list.map((r) => `
        <div class="item" data-id="${r.id}"><div class="main"><div class="title">${esc(r.client_name || 'Cliente general')}</div><div class="sub">${esc(r.number)} · ${dateFmt(r.date)}</div></div>
          <div class="end"><b class="num">${money(r.total)}</b>${isF ? `<span class="badge ${r.status}">${statusName(r.status)}</span>` : ''}</div>
          <button class="btn wa sm icon" data-wa="${r.id}" title="Enviar por WhatsApp" aria-label="Enviar por WhatsApp">${icon('wa')}</button>
          <button class="btn sm icon hide-mobile" data-pdf="${r.id}" title="Descargar PDF" aria-label="Descargar PDF">${icon('pdf')}</button></div>`).join('')
        : `<div class="empty">${rows.length ? 'No hay resultados.' : (isF ? 'Aún no hay facturas. Crea la primera con "Nueva factura".' : 'Aún no hay cotizaciones.')}</div>`;
      $$('#inv-list .item').forEach((el) => (el.onclick = (e) => { if (e.target.closest('[data-wa],[data-pdf]')) return; invoiceView(+el.dataset.id); }));
      $$('#inv-list [data-wa]').forEach((b) => (b.onclick = guard(async () => shareInvoice(await api('invoices/' + b.dataset.wa)))));
      $$('#inv-list [data-pdf]').forEach((b) => (b.onclick = guard(async () => window.SEGEMAT_PDF.download(await api('invoices/' + b.dataset.pdf), state.settings))));
    };
    draw();
    $('[data-new]', main).onclick = () => invoiceEditor({ kind: invTab });
    $$('[data-tab]', main).forEach((b) => (b.onclick = () => { invTab = b.dataset.tab; refresh(); }));
    $$('[data-filter]', main).forEach((b) => (b.onclick = () => { invFilter = b.dataset.filter; $$('[data-filter]').forEach((x) => x.classList.toggle('active', x === b)); draw(); }));
    $('.search', main).oninput = debounce((e) => { invSearch = e.target.value; draw(); }, 120);
  };
  const statusName = (s) => ({ pendiente: 'Pendiente', cobrada: 'Cobrada', anulada: 'Anulada' }[s] || s);

  async function invoiceEditor({ kind = 'factura', invoice = null, clientId = null, preset = null, job = null }) {
    const staff = isStaff();
    const [clients, services, products] = await Promise.all([staff ? load('clients') : [], load('services'), load('products')]);
    const inv = invoice || { kind, date: today(), due_date: kind === 'cotizacion' ? addDays(today(), 15) : '', client_id: job ? job.client_id : clientId, items: preset || [], discount: 0, tax_rate: 0, notes: job ? `Trabajo: ${job.title}` : '', status: 'pendiente' };
    const jobId = job ? job.id : invoice?.job_id || null;
    const lockClient = !staff;
    kind = inv.kind;
    let items = inv.items.filter((i) => i.item_type !== 'interno').map((i) => ({ ...i }));
    let mats = inv.items.filter((i) => i.item_type === 'interno').map((i) => ({ ...i }));
    const prodSorted = [...products].sort((a, b) => (a.kind === 'gastable' ? 0 : 1) - (b.kind === 'gastable' ? 0 : 1) || a.name.localeCompare(b.name));
    const label = kind === 'factura' ? 'factura' : 'cotización';
    const activeServices = services.filter((s) => s.active);
    const m = modal({
      title: invoice ? `Editar ${label} ${invoice.number}` : `Nueva ${label}`,
      wide: true,
      body: `<div class="form">
        <div class="row">
          ${lockClient ? `<label class="field"><span>Cliente</span><input value="${esc(job?.client_name || invoice?.client_name || 'Cliente general')}" disabled></label>` : `<label class="field"><span>Cliente</span><div style="display:flex;gap:6px"><select name="client_id" style="flex:1"><option value="">Cliente general</option>${clients.map((c) => `<option value="${c.id}" ${c.id == inv.client_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
            <button type="button" class="btn" data-new-client>${icon('plus')}Nuevo cliente</button></div></label>`}
          ${field('Fecha', 'date', inv.date, 'date')}
          ${field(kind === 'factura' ? 'Fecha de vencimiento' : 'Válida hasta', 'due_date', inv.due_date, 'date')}
        </div>
        <div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <select data-add-service style="flex:1;min-width:200px"><option value="">+ Agregar servicio…</option>${activeServices.map((s) => `<option value="${s.id}">${esc(s.name)} · ${money(effectivePrice(s))}${offerActive(s) ? ' (oferta)' : ''}</option>`).join('')}</select>
            <select data-add-product style="flex:1;min-width:200px"><option value="">+ Agregar material…</option>${products.map((p) => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)} (quedan ${+p.stock})</option>`).join('')}</select>
            <button type="button" class="btn" data-add-free>${icon('plus')}Línea libre</button>
          </div>
          <div class="lines" id="lines"></div>
        </div>
        <div class="card pad internal">
          <h3 style="margin:0 0 4px">Materiales que se gastan (el cliente no los ve)</h3>
          <p class="small muted" style="margin:0 0 10px">Tornillos, cables, cinta, pegamento… Salen del inventario${staff ? ' y cuentan como costo para saber la ganancia real' : ''}. En la factura el cliente solo ve la mano de obra.</p>
          <select data-add-mat style="width:100%"><option value="">+ Agregar material que se gasta…</option>${prodSorted.map((p) => `<option value="${p.id}">${esc(p.name)}${p.kind === 'gastable' ? ' (gastable)' : ''}${staff ? ' · costo ' + money(p.cost) : ''} · quedan ${+p.stock} ${esc(p.unit || '')}</option>`).join('')}</select>
          <div class="lines" id="mats" style="margin-top:10px"></div>
          <div data-mat-sum></div>
        </div>
        <div class="row" style="align-items:end">
          ${field('Descuento (RD$)', 'discount', inv.discount || '', 'number', 'min="0" step="0.01" inputmode="decimal"')}
          <label class="check" style="min-height:42px"><input type="checkbox" name="itbis" ${inv.tax_rate > 0 ? 'checked' : ''}> Aplicar ITBIS (${esc(state.settings.tax_rate || 18)}%)</label>
          <label class="check" style="min-height:42px"><input type="checkbox" name="show_rnc" ${inv.show_rnc === 0 ? '' : 'checked'}> Mostrar RNC en la factura</label>
          ${!invoice && kind === 'factura' ? select('Estado', 'status', [['pendiente', 'Pendiente de pago'], ['cobrada', 'Cobrada']], 'pendiente') : ''}
        </div>
        ${area('Notas (aparecen en el PDF)', 'notes', inv.notes)}
        ${state.settings.warranty_text ? `<p class="small muted" style="margin:-4px 0 0">${icon('shield')} La <b>garantía de SEGEMAT</b> sale sola al final de cada factura y cotización. ${isAdmin() ? 'Se cambia en Ajustes → Datos de la empresa.' : ''}</p>` : ''}
        <div class="sum" id="sum"></div>
      </div>`,
      buttons: [{ label: 'Cancelar' }, {
        label: invoice ? 'Guardar cambios' : `Crear ${label}`, primary: true,
        onClick: async (d) => {
          const f = formData(d);
          if (!items.length) throw new Error('Agrega al menos un servicio, material o línea para el cliente');
          const body = {
            kind, client_id: lockClient ? inv.client_id : (f.client_id || null), job_id: jobId, date: f.date, due_date: f.due_date || null, notes: f.notes,
            discount: +f.discount || 0, tax_rate: f.itbis ? +(state.settings.tax_rate || 18) : 0, status: f.status, items: [...items, ...mats], show_rnc: !!f.show_rnc,
          };
          let id = invoice?.id;
          if (invoice) await api('invoices/' + invoice.id, { method: 'PUT', body });
          else id = (await api('invoices', { method: 'POST', body })).id;
          invalidate('products');
          toast(invoice ? 'Cambios guardados' : `${kind === 'factura' ? 'Factura' : 'Cotización'} creada`);
          if (location.hash.startsWith('#/facturas') || location.hash.startsWith('#/inicio') || !location.hash) { invTab = kind; refresh(); }
          if (location.hash.startsWith('#/trabajos')) refresh();
          setTimeout(() => invoiceView(id), 50);
        },
      }],
    });
    const d = m.el;
    const drawLines = () => {
      $('#lines', d).innerHTML = items.length ? items.map((it, i) => `
        <div class="line" data-i="${i}">
          <input class="desc" data-k="description" value="${esc(it.description)}" placeholder="Descripción">
          <input data-k="qty" type="number" step="any" min="0" inputmode="decimal" value="${+it.qty}" title="Cantidad">
          <input data-k="unit_price" type="number" step="0.01" min="0" inputmode="decimal" value="${+it.unit_price}" title="Precio">
          <div class="total">${money(it.qty * it.unit_price)}</div>
          <button type="button" class="btn ghost icon danger" data-del aria-label="Quitar">${icon('trash')}</button>
        </div>`).join('') : '<div class="empty" style="padding:18px">Agrega servicios o materiales con los selectores de arriba.</div>';
      $$('.line', d).forEach((row) => {
        const i = +row.dataset.i;
        $$('[data-k]', row).forEach((inp) => (inp.oninput = () => {
          const k = inp.dataset.k;
          items[i][k] = k === 'description' ? inp.value : +inp.value || 0;
          $('.total', row).textContent = money(items[i].qty * items[i].unit_price);
          drawSum();
        }));
        $('[data-del]', row).onclick = () => { items.splice(i, 1); drawLines(); };
      });
      drawSum();
    };
    const drawSum = () => {
      const f = formData(d);
      const sub = items.reduce((s, i) => s + i.qty * i.unit_price, 0);
      const disc = Math.min(+f.discount || 0, sub);
      const rate = f.itbis ? +(state.settings.tax_rate || 18) : 0;
      const tax = (sub - disc) * rate / 100;
      $('#sum', d).innerHTML = `<div><span class="muted">Subtotal</span><span class="num">${money(sub)}</span></div>
        ${disc ? `<div><span class="muted">Descuento</span><span class="num">- ${money(disc)}</span></div>` : ''}
        ${rate ? `<div><span class="muted">ITBIS ${rate}%</span><span class="num">${money(tax)}</span></div>` : ''}
        <div class="grand"><span>Total</span><span class="num">${money(sub - disc + tax)}</span></div>
        ${staff ? (() => {
          const cost = items.reduce((s, i) => s + i.qty * (+i.unit_cost || 0), 0) + mats.reduce((s, i) => s + i.qty * (+i.unit_cost || 0), 0);
          const gain = sub - disc - cost;
          return `<div class="small"><span class="muted">Costo total (servicios, materiales y gastables)</span><span class="num">${money(cost)}</span></div>
            <div class="small"><span class="muted">Ganancia estimada (sin ITBIS)</span><span class="num" style="color:${gain >= 0 ? 'var(--green)' : 'var(--red)'}">${money(gain)}</span></div>`;
        })() : ''}`;
    };
    const drawMats = () => {
      $('#mats', d).innerHTML = mats.map((it, i) => `
        <div class="line mat" data-m="${i}">
          <input class="desc" value="${esc(it.description)}" disabled>
          <input data-k="qty" type="number" step="any" min="0" inputmode="decimal" value="${+it.qty}" title="Cantidad">
          ${staff ? `<input data-k="unit_cost" type="number" step="0.01" min="0" inputmode="decimal" value="${+it.unit_cost}" title="Costo por unidad">
          <div class="total">${money(it.qty * it.unit_cost)}</div>` : '<div></div><div></div>'}
          <button type="button" class="btn ghost icon danger" data-del aria-label="Quitar">${icon('trash')}</button>
        </div>`).join('');
      $$('.line.mat', d).forEach((row) => {
        const i = +row.dataset.m;
        $$('[data-k]', row).forEach((inp) => (inp.oninput = () => {
          mats[i][inp.dataset.k] = +inp.value || 0;
          const t = $('.total', row); if (t) t.textContent = money(mats[i].qty * mats[i].unit_cost);
          drawMatSum(); drawSum();
        }));
        $('[data-del]', row).onclick = () => { mats.splice(i, 1); drawMats(); };
      });
      drawMatSum(); drawSum();
    };
    const drawMatSum = () => {
      const c = mats.reduce((s, i) => s + i.qty * (+i.unit_cost || 0), 0);
      $('[data-mat-sum]', d).innerHTML = mats.length && staff ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px">
        <span class="small">Costo de estos materiales: <b>${money(c)}</b></span>
        <button type="button" class="btn sm" data-to-labor>${icon('plus')}Sumar ${money(c)} a la mano de obra</button></div>` : '';
      const b = $('[data-to-labor]', d);
      if (b) b.onclick = () => {
        // El costo de los gastables se cobra dentro de la mano de obra (el cliente no ve el detalle)
        const labor = items.find((x) => x.item_type === 'servicio') || items.find((x) => x.item_type === 'otro');
        if (labor) labor.unit_price = Math.round((labor.unit_price + c / (labor.qty || 1)) * 100) / 100;
        else items.push({ item_type: 'otro', ref_id: null, description: 'Mano de obra y materiales', qty: 1, unit_price: Math.round(c * 100) / 100, unit_cost: 0 });
        drawLines(); toast(`Se sumaron ${money(c)} a "${(labor || items[items.length - 1]).description}"`);
      };
    };
    $('[data-add-service]', d).onchange = (e) => {
      const s = services.find((x) => x.id == e.target.value); e.target.value = '';
      if (s) { items.push({ item_type: 'servicio', ref_id: s.id, description: s.name + (offerActive(s) ? ' (oferta)' : ''), qty: 1, unit_price: effectivePrice(s), unit_cost: +s.cost || 0 }); drawLines(); }
    };
    $('[data-add-product]', d).onchange = (e) => {
      const p = products.find((x) => x.id == e.target.value); e.target.value = '';
      if (p) { items.push({ item_type: 'producto', ref_id: p.id, description: p.name, qty: 1, unit_price: +p.price, unit_cost: +p.cost || 0 }); drawLines(); }
    };
    $('[data-add-mat]', d).onchange = (e) => {
      const p = products.find((x) => x.id == e.target.value); e.target.value = '';
      if (p) { mats.push({ item_type: 'interno', ref_id: p.id, description: p.name + (p.unit ? ` (${p.unit})` : ''), qty: 1, unit_price: 0, unit_cost: +p.cost || 0 }); drawMats(); }
    };
    $('[data-add-free]', d).onclick = () => { items.push({ item_type: 'otro', ref_id: null, description: '', qty: 1, unit_price: 0, unit_cost: 0 }); drawLines(); $$('.line .desc', d).pop()?.focus(); };
    $('[name=discount]', d).oninput = drawSum;
    $('[name=itbis]', d).onchange = drawSum;
    if (!lockClient) $('[data-new-client]', d).onclick = () => clientEditor(null, async (id) => {
      const list = await load('clients', true);
      $('[name=client_id]', d).innerHTML = '<option value="">Cliente general</option>' + list.map((c) => `<option value="${c.id}" ${c.id == id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    });
    drawLines(); drawMats();
  }

  function invoiceMessage(inv) {
    const kindName = inv.kind === 'factura' ? 'factura' : 'cotización';
    const lines = inv.items.filter((i) => i.item_type !== 'interno').map((i) => `• ${i.description}${+i.qty !== 1 ? ' x' + +i.qty : ''}: ${money(i.qty * i.unit_price)}`).join('\n');
    return `Hola${inv.client_name ? ' ' + inv.client_name.split(' ')[0] : ''}, le saluda ${state.settings.company_name || 'SEGEMAT'}.\n\n` +
      `Le enviamos su ${kindName} *${inv.number}* del ${dateFmt(inv.date)}:\n${lines}\n\n*Total: ${money(inv.total)}*` +
      (inv.kind === 'factura' ? `\nEstado: ${inv.status === 'cobrada' ? 'Pagada ✅' : 'Pendiente de pago'}` : '') +
      `\n\n¡Gracias por preferirnos!`;
  }

  // Elegir cómo mandar la factura: imagen (se ve en el chat), PDF adjunto, las dos, o solo el texto
  let shareMode = (() => { try { return localStorage.getItem('shareMode') || 'ambos'; } catch (e) { return 'ambos'; } })();
  async function shareInvoice(inv) {
    const label = inv.kind === 'factura' ? 'factura' : 'cotización';
    const modes = [['ambos', 'Imagen y PDF', 'El cliente ve la factura en el chat y además recibe el PDF.'], ['imagen', 'Solo imagen', 'Una foto de la factura que se ve en el mensaje.'],
      ['pdf', 'Solo PDF', 'El documento PDF adjunto.'], ['texto', 'Solo mensaje de texto', 'El detalle y el total escritos en el mensaje, sin archivos.']];
    let png = null, pdf = null, url = null;
    if (!modes.some((x) => x[0] === shareMode)) shareMode = 'ambos';
    const m = modal({
      title: `Enviar ${label} ${inv.number} por WhatsApp`,
      wide: true,
      body: `<div class="share-grid">
        <div class="share-prev"><div class="empty small" data-prev>Preparando la imagen…</div></div>
        <div class="form">
          <div class="choice">${modes.map(([k, t, sub]) => `<label class="check opt"><input type="radio" name="mode" value="${k}" ${shareMode === k ? 'checked' : ''}><span><b>${t}</b><br><span class="small muted">${sub}</span></span></label>`).join('')}</div>
          <label class="field"><span>Mensaje</span><textarea name="msg" style="min-height:150px">${esc(fixDots(invoiceMessage(inv)))}</textarea></label>
          <p class="small muted" style="margin:0">${inv.client_phone ? `Para: <b>${esc(inv.client_name || '')}</b> · ${esc(inv.client_phone)}` : 'El cliente no tiene teléfono: elige el contacto en WhatsApp.'}</p>
        </div></div>`,
      buttons: [
        { label: 'Copiar imagen', icon: 'image', keepOpen: true, onClick: async () => {
          if (!png) throw new Error('La imagen todavía se está preparando');
          if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error('Este navegador no deja copiar imágenes. Usa "Enviar".');
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); toast('Imagen copiada: pégala en el chat de WhatsApp');
        } },
        'spacer',
        { label: 'Enviar', wa: true, icon: 'wa', keepOpen: true, onClick: async (d, close) => {
          const mode = ($('[name=mode]:checked', d) || {}).value || 'ambos'; shareMode = mode; try { localStorage.setItem('shareMode', mode); } catch (e) {}
          const text = $('[name=msg]', d).value;
          if (mode !== 'texto' && !png) throw new Error('Espera un momento, se están preparando los archivos');
          const files = mode === 'ambos' ? [png, pdf] : mode === 'imagen' ? [png] : mode === 'pdf' ? [pdf] : [];
          const log = (detail) => api('whatsapp-log', { method: 'POST', body: { entity: label, entity_id: inv.id, detail } }).catch(() => {});
          const what = { ambos: 'imagen y PDF', imagen: 'imagen', pdf: 'PDF', texto: 'texto' }[mode];
          if (files.length && navigator.canShare && navigator.canShare({ files })) {
            try { await navigator.share({ files, text }); log(`${inv.number} a ${inv.client_name || 'contacto'} (${what})`); close(); return; }
            catch (e) { if (e.name === 'AbortError') return; }
          }
          // Computadora: descargar los archivos y abrir WhatsApp con el mensaje
          for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.parentNode.removeChild(a); }
          window.open(inv.client_phone ? waLink(inv.client_phone, text) : `https://wa.me/?text=${encodeURIComponent(fixDots(text))}`, '_blank');
          if (files.length) toast('Se descargaron los archivos: arrástralos al chat de WhatsApp (o usa "Copiar imagen" y pégala)');
          log(`${inv.number} a ${inv.client_name || 'contacto'} (${what})`);
        } },
      ],
    });
    try {
      [png, pdf] = await Promise.all([window.SEGEMAT_PDF.image(inv, state.settings), window.SEGEMAT_PDF.file(inv, state.settings)]);
      url = URL.createObjectURL(png);
      const prev = $('[data-prev]', m.el); if (prev) prev.outerHTML = `<img src="${url}" alt="Vista de la ${label}">`;
    } catch (e) { const prev = $('[data-prev]', m.el); if (prev) prev.textContent = 'No se pudo preparar la imagen: ' + e.message; }
  }
  // ================= IMPRIMIR FACTURA =================
  // Carta: cualquier impresora de la PC o del celular. Ticket: impresoras térmicas de 58 u 80 mm (Bluetooth o USB).
  async function printImage(file, pageCss) {
    const url = URL.createObjectURL(file);
    let area = $('#print-area'); if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.appendChild(area); }
    let st = $('#print-page'); if (!st) { st = document.createElement('style'); st.id = 'print-page'; document.head.appendChild(st); }
    st.textContent = `@media print { @page { ${pageCss} } }`;
    area.innerHTML = `<img src="${url}" alt="">`;
    await new Promise((r) => { const i = $('img', area); if (i.complete) r(); else { i.onload = r; i.onerror = r; } });
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); area.innerHTML = ''; URL.revokeObjectURL(url); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(() => { if (!window.matchMedia('print').matches) done(); }, 1500); }, 100);
  }
  function printInvoice(inv) {
    let mm = +(localStorage.getItem('ticketMM') || 58);
    modal({
      title: `Imprimir ${inv.number}`,
      body: `<div class="pr-opts">
          <button type="button" class="pr-opt" data-pr="carta">${icon('printer')}<div><b>Hoja normal (carta)</b><div class="small muted">Impresora de la computadora o del celular (WiFi, USB o Bluetooth).</div></div></button>
          <button type="button" class="pr-opt" data-pr="ticket">${icon('invoice')}<div><b>Ticket para impresora portátil</b><div class="small muted">Impresoras pequeñas de recibos (térmicas), de 58 u 80 mm.</div></div></button>
        </div>
        <div class="tabs" style="margin:10px 0 6px" data-mm>${[58, 80].map((v) => `<button type="button" data-mmv="${v}" class="${mm === v ? 'active' : ''}">Papel de ${v} mm</button>`).join('')}</div>
        <div class="toolbar" style="margin:0">
          <button type="button" class="btn" data-pr="rawbt">${icon('download')}Enviar el ticket a la app de la impresora</button>
        </div>
        <p class="small muted" style="margin:6px 0 0">Impresora Bluetooth en Android: instala la app <b>RawBT</b> (o la app de tu impresora), conéctala una vez y luego usa <b>Enviar el ticket a la app de la impresora</b>. Más detalles en el Instructivo → Imprimir facturas.</p>`,
      buttons: [{ label: 'Cerrar' }],
      onOpen: (d) => {
        $$('[data-mmv]', d).forEach((b) => (b.onclick = () => { mm = +b.dataset.mmv; try { localStorage.setItem('ticketMM', mm); } catch (e) {} $$('[data-mmv]', d).forEach((x) => x.classList.toggle('active', x === b)); }));
        $$('[data-pr]', d).forEach((b) => (b.onclick = guard(async () => {
          const s = state.settings;
          if (b.dataset.pr === 'carta') return printImage(await window.SEGEMAT_PDF.image(inv, s, { scale: 2 }), 'size: letter; margin: 10mm;');
          const t = await window.SEGEMAT_PDF.ticket(inv, s, mm);
          if (b.dataset.pr === 'ticket') return printImage(t, `size: ${mm}mm auto; margin: 0;`);
          // Compartir el ticket con la app de la impresora (RawBT, etc.)
          if (navigator.canShare && navigator.canShare({ files: [t] })) {
            try { await navigator.share({ files: [t], title: inv.number }); } catch (e) { if (e.name !== 'AbortError') throw e; }
          } else {
            const a = document.createElement('a'); a.href = URL.createObjectURL(t); a.download = t.name; a.click();
            toast('Se descargó el ticket. Ábrelo con la app de tu impresora.');
          }
        })));
      },
    });
  }

  async function invoiceView(id) {
    const inv = await api('invoices/' + id);
    const isF = inv.kind === 'factura';
    const profit = inv.subtotal - inv.discount - inv.cost_total;
    const staff = isStaff();
    const buttons = [];
    if (isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async (d, close) => {
      if (!(await confirmBox(`¿Eliminar ${inv.number}? Si tenía materiales, vuelven al inventario.`))) return false;
      await api('invoices/' + id, { method: 'DELETE' }); invalidate('products'); toast('Eliminada'); refresh();
    } });
    buttons.push('spacer');
    if (staff || inv.status !== 'cobrada') buttons.push({ label: 'Editar', icon: 'edit', onClick: () => invoiceEditor({ invoice: inv }) });
    buttons.push({ label: 'PDF', icon: 'pdf', keepOpen: true, onClick: async () => { await window.SEGEMAT_PDF.download(inv, state.settings); } });
    buttons.push({ label: 'Imprimir', icon: 'printer', keepOpen: true, onClick: () => printInvoice(inv) });
    buttons.push({ label: 'Ticket 58 mm', icon: 'invoice', keepOpen: true, onClick: () => printInvoice(inv) });
    buttons.push({ label: 'WhatsApp', wa: true, icon: 'wa', keepOpen: true, onClick: () => shareInvoice(inv) });
    modal({
      title: `${isF ? 'Factura' : 'Cotización'} ${inv.number}`,
      wide: true,
      body: `
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          <div><div class="muted small">Cliente</div><div style="font-weight:650;font-size:1.05rem">${esc(inv.client_name || 'Cliente general')}</div>
            <div class="small muted">${esc([inv.client_phone, inv.client_address].filter(Boolean).join(' · '))}</div></div>
          <div class="right"><div class="small muted">Fecha: ${dateFmt(inv.date)}${inv.due_date ? ` · ${isF ? 'Vence' : 'Válida hasta'}: ${dateFmt(inv.due_date)}` : ''}</div>
            ${isF ? `<div style="margin-top:6px"><span class="badge ${inv.status}">${statusName(inv.status)}</span>${inv.paid_at ? ` <span class="small muted">el ${dateFmt(inv.paid_at)}</span>` : ''}</div>` : ''}</div>
        </div>
        ${isF ? `<div class="toolbar"><span class="small muted">Cambiar estado:</span><div class="tabs">${(staff ? ['pendiente', 'cobrada', 'anulada'] : ['pendiente', 'cobrada']).map((s) => `<button data-status="${s}" class="${inv.status === s ? 'active' : ''}">${statusName(s)}</button>`).join('')}</div></div>` :
          `<div class="toolbar"><button class="btn primary sm" data-convert>${icon('check')}Convertir en factura</button></div>`}
        <div class="table-wrap card"><table class="data"><thead><tr><th>Descripción</th><th class="right hide-mobile">Cant.</th><th class="right hide-mobile">Precio</th><th class="right">Importe</th></tr></thead><tbody>
          ${inv.items.filter((i) => i.item_type !== 'interno').map((i) => `<tr><td>${esc(i.description)}<div class="small muted only-mobile">${+i.qty} × ${money(i.unit_price)}</div></td><td class="right num hide-mobile">${+i.qty}</td><td class="right num hide-mobile">${money(i.unit_price)}</td><td class="right num" style="white-space:nowrap">${money(i.qty * i.unit_price)}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="sum"><div><span class="muted">Subtotal</span><span class="num">${money(inv.subtotal)}</span></div>
          ${inv.discount ? `<div><span class="muted">Descuento</span><span class="num">- ${money(inv.discount)}</span></div>` : ''}
          ${inv.tax ? `<div><span class="muted">ITBIS ${+inv.tax_rate}%</span><span class="num">${money(inv.tax)}</span></div>` : ''}
          <div class="grand"><span>Total</span><span class="num">${money(inv.total)}</span></div>
          ${staff ? `<div class="small"><span class="muted">Costo de materiales/servicio</span><span class="num">${money(inv.cost_total)}</span></div>
          <div class="small"><span class="muted">Ganancia (sin ITBIS)</span><span class="num" style="color:${profit >= 0 ? 'var(--green)' : 'var(--red)'}">${money(profit)}</span></div>` : ''}
        </div>
        ${inv.notes ? `<p class="small" style="white-space:pre-wrap"><b>Notas:</b> ${esc(inv.notes)}</p>` : ''}
        ${inv.items.some((i) => i.item_type === 'interno') ? `<div class="card pad internal" style="margin-top:12px"><h3 style="margin:0 0 6px">Materiales gastados (interno, el cliente no los ve)</h3>
          <div class="list">${inv.items.filter((i) => i.item_type === 'interno').map((i) => `<div class="item" style="cursor:default;padding:6px 0"><div class="main"><div class="title" style="font-weight:500">${esc(i.description)}</div></div>
            <div class="end num">${+i.qty}${staff ? ` × ${money(i.unit_cost)} = <b>${money(i.qty * i.unit_cost)}</b>` : ''}</div></div>`).join('')}</div>
          ${staff ? `<div class="small" style="text-align:right;margin-top:6px">Total en materiales gastados: <b>${money(inv.items.filter((i) => i.item_type === 'interno').reduce((s, i) => s + i.qty * i.unit_cost, 0))}</b></div>` : ''}</div>` : ''}
        <p class="small muted">Creada por ${esc(inv.created_by_name || '—')}</p>`,
      buttons,
      onOpen: (d, close) => {
        $$('[data-status]', d).forEach((b) => (b.onclick = guard(async () => {
          if (b.dataset.status === inv.status) return;
          if (b.dataset.status === 'anulada' && !(await confirmBox(`¿Anular ${inv.number}? Los materiales vuelven al inventario.`, 'Anular'))) return;
          await api(`invoices/${id}/status`, { method: 'POST', body: { status: b.dataset.status } });
          invalidate('products'); toast('Estado: ' + statusName(b.dataset.status)); close(); refresh(); setTimeout(() => invoiceView(id), 300);
        })));
        const conv = $('[data-convert]', d);
        if (conv) conv.onclick = guard(async () => {
          const r = await api(`invoices/${id}/convert`, { method: 'POST' });
          invalidate('products'); toast(`Factura ${r.number} creada`); close(); invTab = 'factura';
          if (location.hash.startsWith('#/facturas')) refresh(); else location.hash = '#/facturas';
          setTimeout(() => invoiceView(r.id), 300);
        });
      },
    });
  }

  // ================= CLIENTES =================
  let clientSearch = '';
  PAGES.clientes = async (main, arg) => {
    const clients = await load('clients', true);
    main.innerHTML = `
      <div class="page-head"><h1>Clientes</h1><div class="actions"><a class="btn" href="#/mapa">${icon('map')}Ver mapa</a><button class="btn primary" data-new>${icon('plus')}Nuevo cliente</button></div></div>
      <div class="toolbar"><input class="search" type="search" placeholder="Buscar por nombre, teléfono o dirección" value="${esc(clientSearch)}"></div>
      <div class="card"><div class="list" id="cl-list"></div></div>`;
    const draw = () => {
      const q = clientSearch.toLowerCase();
      const list = clients.filter((c) => !q || [c.name, c.phone, c.address, c.email].join(' ').toLowerCase().includes(q));
      $('#cl-list').innerHTML = list.length ? list.map((c) => `
        <div class="item" data-id="${c.id}"><div class="avatar">${esc(initials(c.name))}</div>
          <div class="main"><div class="title">${esc(c.name)}</div><div class="sub">${esc([c.phone, c.address].filter(Boolean).join(' · ') || 'Sin datos de contacto')}</div></div>
          <div class="end">${c.lat != null ? `<span class="badge neutral">${icon('map').replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-2px"')} En mapa</span>` : ''}</div></div>`).join('')
        : `<div class="empty">${clients.length ? 'No hay resultados.' : 'Aún no hay clientes. Agrega el primero.'}</div>`;
      $$('#cl-list .item').forEach((el) => (el.onclick = () => clientView(+el.dataset.id)));
    };
    draw();
    $('.search', main).oninput = debounce((e) => { clientSearch = e.target.value; draw(); }, 120);
    $('[data-new]', main).onclick = () => clientEditor(null, (id) => { refresh(); setTimeout(() => clientView(id), 400); });
    if (arg) { const c = shown.find((x) => x.id === +arg); if (c) { showCard(c); map.setView([c.lat, c.lng], 16); } else clientView(+arg); }
  };

  function clientEditor(c, after) {
    c = c || {};
    let marker = null, map = null;
    modal({
      title: c.id ? 'Editar cliente' : 'Nuevo cliente',
      body: `<div class="form">
        ${field('Nombre del cliente', 'name', c.name, 'text', 'required')}
        <p class="small muted" style="margin:-4px 0 0">Solo el nombre es obligatorio. Lo demás es opcional.</p>
        <div class="row">${field('Teléfono / WhatsApp (opcional)', 'phone', c.phone, 'tel', 'placeholder="809-000-0000"')}${field('Correo (opcional)', 'email', c.email, 'email')}</div>
        <div class="row">${field('Cédula o RNC (opcional)', 'rnc', c.rnc)}${field('Dirección (opcional)', 'address', c.address)}</div>
        ${select('Servicio principal (color del pin en el mapa)', 'category', [['', 'Automático (según sus trabajos)'], ...CAT_COLORS.map((x) => [x[0], x[0]]), ['Otros', 'Otros']], c.category)}
        <div><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">
          <span class="small muted" style="font-weight:550">Ubicación: toca el mapa para poner el pin</span>
          <div style="display:flex;gap:6px"><button type="button" class="btn sm" data-locate>${icon('locate')}Usar mi ubicación</button><button type="button" class="btn sm ghost" data-clear-pin>Quitar pin</button></div></div>
          <div class="map small" id="client-map"></div>
          <input name="maps_link" placeholder="…o pega aquí un enlace de Google Maps o coordenadas" style="margin-top:8px">
          <input type="hidden" name="lat" value="${c.lat ?? ''}"><input type="hidden" name="lng" value="${c.lng ?? ''}"></div>
        ${area('Notas', 'notes', c.notes)}
      </div>`,
      buttons: [{ label: 'Cancelar' }, {
        label: 'Guardar', primary: true,
        onClick: async (d) => {
          const f = formData(d);
          if (!f.name.trim()) throw new Error('Escribe el nombre del cliente');
          delete f.maps_link;
          let id = c.id;
          if (c.id) await api('clients/' + c.id, { method: 'PUT', body: f });
          else id = (await api('clients', { method: 'POST', body: f })).id;
          invalidate('clients'); toast('Cliente guardado');
          after && after(id);
        },
      }],
      onOpen: async (d) => {
        try {
          const has = c.lat != null;
          map = await makeMap($('#client-map', d), has ? [c.lat, c.lng] : null, has ? 16 : 8);
          const setPin = (lat, lng, zoom) => {
            $('[name=lat]', d).value = lat.toFixed(6); $('[name=lng]', d).value = lng.toFixed(6);
            if (marker) marker.setLatLng([lat, lng]); else marker = window.L.marker([lat, lng], { icon: pinIcon(), draggable: true }).addTo(map).on('dragend', (e) => setPin(e.target.getLatLng().lat, e.target.getLatLng().lng));
            if (zoom) map.setView([lat, lng], zoom);
          };
          if (has) setPin(c.lat, c.lng);
          map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
          $('[data-locate]', d).onclick = () => {
            if (!navigator.geolocation) return toast('Este dispositivo no da la ubicación', true);
            navigator.geolocation.getCurrentPosition((p) => setPin(p.coords.latitude, p.coords.longitude, 17), () => toast('No se pudo obtener la ubicación', true), { enableHighAccuracy: true, timeout: 10000 });
          };
          $('[data-clear-pin]', d).onclick = () => { if (marker) { map.removeLayer(marker); marker = null; } $('[name=lat]', d).value = ''; $('[name=lng]', d).value = ''; };
          $('[name=maps_link]', d).oninput = (e) => { const ll = parseCoords(e.target.value); if (ll) { setPin(ll[0], ll[1], 17); toast('Ubicación tomada del enlace'); } };
        } catch (e) { $('#client-map', d).innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
      },
    });
  }

  async function clientView(id) {
    const [clients, facturas, cotizaciones, maint] = await Promise.all([load('clients', true), api('invoices?kind=factura'), api('invoices?kind=cotizacion'), api('maintenances')]);
    const c = clients.find((x) => x.id === id);
    if (!c) return toast('Cliente no encontrado', true);
    const invs = [...facturas, ...cotizaciones].filter((i) => i.client_id === id).sort((a, b) => b.date.localeCompare(a.date));
    const ms = maint.filter((m) => m.client_id === id);
    const owed = facturas.filter((i) => i.client_id === id && i.status === 'pendiente').reduce((s, i) => s + i.total, 0);
    const buttons = [];
    if (isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox(`¿Eliminar a ${c.name}? Sus facturas se quedan, pero sin cliente.`))) return false;
      await api('clients/' + id, { method: 'DELETE' }); invalidate('clients'); toast('Cliente eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Editar', icon: 'edit', onClick: () => clientEditor(c, () => { refresh(); }) });
    modal({
      title: c.name, wide: true,
      body: `
        <div class="toolbar">
          ${c.phone ? `<a class="btn wa sm" target="_blank" rel="noopener" href="${waLink(c.phone, `Hola ${c.name.split(' ')[0]}, le saluda ${state.settings.company_name || 'SEGEMAT'}.`)}">${icon('wa')}WhatsApp</a>
          <a class="btn sm" href="tel:${esc(c.phone)}">${icon('phone')}Llamar</a>` : ''}
          <a class="btn sm" target="_blank" rel="noopener" href="${wazeLink(c)}">${icon('nav')}Waze</a>
          <a class="btn sm" target="_blank" rel="noopener" href="${mapsLink(c)}">${icon('map')}Google Maps</a>
          <button class="btn sm" data-offer>${icon('tag')}Enviar ofertas</button>
          <button class="btn sm primary" data-inv>${icon('plus')}Factura</button>
          <button class="btn sm" data-quote>${icon('plus')}Cotización</button>
          <button class="btn sm" data-maint>${icon('cal')}Mantenimiento</button>
          <button class="btn sm" data-job>${icon('briefcase')}Trabajo</button>
        </div>
        <div class="grid two" style="margin-bottom:14px">
          <div class="card pad small" style="display:grid;gap:4px">
            ${c.phone ? `<div><span class="muted">Teléfono:</span> ${esc(c.phone)}</div>` : ''}
            ${c.email ? `<div><span class="muted">Correo:</span> ${esc(c.email)}</div>` : ''}
            ${c.rnc ? `<div><span class="muted">RNC/Cédula:</span> ${esc(c.rnc)}</div>` : ''}
            ${c.address ? `<div><span class="muted">Dirección:</span> ${esc(c.address)}</div>` : ''}
            ${c.notes ? `<div style="white-space:pre-wrap"><span class="muted">Notas:</span> ${esc(c.notes)}</div>` : ''}
            <div><span class="muted">Debe:</span> <b>${money(owed)}</b></div>
          </div>
          ${c.lat != null ? '<div class="map small" id="cv-map" style="height:180px"></div>' : '<div class="card pad small muted">Este cliente no tiene ubicación. Edítalo para poner su pin en el mapa.</div>'}
        </div>
        <h3 style="margin-bottom:8px">Facturas y cotizaciones</h3>
        <div class="card" style="margin-bottom:14px"><div class="list" id="cv-inv">${invs.length ? invs.map((i) => `
          <div class="item" data-id="${i.id}"><div class="main"><div class="title">${esc(i.number)}</div><div class="sub">${dateFmt(i.date)}</div></div>
          <div class="end"><b class="num">${money(i.total)}</b>${i.kind === 'factura' ? `<span class="badge ${i.status}">${statusName(i.status)}</span>` : '<span class="badge neutral">Cotización</span>'}</div></div>`).join('') : '<div class="empty">Sin facturas todavía.</div>'}</div></div>
        <h3 style="margin-bottom:8px">Mantenimientos</h3>
        <div class="card"><div class="list">${ms.length ? ms.map((m) => `<div class="item"><div class="main"><div class="title">${esc(m.title)}</div><div class="sub">${m.every_months ? 'Cada ' + m.every_months + ' mes(es)' : 'Una vez'}</div></div><div class="end">${maintBadge(m)}</div></div>`).join('') : '<div class="empty">Sin mantenimientos.</div>'}</div></div>`,
      buttons,
      onOpen: async (d, close) => {
        $$('#cv-inv .item', d).forEach((el) => (el.onclick = () => { close(); invoiceView(+el.dataset.id); }));
        $('[data-inv]', d).onclick = () => { close(); invoiceEditor({ kind: 'factura', clientId: id }); };
        $('[data-quote]', d).onclick = () => { close(); invoiceEditor({ kind: 'cotizacion', clientId: id }); };
        $('[data-maint]', d).onclick = () => { close(); maintEditor({ client_id: id }); };
        $('[data-job]', d).onclick = () => { close(); jobEditor(null, { client_id: id }); };
        $('[data-offer]', d).onclick = () => offerSender(c);
        if (c.lat != null) {
          try { const map = await makeMap($('#cv-map', d), [c.lat, c.lng], 16); window.L.marker([c.lat, c.lng], { icon: pinIcon() }).addTo(map); } catch (e) {}
        }
      },
    });
  }

  // ================= MAPA =================
  // Colores por tipo de servicio
  const CAT_COLORS = [
    ['Aire acondicionado', '#e03131', /aire|a\/c|split|clima/i],
    ['Sheetrock (paneles de yeso)', '#1c7ed6', /sheetrock|yeso|drywall|plafon|plafón/i],
    ['Electricidad', '#f2b705', /el[eé]ctric|cable|breaker|planta|luz|inversor/i],
    ['Plomería', '#15aabf', /plomer|tuber|agua|bomba|cisterna|tinaco/i],
    ['Pintura', '#9c36b5', /pintur/i],
    ['Construcción', '#8d5524', /construc|obra|remodel|ampliaci/i],
    ['Albañilería', '#e8590c', /alba[nñ]il|bloque|cemento|piso|cerámic/i],
    ['Impermeabilización', '#2f9e44', /impermeab|techo/i],
  ];
  const OTHER_COLOR = '#868e96';
  function catOf(text) {
    for (const [name, , re] of CAT_COLORS) if (re.test(text || '')) return name;
    return null;
  }
  const catColor = (cat) => (CAT_COLORS.find((c) => c[0] === cat) || [null, OTHER_COLOR])[1];
  const pinIconFor = (color, alert) => window.L.divIcon({
    className: '', iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28],
    html: `<div class="pin2${alert ? ' alert' : ''}" style="--c:${color}"><i></i></div>`,
  });

  // Filtros del mapa (se recuerdan mientras la app está abierta)
  const mapF = { cat: 'todos', maint: 'todos', from: '', to: '', extra: '', near: 0, q: '' };
  let myPos = null, geoWatch = null;
  const kmBetween = (a, b) => {
    const R = 6371, rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  PAGES.mapa = async (main, arg) => {
    const data = await api('map');
    const clients = data.clients;
    const pinned = clients.filter((c) => c.lat != null);
    pinned.forEach((c) => {
      const auto = (c.texts || []).map(catOf).find(Boolean) || null;
      c.mainCat = c.category && c.category !== 'Otros' ? c.category : (c.category === 'Otros' ? null : auto);
    });
    const present = [...new Set(pinned.map((c) => c.mainCat || 'Otros'))];
    const alerts = pinned.filter((c) => c.alert).length;
    const t = today();
    const maintOk = (c) => {
      const d = c.next_due;
      switch (mapF.maint) {
        case 'toca': return c.alert;
        case 'vencido': return d && d < t;
        case '30': return d && d <= addDays(t, 30);
        case '90': return d && d <= addDays(t, 90);
        case 'rango': return d && (!mapF.from || d >= mapF.from) && (!mapF.to || d <= mapF.to);
        case 'sin': return !d;
        default: return true;
      }
    };
    const extraOk = (c) => mapF.extra === 'deuda' ? c.owed > 0 : mapF.extra === 'trabajos' ? c.open_jobs > 0 : mapF.extra === 'nuevos' ? !c.invoices : true;
    const nearOk = (c) => !mapF.near || !myPos || kmBetween(myPos, c) <= mapF.near;
    const qOk = (c) => !mapF.q || `${c.name} ${c.address || ''} ${c.phone || ''}`.toLowerCase().includes(mapF.q.toLowerCase());
    const catOk = (c) => mapF.cat === 'todos' || (mapF.cat === 'alerta' ? c.alert : (c.mainCat || 'Otros') === mapF.cat);
    const shown = pinned.filter((c) => catOk(c) && maintOk(c) && extraOk(c) && nearOk(c) && qOk(c));
    const active = [mapF.cat !== 'todos', mapF.maint !== 'todos', !!mapF.extra, !!mapF.near, !!mapF.q].filter(Boolean).length;
    main.innerHTML = `
      <div class="page-head"><div><h1>Mapa de clientes</h1><div class="muted small">Se ven <b>${shown.length}</b> de ${pinned.length} clientes con ubicación${alerts ? ` · <b style="color:var(--red)">${alerts} con mantenimiento pendiente</b>` : ''}</div></div>
        <div class="actions"><button class="btn" data-me>${icon('locate')}Mi ubicación</button><button class="btn primary" data-new>${icon('plus')}Nuevo cliente</button></div></div>
      <div class="toolbar map-filters">
        <button class="chip ${mapF.cat === 'todos' ? 'active' : ''}" data-f="todos">Todos los tipos</button>
        <button class="chip ${mapF.cat === 'alerta' ? 'active' : ''}" data-f="alerta"><span class="dot blink" style="--c:var(--red)"></span>Toca mantenimiento${alerts ? ` (${alerts})` : ''}</button>
        ${present.map((cat) => `<button class="chip ${mapF.cat === cat ? 'active' : ''}" data-f="${esc(cat)}"><span class="dot" style="--c:${cat === 'Otros' ? OTHER_COLOR : catColor(cat)}"></span>${esc(cat.replace(' (paneles de yeso)', ''))}</button>`).join('')}
      </div>
      <details class="map-more" ${window.innerWidth > 760 || mapF.maint !== 'todos' || mapF.extra || mapF.near || mapF.q ? 'open' : ''}><summary>Más filtros: mantenimiento, deudas, distancia y búsqueda</summary>
      <div class="map-tools">
        <label class="field"><span>Mantenimiento</span><select data-mf="maint">
          ${[['todos', 'Todos'], ['toca', 'Ya le toca (aviso)'], ['vencido', 'Vencido'], ['30', 'En los próximos 30 días'], ['90', 'En los próximos 3 meses'], ['rango', 'Entre fechas…'], ['sin', 'Sin mantenimiento programado']].map(([v, l]) => `<option value="${v}" ${mapF.maint === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${mapF.maint === 'rango' ? `<label class="field"><span>Desde</span><input type="date" data-mf="from" value="${esc(mapF.from)}"></label><label class="field"><span>Hasta</span><input type="date" data-mf="to" value="${esc(mapF.to)}"></label>` : ''}
        <label class="field"><span>Mostrar</span><select data-mf="extra">
          ${[['', 'Todos los clientes'], ['deuda', 'Con facturas por cobrar'], ['trabajos', 'Con trabajos abiertos'], ['nuevos', 'Sin facturas todavía']].map(([v, l]) => `<option value="${v}" ${mapF.extra === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Cerca de mí</span><select data-mf="near">
          ${[[0, 'Cualquier distancia'], [2, 'A 2 km'], [5, 'A 5 km'], [10, 'A 10 km'], [25, 'A 25 km'], [50, 'A 50 km']].map(([v, l]) => `<option value="${v}" ${+mapF.near === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field" style="flex:1;min-width:180px"><span>Buscar</span><input type="search" data-mf="q" value="${esc(mapF.q)}" placeholder="Nombre, dirección o teléfono"></label>
        ${active ? `<button class="btn ghost" data-clear style="align-self:end">${icon('x')}Quitar filtros</button>` : ''}
      </div></details>
      <div class="map-wrap"><div class="map" id="big-map"></div><div class="map-card hidden" data-mcard></div></div>
      <p class="small muted">Toca un pin para ver la tarjeta del cliente (con Ver ficha, Factura, Trabajo, Llamar, WhatsApp y Cómo llegar en Google Maps o Waze). Los pines que parpadean son clientes a los que ya les toca mantenimiento. El punto azul eres tú.${clients.length - pinned.length ? ` Para que un cliente aparezca aquí, ábrelo en <a href="#/clientes">Clientes</a>, toca Editar y pon su pin.` : ''}</p>`;
    $('[data-new]', main).onclick = () => clientEditor(null, (id) => { refresh(); setTimeout(() => clientView(id), 400); });
    $$('[data-f]', main).forEach((b) => (b.onclick = () => { mapF.cat = b.dataset.f; refresh(); }));
    $$('[data-mf]', main).forEach((el) => {
      const k = el.dataset.mf;
      const apply = () => {
        mapF[k] = k === 'near' ? +el.value : el.value;
        if (k === 'near' && mapF.near && !myPos) toast('Toca "Mi ubicación" para usar el filtro de distancia');
        refresh();
      };
      if (k === 'q') el.oninput = debounce(apply, 400); else el.onchange = apply;
    });
    const clr = $('[data-clear]', main); if (clr) clr.onclick = () => { Object.assign(mapF, { cat: 'todos', maint: 'todos', from: '', to: '', extra: '', near: 0, q: '' }); refresh(); };
    const map = await makeMap($('#big-map'));
    const L = window.L;
    const markers = shown.map((c) => {
      const tip = `<b>${esc(c.name)}</b>${c.next_due ? `<br>Mantenimiento: ${dateFmt(c.next_due)}` : ''}${c.owed > 0 ? `<br>Debe: ${money(c.owed)}` : ''}${c.open_jobs ? `<br>Trabajos abiertos: ${c.open_jobs}` : ''}${myPos ? `<br>A ${kmBetween(myPos, c).toFixed(1)} km de ti` : ''}`;
      const mk = L.marker([c.lat, c.lng], { icon: pinIconFor(c.mainCat ? catColor(c.mainCat) : OTHER_COLOR, c.alert), title: c.name }).addTo(map);
      mk.bindTooltip(tip, { direction: 'top', offset: [0, -26] });
      mk.on('click', () => { showCard(c); map.panTo([c.lat, c.lng]); });
      return mk;
    });
    // Tarjeta del cliente (al tocar un pin). "Ver ficha" abre la ficha completa.
    const card = $('[data-mcard]', main);
    const showCard = (c) => {
      const t0 = today();
      const maintTxt = c.alert ? `<span class="mc-badge red">${icon('cal')}Le toca mantenimiento${c.next_due ? ' · ' + dateFmt(c.next_due) : ''}</span>`
        : c.next_due ? `<span class="mc-badge ${c.next_due < t0 ? 'red' : 'blue'}">${icon('cal')}${c.next_due < t0 ? 'Vencido' : 'Próximo'}: ${dateFmt(c.next_due)}</span>`
        : `<span class="mc-badge">${icon('cal')}Sin mantenimiento</span>`;
      const catC = c.mainCat ? catColor(c.mainCat) : OTHER_COLOR;
      card.innerHTML = `<button type="button" class="mc-x" data-mc-close aria-label="Cerrar">${icon('x')}</button>
        <h3>${esc(c.name)}</h3>
        <div class="mc-sub">${[c.phone ? esc(c.phone) : '', c.address ? esc(c.address) : ''].filter(Boolean).join(' · ') || 'Sin teléfono ni dirección'}</div>
        <div class="mc-badges"><span class="mc-badge" style="--c:${catC}"><span class="dot" style="--c:${catC}"></span>${esc((c.mainCat || 'Otros').replace(' (paneles de yeso)', ''))}</span>
          ${maintTxt}
          ${c.owed > 0 ? `<span class="mc-badge red">${icon('cash')}Debe ${money(c.owed)}</span>` : c.invoices ? `<span class="mc-badge green">${icon('check')}Al día</span>` : `<span class="mc-badge">${icon('invoice')}Sin facturas</span>`}
          ${c.open_jobs ? `<span class="mc-badge blue">${icon('briefcase')}${c.open_jobs} trabajo${c.open_jobs > 1 ? 's' : ''} abierto${c.open_jobs > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="mc-sub">${icon('nav')} ${myPos ? `A <b>${kmBetween(myPos, c).toFixed(1)} km</b> de ti` : 'Toca "Mi ubicación" para ver a qué distancia está'}</div>
        <div class="mc-actions">
          <button type="button" class="btn mc-dark" data-mc="ficha">${icon('users')}Ver ficha</button>
          <button type="button" class="btn mc-yellow" data-mc="factura">${icon('plus')}Factura</button>
          <button type="button" class="btn" data-mc="trabajo">${icon('briefcase')}Trabajo</button>
          ${c.phone ? `<a class="btn" href="tel:${esc(String(c.phone).replace(/[^0-9+]/g, ''))}">${icon('phone')}Llamar</a>
          <a class="btn" href="${waLink(c.phone, '')}" target="_blank" rel="noopener">${icon('wa')}WhatsApp</a>` : ''}
        </div>
        <div class="mc-title">Cómo llegar</div>
        <div class="mc-go">
          <a class="btn mc-gmaps" href="https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}" target="_blank" rel="noopener">${icon('nav')}Google Maps</a>
          <a class="btn mc-waze" href="https://waze.com/ul?ll=${c.lat},${c.lng}&navigate=yes" target="_blank" rel="noopener">${icon('map')}Waze</a>
        </div>`;
      card.classList.remove('hidden');
      $('[data-mc-close]', card).onclick = () => card.classList.add('hidden');
      $('[data-mc="ficha"]', card).onclick = () => clientView(c.id);
      $('[data-mc="factura"]', card).onclick = () => invoiceEditor({ kind: 'factura', clientId: c.id });
      $('[data-mc="trabajo"]', card).onclick = () => jobEditor(null, { client_id: c.id });
    };
    map.on('click', () => card.classList.add('hidden'));
    // Mi ubicación: punto azul que se mueve contigo
    let meMarker = null, meCircle = null;
    const drawMe = () => {
      if (!myPos) return;
      if (!meMarker) {
        meCircle = L.circle([myPos.lat, myPos.lng], { radius: myPos.acc || 30, color: '#1c7ed6', weight: 1, fillOpacity: 0.12 }).addTo(map);
        meMarker = L.marker([myPos.lat, myPos.lng], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] }), zIndexOffset: 1000, title: 'Tú estás aquí' }).addTo(map).bindTooltip('Tú estás aquí');
      } else { meMarker.setLatLng([myPos.lat, myPos.lng]); meCircle.setLatLng([myPos.lat, myPos.lng]).setRadius(myPos.acc || 30); }
    };
    const startGeo = (center) => {
      if (!navigator.geolocation) return toast('Este equipo no permite ver la ubicación', true);
      if (geoWatch !== null) navigator.geolocation.clearWatch(geoWatch);
      let first = true;
      geoWatch = navigator.geolocation.watchPosition((p) => {
        const hadPos = !!myPos;
        myPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
        if (!$('#big-map')) { navigator.geolocation.clearWatch(geoWatch); geoWatch = null; return; }
        drawMe();
        if (center && first) map.setView([myPos.lat, myPos.lng], Math.max(map.getZoom(), 14));
        if (first && !hadPos && mapF.near) refresh();
        first = false;
      }, (e) => toast(e.code === 1 ? 'Permite el acceso a la ubicación en el navegador para verte en el mapa' : 'No se pudo obtener tu ubicación', true), { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 });
    };
    $('[data-me]', main).onclick = () => { if (myPos) { drawMe(); map.setView([myPos.lat, myPos.lng], Math.max(map.getZoom(), 14)); } startGeo(!myPos); };
    drawMe();
    // Si ya diste permiso antes, se muestra solo
    try { navigator.permissions?.query({ name: 'geolocation' }).then((r) => { if (r.state === 'granted') startGeo(false); }).catch(() => {}); } catch (e) {}
    if (markers.length) map.fitBounds(L.featureGroup(markers).getBounds().pad(0.2), { maxZoom: 15 });
    else if (myPos) map.setView([myPos.lat, myPos.lng], 13);
    if (arg) clientView(+arg);
  };

  // ================= SERVICIOS =================
  let svcSearch = '';
  PAGES.servicios = async (main) => {
    const services = await load('services', true);
    main.innerHTML = `
      <div class="page-head"><div><h1>Servicios</h1><div class="muted small">Catálogo con precios y ofertas</div></div>
        <div class="actions"><button class="btn wa" data-offers>${icon('wa')}Enviar ofertas</button><button class="btn primary" data-new>${icon('plus')}Nuevo servicio</button></div></div>
      <div class="toolbar"><input class="search" type="search" placeholder="Buscar servicio o categoría" value="${esc(svcSearch)}"></div>
      <div class="card"><div class="list" id="svc-list"></div></div>`;
    const draw = () => {
      const q = svcSearch.toLowerCase();
      const list = services.filter((s) => !q || [s.name, s.category, s.description].join(' ').toLowerCase().includes(q));
      $('#svc-list').innerHTML = list.length ? list.map((s) => `
        <div class="item" data-id="${s.id}" style="${s.active ? '' : 'opacity:.55'}">
          <div class="main"><div class="title">${esc(s.name)} ${offerActive(s) ? '<span class="badge oferta">Oferta</span>' : ''} ${s.active ? '' : '<span class="badge neutral">Inactivo</span>'}</div>
            <div class="sub">${esc([s.category, s.description].filter(Boolean).join(' · ') || '—')}</div></div>
          <div class="end">${offerActive(s) ? `<b class="num" style="color:var(--red)">${money(s.offer_price)}</b><span class="small muted num" style="text-decoration:line-through">${money(s.price)}</span>` : `<b class="num">${money(s.price)}</b>`}</div></div>`).join('')
        : `<div class="empty">${services.length ? 'No hay resultados.' : 'Aún no hay servicios. Crea el primero (por ejemplo: "Instalación de Sheetrock por m²").'}</div>`;
      $$('#svc-list .item').forEach((el) => (el.onclick = () => serviceEditor(services.find((s) => s.id === +el.dataset.id))));
    };
    draw();
    $('.search', main).oninput = debounce((e) => { svcSearch = e.target.value; draw(); }, 120);
    $('[data-new]', main).onclick = () => serviceEditor(null);
    $('[data-offers]', main).onclick = () => offerSender(null);
  };

  function serviceEditor(s) {
    s = s || { active: 1 };
    const buttons = [];
    if (s.id && isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox(`¿Eliminar el servicio "${s.name}"? Si solo quieres ocultarlo, desmarca "Activo".`))) return false;
      await api('services/' + s.id, { method: 'DELETE' }); invalidate('services'); toast('Servicio eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Cancelar' }, {
      label: 'Guardar', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.name.trim()) throw new Error('Escribe el nombre del servicio');
        if (s.id) await api('services/' + s.id, { method: 'PUT', body: f }); else await api('services', { method: 'POST', body: f });
        invalidate('services'); toast('Servicio guardado'); refresh();
      },
    });
    modal({
      title: s.id ? 'Editar servicio' : 'Nuevo servicio',
      body: `<div class="form">
        ${field('Nombre del servicio', 'name', s.name, 'text', 'required placeholder="Ej.: Instalación de Sheetrock por m²"')}
        ${field('Categoría', 'category', s.category, 'text', 'list="svc-cats"')}${datalist('svc-cats', SERVICE_CATEGORIES)}
        ${area('Descripción (qué incluye)', 'description', s.description)}
        <div class="row">
          ${field('Precio normal (RD$)', 'price', s.price ?? '', 'number', 'min="0" step="0.01" inputmode="decimal"')}
          ${field('Costo estimado (RD$)', 'cost', s.cost ?? '', 'number', 'min="0" step="0.01" inputmode="decimal" title="Lo que te cuesta hacerlo (mano de obra, etc.). Se usa para calcular la ganancia."')}
        </div>
        <div class="card pad" style="background:var(--surface-2);border:0;display:grid;gap:12px">
          <b class="small">Oferta (opcional)</b>
          <div class="row">${field('Precio de oferta (RD$)', 'offer_price', s.offer_price ?? '', 'number', 'min="0" step="0.01" inputmode="decimal" placeholder="Vacío = sin oferta"')}
          ${field('Oferta válida hasta', 'offer_until', s.offer_until, 'date')}</div>
        </div>
        <label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Activo (aparece al facturar)</label>
      </div>`,
      buttons,
    });
  }

  async function offerSender(client) {
    const [services, clients] = await Promise.all([load('services', true), load('clients')]);
    const active = services.filter((s) => s.active);
    if (!active.length) return toast('Primero crea servicios en el catálogo', true);
    const pre = new Set(active.filter(offerActive).map((s) => s.id));
    const build = (d) => {
      const chosen = $$('[data-svc]:checked', d).map((c) => active.find((s) => s.id === +c.dataset.svc));
      const cid = $('[name=client]', d).value;
      const cl = clients.find((c) => c.id == cid);
      const head = (state.settings.offer_message || '¡Hola {cliente}! En SEGEMAT tenemos estas ofertas para usted:').replace('{cliente}', cl ? cl.name.split(' ')[0] : '');
      const lines = chosen.map((s) => offerActive(s)
        ? `• *${s.name}*: ~${money(s.price)}~ ahora *${money(s.offer_price)}*${s.offer_until ? ' (hasta el ' + dateFmt(s.offer_until) + ')' : ''}`
        : `• *${s.name}*: ${money(s.price)}`).join('\n');
      return `${head.replace(/\s+!/, '!').replace('¡Hola !', '¡Hola!')}\n\n${lines}\n\n${state.settings.company_name || 'SEGEMAT'}${state.settings.company_phone ? ' · ' + state.settings.company_phone : ''}`;
    };
    modal({
      title: 'Enviar ofertas por WhatsApp', wide: true,
      body: `<div class="form">
        <label class="field"><span>Para</span><div style="display:flex;gap:6px"><select name="client" style="flex:1"><option value="">Elegir el contacto en WhatsApp</option>${clients.filter((c) => c.phone).map((c) => `<option value="${c.id}" ${client?.id === c.id ? 'selected' : ''}>${esc(c.name)} · ${esc(c.phone)}</option>`).join('')}</select>
          <button type="button" class="btn" data-new-client>${icon('plus')}Nuevo cliente</button></div></label>
        <div><div class="small muted" style="margin-bottom:6px;font-weight:550">Servicios a incluir</div>
          <div class="card" style="max-height:240px;overflow:auto"><div class="list">${active.map((s) => `
            <label class="item" style="cursor:pointer"><input type="checkbox" data-svc="${s.id}" ${pre.has(s.id) ? 'checked' : ''} style="width:18px;height:18px;min-height:0">
            <div class="main"><div class="title">${esc(s.name)}</div></div><div class="end">${offerActive(s) ? `<b style="color:var(--red)">${money(s.offer_price)}</b>` : money(s.price)}</div></label>`).join('')}</div></div></div>
        <label class="field"><span>Mensaje (lo puedes cambiar)</span><textarea name="msg" style="min-height:170px"></textarea></label>
      </div>`,
      buttons: [{ label: 'Cancelar' }, {
        label: 'Abrir WhatsApp', wa: true, icon: 'wa', onClick: async (d) => {
          const cl = clients.find((c) => c.id == $('[name=client]', d).value);
          const msg = $('[name=msg]', d).value;
          window.open(cl ? waLink(cl.phone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
          api('whatsapp-log', { method: 'POST', body: { entity: 'oferta', detail: `Ofertas a ${cl ? cl.name : 'contacto de WhatsApp'}` } }).catch(() => {});
        },
      }],
      onOpen: (d) => {
        let touched = false;
        const upd = () => { if (!touched) $('[name=msg]', d).value = build(d); };
        $('[name=msg]', d).oninput = () => (touched = true);
        $$('[data-svc]', d).forEach((c) => (c.onchange = () => { touched = false; upd(); }));
        $('[name=client]', d).onchange = () => { touched = false; upd(); };
        $('[data-new-client]', d).onclick = () => clientEditor(null, async (id) => {
          const list = await load('clients', true);
          clients.splice(0, clients.length, ...list);
          $('[name=client]', d).innerHTML = '<option value="">Elegir el contacto en WhatsApp</option>' + list.filter((c) => c.phone).map((c) => `<option value="${c.id}" ${c.id === id ? 'selected' : ''}>${esc(c.name)} · ${esc(c.phone)}</option>`).join('');
          touched = false; upd();
        });
        upd();
      },
    });
  }

  // ================= INVENTARIO =================
  let prodKind = 'todos', prodSearch = '';
  PAGES.inventario = async (main) => {
    if (prodKind === 'activos') return assetsPage(main);
    const [products, yearStats, buys] = await Promise.all([load('products', true), api(`stats?from=${today().slice(0, 4)}-01-01&to=${today()}`), api('purchases')]);
    const prodProfit = yearStats.topProfit.filter((t) => t.item_type === 'producto');
    const value = products.reduce((s, p) => s + p.stock * p.cost, 0);
    const low = products.filter((p) => p.stock <= p.min_stock).length;
    main.innerHTML = `
      <div class="page-head"><div><h1>Inventario</h1><div class="muted small">Materiales de venta y materiales gastables (tornillos, cables…), con existencia y costo</div></div>
        <div class="actions"><button class="btn wa" data-share>${icon('wa')}Enviar lista</button><button class="btn" data-buy>${icon('box')}Registrar compra</button><button class="btn primary" data-new>${icon('plus')}Nuevo material</button></div></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Productos</div><div class="value">${products.length}</div></div>
        <div class="card kpi"><div class="label">Valor del inventario (al costo)</div><div class="value">${money(value)}</div></div>
        <div class="card kpi"><div class="label">Por agotarse</div><div class="value" style="color:${low ? 'var(--red)' : 'inherit'}">${low}</div></div>
      </div>
      ${prodProfit.length ? `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Materiales que más ganancia dejan este año</h2><a href="#/ganancias" class="small">Ver ganancias</a></div>
        <div class="list">${prodProfit.slice(0, 5).map((t, i) => `<div class="item" style="cursor:default"><div class="avatar" style="width:28px;height:28px;font-size:.8rem">${i + 1}</div>
          <div class="main"><div class="title">${esc(t.description)}</div><div class="sub">Vendido: ${+t.qty} · ${money(t.income)}</div></div>
          <div class="end num"><b style="color:var(--green)">${money(t.profit)}</b><span class="small muted">${t.income ? Math.round((t.profit / t.income) * 100) : 0}% margen</span></div></div>`).join('')}</div></div>` : ''}
      <div class="toolbar"><div class="tabs scroll-tabs">${[['todos', 'Todos'], ['venta', 'Para vender'], ['gastable', 'Gastables']].map(([k, t]) => `<button data-kind="${k}" class="${prodKind === k ? 'active' : ''}">${t} (${k === 'todos' ? products.length : products.filter((p) => (p.kind || 'venta') === k).length})</button>`).join('')}<button data-kind="activos">Mobiliario y herramientas</button></div>
        <input class="search" type="search" placeholder="Buscar material, código o categoría" value="${esc(prodSearch)}"></div>
      <div class="card table-wrap"><table class="data"><thead><tr><th>Material</th><th class="right">Existencia</th><th class="right hide-mobile">Costo</th><th class="right">Precio</th><th class="right hide-mobile">Margen</th><th></th></tr></thead><tbody id="prod-body"></tbody></table></div>`;
    const draw = () => {
      const q = prodSearch.toLowerCase();
      const list = products.filter((p) => (prodKind === 'todos' || (p.kind || 'venta') === prodKind) && (!q || [p.name, p.sku, p.category].join(' ').toLowerCase().includes(q)));
      $('#prod-body').innerHTML = list.length ? list.map((p) => {
        const margin = p.price > 0 ? Math.round(((p.price - p.cost) / p.price) * 100) : 0;
        return `<tr class="click" data-id="${p.id}"><td><div style="font-weight:600">${esc(p.name)}</div><div class="small muted">${p.kind === 'gastable' ? '<span class="badge neutral">Gastable</span> ' : ''}${esc([p.sku, p.category].filter(Boolean).join(' · '))}</div></td>
          <td class="right"><span class="badge ${p.stock <= p.min_stock ? 'low' : 'ok'}">${+p.stock} ${esc(p.unit || '')}</span></td>
          <td class="right num hide-mobile">${money(p.cost)}</td><td class="right num">${p.kind === 'gastable' && !p.price ? '<span class="muted small">Interno</span>' : money(p.price)}</td><td class="right num hide-mobile">${p.kind === 'gastable' && !p.price ? '—' : margin + '%'}</td>
          <td class="right" style="white-space:nowrap"><button class="btn sm" data-buyp="${p.id}" title="Registrar compra">${icon('plus')}<span class="hide-mobile">Compra</span></button> <button class="btn sm" data-adj="${p.id}" title="Salida o ajuste">±</button></td></tr>`;
      }).join('') : `<tr><td colspan="6"><div class="empty">${products.length ? 'No hay resultados.' : 'Aún no hay materiales. Agrega el primero.'}</div></td></tr>`;
      $$('[data-buyp]').forEach((b) => (b.onclick = () => purchaseEditor(products.find((p) => p.id === +b.dataset.buyp))));
      $$('#prod-body tr.click').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('[data-adj],[data-buyp]')) return; productEditor(products.find((p) => p.id === +tr.dataset.id)); }));
      $$('[data-adj]').forEach((b) => (b.onclick = () => stockAdjust(products.find((p) => p.id === +b.dataset.adj))));
    };
    draw();
    $('.search', main).oninput = debounce((e) => { prodSearch = e.target.value; draw(); }, 120);
    $('[data-new]', main).onclick = () => productEditor(null);
    $('[data-buy]', main).onclick = () => purchaseEditor(null);
    $$('[data-kind]', main).forEach((b) => (b.onclick = () => { prodKind = b.dataset.kind; refresh(); }));
    main.insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:14px"><div class="card-head"><h2>Últimas compras de materiales</h2></div>
      <div class="list">${buys.length ? buys.slice(0, 15).map((b) => `<div class="item" style="cursor:default"><div class="main"><div class="title">${esc(b.product_name)}</div>
        <div class="sub">${dateFmt(b.date)} · ${+b.qty} × ${money(b.unit_cost)}${b.supplier ? ' · ' + esc(b.supplier) : ''}${b.paid_from === 'caja' ? ' · Caja chica' : ''}</div></div>
        <div class="end num"><b>${money(b.total)}</b></div></div>`).join('') : '<div class="empty">Aún no hay compras. Usa "Registrar compra" cuando compres materiales.</div>'}</div></div>`);
    $('[data-share]', main).onclick = () => {
      const lowList = products.filter((p) => p.stock <= p.min_stock);
      shareWhatsApp(`*${state.settings.company_name || 'SEGEMAT'} · Inventario* (${dateFmt(today())})\n\n` +
        (lowList.length ? `*Por agotarse:*\n${lowList.map((p) => `⚠️ ${p.name}: quedan ${+p.stock} ${p.unit || ''}`).join('\n')}\n\n` : '') +
        `*Existencia:*\n${products.map((p) => `• ${p.name}: ${+p.stock} ${p.unit || ''} · ${money(p.price)}`).join('\n')}`);
    };
  };

  // ---- Mobiliario y herramientas (lo que la empresa tiene invertido; no se vende) ----
  const ASSET_KINDS = [['herramienta', 'Herramienta'], ['equipo', 'Equipo'], ['mobiliario', 'Mobiliario'], ['vehiculo', 'Vehículo']];
  const ASSET_COND = [['bueno', 'Bueno'], ['regular', 'Regular'], ['danado', 'Dañado']];
  const assetKindName = (k) => (ASSET_KINDS.find((x) => x[0] === k) || ASSET_KINDS[0])[1];
  let assetSearch = '', assetKind = 'todos';
  async function assetsPage(main) {
    const assets = await api('assets');
    const val = (a) => (+a.qty || 0) * (+a.unit_cost || 0);
    const total = assets.reduce((s, a) => s + val(a), 0);
    const byKind = (k) => assets.filter((a) => a.kind === k).reduce((s, a) => s + val(a), 0);
    main.innerHTML = `
      <div class="page-head"><div><h1>Inventario</h1><div class="muted small">Mobiliario, herramientas y equipos de la empresa: cuánto hay invertido</div></div>
        <div class="actions"><button class="btn wa" data-share>${icon('wa')}Enviar lista</button><button class="btn primary" data-new>${icon('plus')}Agregar artículo</button></div></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Total invertido</div><div class="value gold">${money(total)}</div></div>
        <div class="card kpi"><div class="label">Herramientas y equipos</div><div class="value">${money(byKind('herramienta') + byKind('equipo'))}</div></div>
        <div class="card kpi"><div class="label">Mobiliario</div><div class="value">${money(byKind('mobiliario'))}</div></div>
        <div class="card kpi"><div class="label">Vehículos</div><div class="value">${money(byKind('vehiculo'))}</div></div>
      </div>
      <div class="toolbar"><div class="tabs scroll-tabs"><button data-kind="todos">Todos</button><button data-kind="venta">Para vender</button><button data-kind="gastable">Gastables</button><button data-kind="activos" class="active">Mobiliario y herramientas (${assets.length})</button></div></div>
      <div class="toolbar"><div class="tabs scroll-tabs">${[['todos', 'Todo'], ...ASSET_KINDS].map(([k, t]) => `<button data-akind="${k}" class="${assetKind === k ? 'active' : ''}">${t}</button>`).join('')}</div>
        <input class="search" type="search" placeholder="Buscar artículo, categoría o dónde está" value="${esc(assetSearch)}"></div>
      <div class="card table-wrap"><table class="data"><thead><tr><th>Artículo</th><th class="right">Cant.</th><th class="right hide-mobile">Valor c/u</th><th class="right">Total</th><th class="right hide-mobile">Estado</th></tr></thead><tbody id="asset-body"></tbody></table></div>
      <p class="small muted" style="margin:8px 2px 0">Estas cosas <b>no se venden ni salen en las facturas</b>: sirven para saber cuánto tiene invertido la empresa. Si se compraron como gasto, regístralas también en Gastos (categoría Herramientas).</p>`;
    const draw = () => {
      const q = assetSearch.toLowerCase();
      const list = assets.filter((a) => (assetKind === 'todos' || a.kind === assetKind) && (!q || [a.name, a.category, a.location, a.serial].join(' ').toLowerCase().includes(q)));
      const sum = list.reduce((s, a) => s + val(a), 0);
      $('#asset-body').innerHTML = list.length ? list.map((a) => `<tr class="click" data-id="${a.id}"><td><div style="font-weight:600">${esc(a.name)}</div>
          <div class="small muted"><span class="badge neutral">${assetKindName(a.kind)}</span> ${esc([a.category, a.location].filter(Boolean).join(' · '))}</div></td>
          <td class="right num">${+a.qty}</td><td class="right num hide-mobile">${money(a.unit_cost)}</td><td class="right num"><b>${money(val(a))}</b></td>
          <td class="right hide-mobile"><span class="badge ${a.condition === 'danado' ? 'low' : a.condition === 'regular' ? 'pendiente' : 'ok'}">${(ASSET_COND.find((c) => c[0] === a.condition) || ASSET_COND[0])[1]}</span></td></tr>`).join('')
        + `<tr><td colspan="2" class="right"><b>Total${assetKind !== 'todos' || q ? ' de esta lista' : ''}</b></td><td class="hide-mobile"></td><td class="right num"><b>${money(sum)}</b></td><td class="hide-mobile"></td></tr>`
        : `<tr><td colspan="5"><div class="empty">${assets.length ? 'No hay resultados.' : 'Aún no hay mobiliario ni herramientas. Toca "Agregar artículo" para empezar (taladros, escaleras, escritorios, sillas…).'}</div></td></tr>`;
      $$('#asset-body tr.click').forEach((tr) => (tr.onclick = () => assetEditor(assets.find((a) => a.id === +tr.dataset.id))));
    };
    draw();
    $('.search', main).oninput = debounce((e) => { assetSearch = e.target.value; draw(); }, 120);
    $$('[data-akind]', main).forEach((b) => (b.onclick = () => { assetKind = b.dataset.akind; $$('[data-akind]', main).forEach((x) => x.classList.toggle('active', x === b)); draw(); }));
    $$('[data-kind]', main).forEach((b) => (b.onclick = () => { prodKind = b.dataset.kind; refresh(); }));
    $('[data-new]', main).onclick = () => assetEditor(null);
    $('[data-share]', main).onclick = () => shareWhatsApp(`*${state.settings.company_name || 'SEGEMAT'} · Mobiliario y herramientas* (${dateFmt(today())})\n\n` +
      ASSET_KINDS.map(([k, t]) => { const l = assets.filter((a) => a.kind === k); return l.length ? `*${t}:*\n${l.map((a) => `• ${a.name}: ${+a.qty} × ${money(a.unit_cost)} = ${money(val(a))}`).join('\n')}\n` : ''; }).filter(Boolean).join('\n') +
      `\n*Total invertido: ${money(total)}*`);
  }
  function assetEditor(a) {
    a = a || { kind: assetKind !== 'todos' ? assetKind : 'herramienta', qty: 1, condition: 'bueno' };
    const buttons = [];
    if (a.id && isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox(`¿Eliminar "${a.name}"?`))) return false;
      await api('assets/' + a.id, { method: 'DELETE' }); toast('Eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Cancelar' }, {
      label: 'Guardar', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.name.trim()) throw new Error('Escribe el nombre');
        if (a.id) await api('assets/' + a.id, { method: 'PUT', body: f }); else await api('assets', { method: 'POST', body: f });
        toast('Guardado'); refresh();
      },
    });
    modal({
      title: a.id ? 'Editar artículo' : 'Agregar mobiliario o herramienta',
      body: `<div class="form">
        ${field('Nombre', 'name', a.name, 'text', 'required placeholder="Ej.: Taladro DeWalt, Escalera de 8 pies, Escritorio"')}
        <div class="row">${select('Tipo', 'kind', ASSET_KINDS, a.kind)}${field('Categoría (opcional)', 'category', a.category, 'text', 'list="asset-cats" placeholder="Ej.: Eléctrica, Oficina"')}${datalist('asset-cats', ['Eléctrica', 'Manual', 'Medición', 'Seguridad', 'Oficina', 'Taller', 'Aire acondicionado', 'Sheetrock', 'Plomería'])}</div>
        <div class="row">${field('Cantidad', 'qty', a.qty ?? 1, 'number', 'min="0" step="any" inputmode="decimal"')}${field('Valor de cada uno (RD$)', 'unit_cost', a.unit_cost ?? '', 'number', 'min="0" step="0.01" inputmode="decimal"')}</div>
        <div class="row">${field('Fecha de compra (opcional)', 'purchase_date', a.purchase_date, 'date')}${select('Estado', 'condition', ASSET_COND, a.condition || 'bueno')}</div>
        <div class="row">${field('¿Dónde está o quién la tiene?', 'location', a.location, 'text', 'placeholder="Ej.: Oficina, camioneta, técnico Juan"')}${field('Serie o modelo (opcional)', 'serial', a.serial)}</div>
        ${area('Notas', 'notes', a.notes)}
      </div>`,
      buttons,
    });
  }

  function productEditor(p, after) {
    p = p || { unit: 'unidad', kind: prodKind === 'gastable' ? 'gastable' : 'venta' };
    const buttons = [];
    if (p.id && isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox(`¿Eliminar "${p.name}" del inventario?`))) return false;
      await api('products/' + p.id, { method: 'DELETE' }); invalidate('products'); toast('Eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Cancelar' }, {
      label: 'Guardar', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.name.trim()) throw new Error('Escribe el nombre');
        let id = p.id;
        if (p.id) await api('products/' + p.id, { method: 'PUT', body: f }); else id = (await api('products', { method: 'POST', body: f })).id;
        invalidate('products'); toast('Guardado');
        if (after) after(id); else refresh();
      },
    });
    modal({
      title: p.id ? 'Editar material' : 'Nuevo material',
      body: `<div class="form">
        ${field('Nombre', 'name', p.name, 'text', 'required placeholder="Ej.: Plancha de Sheetrock 4x8, Tornillo 1 1/4"')}
        ${select('Tipo', 'kind', [['venta', 'Material de venta (se le cobra al cliente como material)'], ['gastable', 'Material gastable (tornillos, cables… va dentro de la mano de obra)']], p.kind || 'venta')}
        <div class="row">${field('Código (opcional)', 'sku', p.sku)}${field('Categoría', 'category', p.category, 'text', 'list="prod-cats"')}${datalist('prod-cats', SERVICE_CATEGORIES)}</div>
        <div class="row">${field('Costo (RD$)', 'cost', p.cost ?? '', 'number', 'min="0" step="0.01" inputmode="decimal"')}${field('Precio de venta (RD$)', 'price', p.price ?? '', 'number', 'min="0" step="0.01" inputmode="decimal"')}</div>
        <div class="row">${field('Existencia', 'stock', p.stock ?? '', 'number', 'step="any" inputmode="decimal"')}${field('Avisar cuando queden', 'min_stock', p.min_stock ?? '', 'number', 'step="any" inputmode="decimal"')}${field('Unidad', 'unit', p.unit, 'text', 'list="units"')}${datalist('units', ['unidad', 'plancha', 'galón', 'cubeta', 'saco', 'pie', 'metro', 'm²', 'rollo', 'caja', 'libra', 'kit'])}</div>
        ${area('Notas', 'notes', p.notes)}
      </div>`,
      buttons,
    });
  }

  function stockAdjust(p) {
    modal({
      title: `Entrada / salida: ${p.name}`,
      body: `<div class="form"><p class="muted small" style="margin:0">Existencia actual: <b>${+p.stock} ${esc(p.unit || '')}</b></p>
        ${select('Movimiento', 'type', [['out', 'Salida (uso fuera de una factura, pérdida, daño)'], ['in', 'Entrada sin compra (devolución, regalo)'], ['set', 'Ajuste: corregir la existencia después de contar']], 'out')}
        ${field('Cantidad', 'qty', '', 'number', 'min="0" step="any" inputmode="decimal" required')}
        <label class="check" data-expwrap><input type="checkbox" name="expense" checked> Contar la salida como gasto (cantidad × costo ${money(p.cost)})</label>
        <p class="small muted" style="margin:0">Para una compra usa el botón <b>Compra</b>: así se guarda el precio y el suplidor.</p></div>`,
      onOpen: (d) => { $('[name=type]', d).onchange = (e) => $('[data-expwrap]', d).classList.toggle('hidden', e.target.value !== 'out'); },
      buttons: [{ label: 'Cancelar' }, {
        label: 'Aplicar', primary: true, onClick: async (d) => {
          const f = formData(d); const q = +f.qty;
          if (!q && f.type !== 'set') throw new Error('Escribe la cantidad');
          const stock = f.type === 'set' ? q : f.type === 'in' ? p.stock + q : p.stock - q;
          await api('products/' + p.id, { method: 'PUT', body: { stock } });
          if (f.type === 'out' && f.expense && p.cost > 0) await api('expenses', { method: 'POST', body: { date: today(), category: 'Materiales', description: `Uso/pérdida: ${q} ${p.unit || ''} de ${p.name}`, amount: q * p.cost } });
          invalidate('products'); toast(`Existencia: ${stock}`); refresh();
        },
      }],
    });
  }

  // ================= MANTENIMIENTOS =================
  const maintBadge = (m) => m.status === 'hecho' ? `<span class="badge hecho">Hecho</span>`
    : m.due_date < today() ? `<span class="badge vencido">Vencido · ${dateFmt(m.due_date)}</span>` : `<span class="badge pendiente">${dateFmt(m.due_date)}</span>`;
  let maintShowDone = false, maintFrom = '', maintTo = '';
  PAGES.mantenimientos = async (main) => {
    const raw = await api('maintenances');
    const inRange = (d) => (!maintFrom || (d || '').slice(0, 10) >= maintFrom) && (!maintTo || (d || '').slice(0, 10) <= maintTo);
    const all = raw.filter((m) => inRange(m.status === 'hecho' ? (m.done_at || m.due_date) : m.due_date));
    const t = today(), soon = addDays(t, 30);
    const pend = all.filter((m) => m.status !== 'hecho');
    const groups = [
      ['Vencidos', pend.filter((m) => m.due_date < t)],
      ['Próximos 30 días', pend.filter((m) => m.due_date >= t && m.due_date <= soon)],
      ['Más adelante', pend.filter((m) => m.due_date > soon)],
    ];
    if (maintShowDone) groups.push(['Hechos', all.filter((m) => m.status === 'hecho').sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''))]);
    main.innerHTML = `
      <div class="page-head"><div><h1>Mantenimientos</h1><div class="muted small">Fechas programadas por cliente</div></div>
        <div class="actions"><button class="btn" data-toggle>${maintShowDone ? 'Ocultar hechos' : 'Ver hechos'}</button><button class="btn wa" data-share>${icon('wa')}Enviar lista</button><button class="btn primary" data-new>${icon('plus')}Programar</button></div></div>
      <div class="toolbar range-bar"><div class="tabs"><button data-mrange="todo" class="${!maintFrom && !maintTo ? 'active' : ''}">Todas</button><button data-mrange="mes">Este mes</button><button data-mrange="prox">Próximos 3 meses</button></div>
        <label class="range-date"><span>Desde</span><input type="date" data-from value="${maintFrom}"></label>
        <label class="range-date"><span>Hasta</span><input type="date" data-to value="${maintTo}"></label></div>
      ${groups.map(([title, list]) => list.length ? `<h3 style="margin:16px 0 8px">${title} <span class="muted">(${list.length})</span></h3>
        <div class="card"><div class="list">${list.map((m) => `
          <div class="item" data-id="${m.id}"><div class="main"><div class="title">${esc(m.title)}</div>
            <div class="sub">${esc(m.client_name || 'Sin cliente')}${m.every_months ? ' · cada ' + m.every_months + ' mes(es)' : ''}</div></div>
            <div class="end">${maintBadge(m)}</div>${m.status !== 'hecho' && m.client_phone ? `<button class="btn wa sm icon" data-wa="${m.id}" title="Avisar por WhatsApp" aria-label="Avisar por WhatsApp">${icon('wa')}</button>` : ''}</div>`).join('')}</div></div>` : '').join('') || '<div class="card"><div class="empty">No hay mantenimientos en estas fechas.</div></div>'}`;
    $$('[data-mrange]', main).forEach((b) => (b.onclick = () => {
      const k = b.dataset.mrange;
      if (k === 'todo') { maintFrom = ''; maintTo = ''; }
      if (k === 'mes') { maintFrom = t.slice(0, 8) + '01'; maintTo = iso(new Date(new Date(t + 'T12:00:00').getFullYear(), new Date(t + 'T12:00:00').getMonth() + 1, 0, 12)); }
      if (k === 'prox') { maintFrom = t; maintTo = addMonths(t, 3); }
      refresh();
    }));
    const mf = $('[data-from]', main), mt = $('[data-to]', main);
    mf.onchange = mt.onchange = () => { maintFrom = mf.value; maintTo = mt.value; refresh(); };
    $$('[data-wa]', main).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); sendMaintAlert(all.find((m) => m.id === +b.dataset.wa)); }));
    $('[data-share]', main).onclick = () => shareWhatsApp(
      `*${state.settings.company_name || 'SEGEMAT'} · Mantenimientos*${maintFrom || maintTo ? `\n${maintFrom ? dateFmt(maintFrom) : '…'} al ${maintTo ? dateFmt(maintTo) : '…'}` : ''}\n\n` +
      (pend.length ? pend.sort((a, b) => a.due_date.localeCompare(b.due_date)).map((m) => `• ${dateFmt(m.due_date)}${m.due_date < t ? ' (vencido)' : ''}: ${m.title} · ${m.client_name || 'Sin cliente'}${m.client_address ? ' · ' + m.client_address : ''}`).join('\n') : 'No hay mantenimientos pendientes.'));
    $('[data-new]', main).onclick = () => maintEditor({});
    $('[data-toggle]', main).onclick = () => { maintShowDone = !maintShowDone; refresh(); };
    $$('.item[data-id]', main).forEach((el) => (el.onclick = () => maintEditor(all.find((m) => m.id === +el.dataset.id))));
  };

  async function maintEditor(m) {
    const clients = await load('clients');
    const isNew = !m.id;
    const buttons = [];
    if (m.id) {
      buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
        if (!(await confirmBox('¿Eliminar este mantenimiento?'))) return false;
        await api('maintenances/' + m.id, { method: 'DELETE' }); toast('Eliminado'); refresh();
      } });
      if (m.client_phone) buttons.push({ label: 'Avisar por WhatsApp', icon: 'wa', keepOpen: true, onClick: () => sendMaintAlert(m) });
    }
    buttons.push('spacer');
    if (m.id && m.status !== 'hecho') buttons.push({ label: 'Marcar hecho', icon: 'check', onClick: async () => {
      await api('maintenances/' + m.id, { method: 'PUT', body: { status: 'hecho' } });
      toast(m.every_months ? `Hecho. Te avisaré en ${m.every_months} mes(es).` : 'Marcado como hecho'); refresh();
    } });
    buttons.push({
      label: 'Guardar', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.title.trim()) throw new Error('Escribe qué mantenimiento es');
        if (isNew && f.mode === 'hecho') {
          const months = +f.every_months || 3;
          const r = await api('maintenances', { method: 'POST', body: { ...f, every_months: months, due_date: today(), status: 'pendiente' } });
          await api('maintenances/' + r.id, { method: 'PUT', body: { status: 'hecho' } });
          toast(`Guardado. La alerta saldrá el ${dateFmt(addMonths(today(), months))}.`);
        } else {
          if (!f.due_date) throw new Error('Elige la fecha');
          if (m.id) await api('maintenances/' + m.id, { method: 'PUT', body: f }); else await api('maintenances', { method: 'POST', body: { ...f, status: 'pendiente' } });
          toast('Guardado');
        }
        if (location.hash.startsWith('#/mantenimientos') || location.hash.startsWith('#/alertas')) refresh(); else location.hash = '#/mantenimientos';
      },
    });
    const clientOptions = (list, sel) => '<option value="">Sin cliente</option>' + list.map((c) => `<option value="${c.id}" ${String(c.id) === String(sel ?? '') ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    modal({
      title: m.id ? 'Mantenimiento' : 'Programar mantenimiento',
      body: `<div class="form">
        ${isNew ? `<div class="tabs" style="width:100%"><button type="button" data-mode="hecho" class="active" style="flex:1">Lo hice hoy</button><button type="button" data-mode="programar" style="flex:1">Programar una fecha</button></div>
          <input type="hidden" name="mode" value="hecho">` : ''}
        <label class="field"><span>Cliente</span><div style="display:flex;gap:6px"><select name="client_id" style="flex:1">${clientOptions(clients, m.client_id)}</select>
          <button type="button" class="btn icon" data-new-client title="Nuevo cliente" aria-label="Nuevo cliente">${icon('plus')}</button></div></label>
        ${field('¿Qué mantenimiento?', 'title', m.title, 'text', 'required list="maint-types" placeholder="Ej.: Limpieza de aire acondicionado"')}
        ${datalist('maint-types', ['Limpieza de aire acondicionado', 'Revisión eléctrica', 'Revisión de planta eléctrica', 'Revisión de plomería', 'Impermeabilización de techo', 'Pintura', 'Mantenimiento general'])}
        <div class="row">
          <div data-date-wrap ${isNew ? 'class="hidden"' : ''}>${field('Fecha', 'due_date', m.due_date || today(), 'date')}</div>
          ${select(isNew ? 'Avisarme para el próximo en' : 'Repetir', 'every_months', [...(isNew ? [] : [[0, 'No se repite']]), [1, '1 mes'], [2, '2 meses'], [3, '3 meses'], [4, '4 meses'], [6, '6 meses'], [12, '1 año']], m.every_months ?? 3)}
        </div>
        <p class="small muted" data-hint style="margin:0"></p>
        ${area('Notas', 'notes', m.notes)}
        ${m.status === 'hecho' ? `<p class="small muted">Hecho el ${dateTimeFmt(m.done_at)}</p>` : ''}
      </div>`,
      buttons,
      onOpen: (d) => {
        const hint = () => {
          const mode = $('[name=mode]', d)?.value;
          const n = +$('[name=every_months]', d).value;
          $('[data-hint]', d).textContent = mode === 'hecho'
            ? `Se guarda como hecho hoy y el ${dateFmt(addMonths(today(), n))} te aparecerá en Alertas para avisarle al cliente por WhatsApp.`
            : (n ? `Cuando lo marques como hecho, se programará el siguiente en ${n} mes(es).` : '');
        };
        $$('[data-mode]', d).forEach((b) => (b.onclick = () => {
          $$('[data-mode]', d).forEach((x) => x.classList.toggle('active', x === b));
          $('[name=mode]', d).value = b.dataset.mode;
          $('[data-date-wrap]', d).classList.toggle('hidden', b.dataset.mode === 'hecho');
          const sel = $('[name=every_months]', d);
          if (b.dataset.mode === 'programar' && !sel.querySelector('option[value="0"]')) sel.insertAdjacentHTML('afterbegin', '<option value="0">No se repite</option>');
          hint();
        }));
        $('[name=every_months]', d).onchange = hint;
        $('[data-new-client]', d).onclick = () => clientEditor(null, async (id) => {
          $('[name=client_id]', d).innerHTML = clientOptions(await load('clients', true), id);
        });
        hint();
      },
    });
  }
  function addMonths(s, n) { const d = new Date(s + 'T12:00:00'); d.setMonth(d.getMonth() + n); return iso(d); }

  // ================= ALERTAS =================
  const alertDays = () => +(state.settings.alert_days || 7);
  function maintAlertText(m) {
    const tpl = state.settings.maint_message || 'Hola {cliente}, le saluda {empresa}. Le recordamos que ya le toca el mantenimiento de "{servicio}" ({fecha}). ¿Le agendamos la visita?';
    return tpl.replace(/\{cliente\}/g, (m.client_name || '').split(' ')[0]).replace(/\{empresa\}/g, state.settings.company_name || 'SEGEMAT')
      .replace(/\{servicio\}/g, m.title).replace(/\{fecha\}/g, dateFmt(m.due_date)).replace(/\s+,/g, ',').replace(/\.\.(?=\s|$)/g, '.');
  }
  async function sendMaintAlert(m, after) {
    if (!m.client_phone) return toast('Este cliente no tiene teléfono. Edítalo en Clientes.', true);
    modal({
      title: `Avisar a ${m.client_name}`,
      body: `<label class="field"><span>Mensaje (lo puedes cambiar)</span><textarea name="msg" style="min-height:150px">${esc(maintAlertText(m))}</textarea></label>`,
      buttons: [{ label: 'Cancelar' }, { label: 'Enviar por WhatsApp', wa: true, icon: 'wa', onClick: async (d) => {
        window.open(waLink(m.client_phone, $('[name=msg]', d).value), '_blank');
        await api('maintenances/' + m.id, { method: 'PUT', body: { notified_at: new Date().toISOString().slice(0, 19).replace('T', ' ') } });
        api('whatsapp-log', { method: 'POST', body: { entity: 'mantenimiento', entity_id: m.id, detail: `Aviso a ${m.client_name}: ${m.title}` } }).catch(() => {});
        toast('Aviso registrado'); after ? after() : refresh(); updateAlertBadge();
      } }],
    });
  }
  function setBadge(route, n) {
    $$(`[data-route="${route}"]`).forEach((a) => {
      let b = a.querySelector('.count');
      if (!n) { if (b) b.parentNode.removeChild(b); return; }
      if (!b) { b = document.createElement('span'); b.className = 'count'; a.appendChild(b); }
      b.textContent = n;
    });
  }
  async function updateAlertBadge() {
    try {
      const jobs = await api('jobs');
      setBadge('trabajos', jobs.filter((j) => isStaff() ? j.status === 'pendiente' : j.status !== 'resuelto').length);
      if (isAdmin()) setBadge('usuarios', (await api('users')).filter((u) => u.role === 'pendiente' && u.active).length);
    } catch (e) {}
    if (!isStaff()) return;
    try {
      const all = await api('maintenances');
      const limit = addDays(today(), alertDays());
      const n = all.filter((m) => m.status !== 'hecho' && m.due_date <= limit && !m.notified_at).length;
      $$('[data-route="alertas"]').forEach((a) => {
        let b = a.querySelector('.count');
        if (!n) { if (b) b.parentNode.removeChild(b); return; }
        if (!b) { b = document.createElement('span'); b.className = 'count'; a.appendChild(b); }
        b.textContent = n;
      });
    } catch (e) {}
  }
  PAGES.alertas = async (main) => {
    const all = await api('maintenances');
    const t = today(), limit = addDays(t, alertDays());
    const pend = all.filter((m) => m.status !== 'hecho');
    const toSend = pend.filter((m) => m.due_date <= limit && !m.notified_at).sort((a, b) => a.due_date.localeCompare(b.due_date));
    const sent = pend.filter((m) => m.notified_at).sort((a, b) => b.notified_at.localeCompare(a.notified_at));
    const upcoming = pend.filter((m) => m.due_date > limit).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 15);
    const row = (m, actions) => `
      <div class="item" data-id="${m.id}"><div class="main"><div class="title">${esc(m.client_name || 'Sin cliente')}</div>
        <div class="sub">${esc(m.title)} · ${m.due_date < t ? 'venció el ' : ''}${dateFmt(m.due_date)}${m.notified_at ? ' · avisado el ' + dateTimeFmt(m.notified_at) : ''}</div></div>
        <div class="end" style="display:flex;gap:6px;align-items:center">${actions}</div></div>`;
    main.innerHTML = `
      <div class="page-head"><div><h1>Alertas</h1><div class="muted small">Clientes a los que les toca mantenimiento en los próximos ${alertDays()} días</div></div>
        <div class="actions"><button class="btn primary" data-new>${icon('plus')}Programar</button></div></div>
      <h3 style="margin:4px 0 8px">Para avisar <span class="muted">(${toSend.length})</span></h3>
      <div class="card"><div class="list" data-list="send">${toSend.length ? toSend.map((m) => row(m,
        `${m.due_date < t ? '<span class="badge vencido">Vencido</span>' : '<span class="badge pendiente">Pronto</span>'}
         <button class="btn wa sm" data-send="${m.id}">${icon('wa')}Avisar</button>`)).join('') : '<div class="empty">No hay clientes por avisar. ¡Todo al día!</div>'}</div></div>
      ${sent.length ? `<h3 style="margin:18px 0 8px">Ya avisados, falta hacer el trabajo <span class="muted">(${sent.length})</span></h3>
      <div class="card"><div class="list">${sent.map((m) => row(m, `<button class="btn sm" data-send="${m.id}">${icon('wa')}Otra vez</button><button class="btn sm" data-done="${m.id}">${icon('check')}Hecho</button>`)).join('')}</div></div>` : ''}
      <h3 style="margin:18px 0 8px">Próximas alertas</h3>
      <div class="card"><div class="list">${upcoming.length ? upcoming.map((m) => row(m, `<span class="badge neutral">${dateFmt(m.due_date)}</span>`)).join('') : '<div class="empty">Nada programado más adelante.</div>'}</div></div>
      <p class="small muted">Cuando registras un mantenimiento como "Lo hice hoy", la app crea sola la alerta para dentro de los meses que elijas. El mensaje se cambia en <a href="#/ajustes">Ajustes</a>.</p>`;
    $('[data-new]', main).onclick = () => maintEditor({});
    $$('[data-send]', main).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); sendMaintAlert(all.find((m) => m.id === +b.dataset.send)); }));
    $$('[data-done]', main).forEach((b) => (b.onclick = guard(async (e) => {
      e.stopPropagation();
      const m = all.find((x) => x.id === +b.dataset.done);
      await api('maintenances/' + m.id, { method: 'PUT', body: { status: 'hecho' } });
      toast(m.every_months ? `Hecho. Nueva alerta en ${m.every_months} mes(es).` : 'Marcado como hecho'); refresh(); updateAlertBadge();
    })));
    $$('.item[data-id]', main).forEach((el) => (el.onclick = () => maintEditor(all.find((m) => m.id === +el.dataset.id))));
  };

  // ================= GANANCIAS Y GASTOS =================
  let period = 'mes', chartMode = 'mensual', customFrom = '', customTo = '';
  function periodRange() {
    const t = new Date(today() + 'T12:00:00');
    if (period === 'semana') { const d = new Date(t); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [iso(d), today()]; }
    if (period === 'mes') return [today().slice(0, 8) + '01', today()];
    if (period === 'mespasado') { const a = new Date(t.getFullYear(), t.getMonth() - 1, 1, 12), b = new Date(t.getFullYear(), t.getMonth(), 0, 12); return [iso(a), iso(b)]; }
    if (period === 'anio') return [today().slice(0, 4) + '-01-01', today()];
    return [customFrom || today().slice(0, 8) + '01', customTo || today()];
  }
  PAGES.ganancias = async (main) => {
    const [from, to] = periodRange();
    const [s, expenses] = await Promise.all([api(`stats?from=${from}&to=${to}`), api('expenses')]);
    const exps = expenses.filter((e) => e.date >= from && e.date <= to);
    const series = chartMode === 'mensual' ? s.monthly : s.weekly;
    const max = Math.max(1, ...series.map((r) => Math.abs(r.profit)));
    const label = (r) => chartMode === 'mensual'
      ? new Date(r.k + '-15T12:00:00').toLocaleDateString('es-DO', { month: 'short' })
      : new Date(r.start + 'T12:00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
    main.innerHTML = `
      <div class="page-head"><div><h1>Ganancias</h1><div class="muted small">${dateFmt(from)} – ${dateFmt(to)}</div></div>
        <div class="actions"><button class="btn wa" data-share>${icon('wa')}Enviar resumen</button><button class="btn primary" data-new-exp>${icon('plus')}Registrar gasto</button></div></div>
      ${rangeBar(period, from, to)}
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Facturado (${s.invoices.count})</div><div class="value">${money(s.invoices.billed)}</div></div>
        <div class="card kpi"><div class="label">Cobrado</div><div class="value" style="color:var(--green)">${money(s.invoices.collected)}</div></div>
        <div class="card kpi"><div class="label">Por cobrar</div><div class="value">${money(s.invoices.pending)}</div></div>
        <div class="card kpi"><div class="label">Costos de trabajos</div><div class="value">${money(s.invoices.cost)}</div></div>
        <div class="card kpi"><div class="label">Gastos</div><div class="value">${money(s.expenses)}</div></div>
        <div class="card kpi"><div class="label">Ganancia neta</div><div class="value gold" style="${s.profit < 0 ? 'color:var(--red)' : ''}">${money(s.profit)}</div></div>
      </div>
      <p class="small muted" style="margin:-4px 0 14px">Ganancia neta = facturado sin ITBIS − costo de materiales y servicios − gastos. Las facturas anuladas no cuentan.</p>
      <div class="grid two">
        <div class="card"><div class="card-head"><h2>Ganancia ${chartMode === 'mensual' ? 'por mes' : 'por semana'}</h2>
          <div class="tabs"><button data-chart="semanal" class="${chartMode === 'semanal' ? 'active' : ''}">Semanas</button><button data-chart="mensual" class="${chartMode === 'mensual' ? 'active' : ''}">Meses</button></div></div>
          ${series.length ? `<div class="chart">${series.map((r) => `<div class="bar" title="${esc(label(r))}: ${money(r.profit)}"><small class="num">${moneyShort(r.profit)}</small><i class="${r.profit < 0 ? 'neg' : ''}" style="height:${Math.max(2, (Math.abs(r.profit) / max) * 130)}px"></i><small>${esc(label(r))}</small></div>`).join('')}</div>` : '<div class="empty">Todavía no hay facturas para graficar.</div>'}
        </div>
        <div class="card"><div class="card-head"><h2>Lo que más ganancia deja</h2></div>
          <div class="list">${s.topProfit.length ? s.topProfit.slice(0, 8).map((t) => `<div class="item" style="cursor:default"><div class="main"><div class="title">${esc(t.description)}</div>
            <div class="sub">${t.item_type === 'producto' ? 'Material' : t.item_type === 'servicio' ? 'Servicio' : 'Otro'} · vendido ${+t.qty} · ${money(t.income)}</div></div>
            <div class="end num"><b style="color:${t.profit >= 0 ? 'var(--green)' : 'var(--red)'}">${money(t.profit)}</b><span class="small muted">${t.income ? Math.round((t.profit / t.income) * 100) : 0}% margen</span></div></div>`).join('') : '<div class="empty">Sin ventas en este período.</div>'}</div></div>
      </div>
      <h3 style="margin:20px 0 8px;display:flex;justify-content:space-between;align-items:center">Gastos del período <a href="#/gastos" class="small" style="font-weight:500">Ver módulo de gastos</a></h3>
      <div class="card"><div class="list">${exps.length ? exps.map((e) => `
        <div class="item" data-exp="${e.id}"><div class="main"><div class="title">${esc(e.description)}</div><div class="sub">${esc(e.category || 'Sin categoría')} · ${dateFmt(e.date)}</div></div><div class="end num"><b>${money(e.amount)}</b></div></div>`).join('') : '<div class="empty">Sin gastos registrados en este período.</div>'}</div></div>`;
    bindRange(main, (k) => { period = k; refresh(); }, (a, b) => { period = 'rango'; customFrom = a; customTo = b; refresh(); });
    $$('[data-chart]', main).forEach((b) => (b.onclick = () => { chartMode = b.dataset.chart; refresh(); }));
    $('[data-share]', main).onclick = () => shareWhatsApp(
      `*${state.settings.company_name || 'SEGEMAT'} · Resumen de ganancias*\n${dateFmt(from)} al ${dateFmt(to)}\n\n` +
      `Facturado: ${money(s.invoices.billed)} (${s.invoices.count} facturas)\nCobrado: ${money(s.invoices.collected)}\nPor cobrar: ${money(s.invoices.pending)}\n` +
      `Costos de trabajos: ${money(s.invoices.cost)}\nGastos: ${money(s.expenses)}\n*Ganancia neta: ${money(s.profit)}*` +
      (s.topProfit.length ? `\n\nLo que más ganancia deja:\n${s.topProfit.slice(0, 5).map((t, i) => `${i + 1}. ${t.description}: ${money(t.profit)}`).join('\n')}` : ''));
    $('[data-new-exp]', main).onclick = () => expenseEditor({});
    $$('[data-exp]', main).forEach((el) => (el.onclick = () => expenseEditor(expenses.find((e) => e.id === +el.dataset.exp))));
  };

  function expenseEditor(e) {
    if (e.petty_id) { toast('Este gasto es de la caja chica: se cambia allá'); location.hash = '#/caja'; return; }
    const buttons = [];
    if (e.id && isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox('¿Eliminar este gasto?'))) return false;
      await api('expenses/' + e.id, { method: 'DELETE' }); toast('Eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Cancelar' }, {
      label: 'Guardar', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.description.trim() || !(+f.amount)) throw new Error('Escribe la descripción y el monto');
        if (e.id) await api('expenses/' + e.id, { method: 'PUT', body: f }); else await api('expenses', { method: 'POST', body: f });
        toast('Gasto guardado'); refresh();
      },
    });
    modal({
      title: e.id ? 'Editar gasto' : 'Registrar gasto',
      body: `<div class="form">
        ${field('Descripción', 'description', e.description, 'text', 'required placeholder="Ej.: Gasolina camioneta"')}
        <div class="row">${field('Monto (RD$)', 'amount', e.amount ?? '', 'number', 'min="0" step="0.01" inputmode="decimal" required')}${field('Fecha', 'date', e.date || today(), 'date')}</div>
        ${field('Categoría', 'category', e.category, 'text', 'list="exp-cats"')}${datalist('exp-cats', EXPENSE_CATEGORIES)}
      </div>`,
      buttons,
    });
  }

  // ================= ACTIVIDAD =================
  let actUser = '';
  PAGES.actividad = async (main) => {
    const [rows, users] = await Promise.all([api('activity?limit=300' + (actUser ? '&user=' + actUser : '')), isAdmin() ? api('users') : Promise.resolve([])]);
    main.innerHTML = `
      <div class="page-head"><div><h1>Actividad</h1><div class="muted small">Quién hizo qué y cuándo</div></div>
        ${users.length ? `<select data-user style="width:auto">${[['', 'Todos los usuarios'], ...users.map((u) => [u.id, u.name])].map(([v, t]) => `<option value="${v}" ${String(v) === String(actUser) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}</div>
      <div class="card"><div class="list activity">${activityRows(rows)}</div></div>`;
    const sel = $('[data-user]', main);
    if (sel) sel.onchange = () => { actUser = sel.value; refresh(); };
  };

  // ================= USUARIOS =================
  const roleBadge = (r) => `<span class="badge role-${r}">${ROLE_NAMES[r] || r}</span>`;
  const registerUrl = () => `${location.origin}/#/registro`;
  PAGES.usuarios = async (main) => {
    if (!isAdmin()) { main.innerHTML = '<div class="empty">Solo los administradores pueden ver esta sección.</div>'; return; }
    const users = await api('users');
    const waiting = users.filter((u) => u.role === 'pendiente' && u.active);
    const rest = users.filter((u) => !(u.role === 'pendiente' && u.active));
    const row = (u) => `
        <div class="item" data-id="${u.id}" style="${u.active ? '' : 'opacity:.55'}"><div class="avatar">${esc(initials(u.name))}</div>
          <div class="main"><div class="title">${esc(u.name)}</div><div class="sub">@${esc(u.username)}${u.phone ? ' · ' + esc(u.phone) : ''}${u.cedula ? ' · Céd. ' + esc(u.cedula) : ''}</div></div>
          <div class="end">${u.segment ? segBadge(u.segment) : ''}${roleBadge(u.role)}${u.active ? (u.has_password ? '' : '<span class="badge neutral">No ha entrado</span>') : '<span class="badge anulada">Desactivado</span>'}</div>
          ${u.active && u.role !== 'pendiente' ? `<button class="btn wa sm" data-access="${u.id}" title="Enviar acceso por WhatsApp">${icon('wa')}<span class="hide-mobile">Enviar acceso</span></button>` : ''}</div>`;
    main.innerHTML = `
      <div class="page-head"><div><h1>Usuarios</h1><div class="muted small">Cada persona entra con su usuario y queda registrado lo que hace</div></div>
        <div class="actions"><button class="btn wa" data-reg>${icon('wa')}Enviar enlace de registro</button><button class="btn primary" data-new>${icon('plus')}Nuevo usuario</button></div></div>
      ${waiting.length ? `<div class="card" style="margin-bottom:14px;border-color:var(--accent)"><div class="card-head"><h2>Solicitudes por aprobar (${waiting.length})</h2><span class="small muted">Toca una para ver sus datos y asignarle el rol</span></div>
        <div class="list">${waiting.map(row).join('')}</div></div>` : ''}
      <div class="card"><div class="list">${rest.map(row).join('')}</div></div>
      <div class="card pad small" style="margin-top:14px">
        <p style="margin-top:0"><b>Administrador:</b> ve y hace todo, incluso usuarios, roles, datos de la empresa y eliminar.</p>
        <p><b>Gerente:</b> ve todos los módulos (facturas, ganancias, gastos, inventario, trabajos…). No gestiona usuarios.</p>
        <p style="margin-bottom:0"><b>Técnico:</b> solo ve sus <b>trabajos asignados</b>. Desde ahí genera la factura, la envía y la marca cobrada. No ve ganancias, costos ni gastos.</p>
      </div>
      <p class="small muted">Para el personal de la empresa: crea la persona con <b>Nuevo usuario</b> y le llega por WhatsApp su enlace para entrar y crear su clave. Con el botón verde <b>Enviar acceso</b> de cada persona se lo vuelves a mandar cuando quieras (también sirve si olvidó la clave). Con <b>Enviar enlace de registro</b> la persona llena ella misma sus datos y te llega aquí la solicitud.</p>`;
    $('[data-new]', main).onclick = () => userEditor(null);
    $('[data-reg]', main).onclick = () => shareWhatsApp(fixDots(`Hola, para entrar a la app de ${state.settings.company_name || 'SEGEMAT'} llena tus datos en este enlace:\n${registerUrl()}\n\nCuando lo hagas, te asigno tu rol y ya puedes entrar.`));
    $$('.item[data-id]', main).forEach((el) => (el.onclick = (e) => { if (e.target.closest('[data-access]')) return; userEditor(users.find((u) => u.id === +el.dataset.id)); }));
    $$('[data-access]', main).forEach((b) => (b.onclick = guard(async () => {
      const u = users.find((x) => x.id === +b.dataset.access);
      const r = await api(`users/${u.id}/invite`, { method: 'POST' });
      sendInvite(u, r.invite_token);
    })));
  };

  const inviteUrl = (token) => `${location.origin}/#/bienvenida/${token}`;
  function inviteMessage(u, token) {
    return fixDots(`Hola ${u.name.split(" ")[0]}, este es tu acceso a la app de ${state.settings.company_name || 'SEGEMAT'}${u.role ? ` como ${ROLE_NAMES[u.role] || u.role}` : ''}.\n\n` +
      `Tu usuario es: *${u.username}*\n\nEntra a este enlace para ${u.has_password ? 'crear una clave nueva' : 'crear tu clave'} (vale por 7 días):\n${inviteUrl(token)}\n\n` +
      `Luego puedes instalar la app en tu celular desde el menú del navegador ("Instalar aplicación" o "Agregar a pantalla de inicio").`);
  }
  function sendInvite(u, token) {
    const msg = inviteMessage(u, token);
    modal({
      title: `Acceso para ${u.name}`,
      body: `<p class="small muted" style="margin-top:0">${u.phone ? `Se enviará a <b>${esc(u.phone)}</b>.` : 'Este usuario no tiene teléfono: al abrir WhatsApp elige el contacto.'}</p>
        <label class="field"><span>Mensaje</span><textarea name="msg" style="min-height:190px">${esc(msg)}</textarea></label>`,
      buttons: [
        { label: 'Copiar enlace', icon: 'link', keepOpen: true, onClick: async () => { try { await navigator.clipboard.writeText(inviteUrl(token)); toast('Enlace copiado'); } catch (e) { prompt('Copia este enlace:', inviteUrl(token)); } } },
        'spacer',
        { label: 'Enviar por WhatsApp', wa: true, icon: 'wa', onClick: (d) => {
          const text = $('[name=msg]', d).value;
          window.open(u.phone ? waLink(u.phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
          api('whatsapp-log', { method: 'POST', body: { entity: 'usuario', entity_id: u.id, detail: `Enlace de acceso a ${u.name}` } }).catch(() => {});
        } },
      ],
    });
  }

  function userEditor(u) {
    const buttons = [];
    if (u) buttons.push({ label: u.has_password ? 'Enviar enlace para nueva clave' : 'Reenviar invitación', icon: 'wa', onClick: async () => {
      const r = await api(`users/${u.id}/invite`, { method: 'POST' });
      setTimeout(() => sendInvite(u, r.invite_token), 50);
    } });
    buttons.push('spacer', { label: 'Cancelar' }, {
      label: u ? 'Guardar' : 'Crear y enviar acceso', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (u) {
          await api('users/' + u.id, { method: 'PUT', body: f }); toast('Usuario guardado'); refresh(); updateAlertBadge();
          if (u.role === 'pendiente' && f.role !== 'pendiente' && f.active) setTimeout(async () => {
            if (await confirmBox(`¿Avisarle a ${u.name} por WhatsApp que ya puede entrar?`, 'Avisar'))
              shareWhatsApp(fixDots(`Hola ${u.name.split(' ')[0]}, ya tienes acceso a la app de ${state.settings.company_name || 'SEGEMAT'} como ${ROLE_NAMES[f.role]}.\nEntra aquí con tu usuario *${u.username}*: ${location.origin}/`), u.phone);
          }, 300);
          return;
        }
        if (!f.phone.trim() && !(await confirmBox('No pusiste teléfono. ¿Crear el usuario de todos modos? Podrás elegir el contacto en WhatsApp.', 'Crear'))) return false;
        const r = await api('users', { method: 'POST', body: f });
        toast('Usuario creado'); refresh();
        setTimeout(() => sendInvite({ id: r.id, name: f.name, username: f.username.trim().toLowerCase(), phone: f.phone, role: f.role }, r.invite_token), 120);
      },
    });
    modal({
      title: u ? `Editar a ${u.name}` : 'Nuevo usuario',
      body: `<div class="form">
        ${field('Nombre completo', 'name', u?.name, 'text', 'required')}
        ${field('Usuario (para entrar, sin espacios)', 'username', u?.username || '', 'text', 'required autocapitalize="none" placeholder="ej.: juan"')}
        <div class="row">${field('Teléfono / WhatsApp', 'phone', u?.phone, 'tel', 'placeholder="809-000-0000"')}${field('Cédula', 'cedula', u?.cedula)}</div>
        <div class="row">${field('Correo', 'email', u?.email, 'email')}${field('Dirección', 'address', u?.address)}</div>
        ${select('Segmento / especialidad (para asignarle trabajos)', 'segment', [['', 'Todos los segmentos'], ...SEGMENTS.map((x) => [x, x])], u?.segment)}
        ${u?.role === 'pendiente' ? `<p class="small" style="margin:0;color:var(--accent)"><b>Esta persona pidió acceso${u.created_at ? ' el ' + dateTimeFmt(u.created_at) : ''}.</b> Revisa sus datos, elige el rol y toca Guardar.</p>` : ''}
        ${select('Rol', 'role', [['tecnico', 'Técnico (solo sus trabajos asignados)'], ['gerente', 'Gerente (todos los módulos)'], ['admin', 'Administrador (todo, incluso usuarios)'], ...(u?.role === 'pendiente' ? [['pendiente', 'Sin rol todavía (en espera)']] : [])], u?.role === 'pendiente' ? 'tecnico' : (u?.role || 'tecnico'))}
        ${u ? field('Nueva clave (déjala vacía para no cambiarla)', 'password', '', 'password', 'autocomplete="new-password"')
          : '<p class="small muted" style="margin:0">No hace falta poner clave: al crearlo le envías un enlace por WhatsApp y la persona crea su propia clave.</p>'}
        ${u ? `<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Activo (puede entrar)</label>` : ''}
      </div>`,
      buttons,
    });
  }

  // Pantalla del enlace de invitación: la persona crea su clave
  async function renderInvite(token) {
    document.body.style.background = '#0b0b0c';
    let info = null, error = '';
    try { info = await api('invite/' + token, { noAuthRedirect: true }); } catch (e) { error = e.message; }
    $('#root').innerHTML = `
      <div class="auth"><form class="box form">
        <img src="/icons/logo-600.jpg" alt="SEGEMAT S.R.L.">
        ${info ? `
          <h2 style="text-align:center">Bienvenido, ${esc(info.name.split(' ')[0])}</h2>
          <p class="small" style="color:#9b988f;text-align:center;margin:0">Tu usuario es <b style="color:#f0c24b">${esc(info.username)}</b>. Crea tu clave para entrar.</p>
          <input type="text" name="username" value="${esc(info.username)}" autocomplete="username" hidden>
          <p class="small" style="color:#9b988f;margin:0">Revisa y completa tus datos:</p>
          ${field('Nombre completo', 'name', info.name, 'text', 'required')}
          <div class="row">${field('Cédula', 'cedula', info.cedula, 'text', 'required')}${field('Teléfono', 'phone', info.phone, 'tel', 'required')}</div>
          ${field('Correo (opcional)', 'email', info.email, 'email')}
          ${field('Dirección (opcional)', 'address', info.address)}
          ${field('Tu clave nueva (mínimo 6 caracteres)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"')}
          ${field('Repite la clave', 'password2', '', 'password', 'required minlength="6" autocomplete="new-password"')}
          <button class="btn primary block">Crear clave y entrar</button>` : `
          <h2 style="text-align:center">Enlace no válido</h2>
          <p class="small" style="color:#9b988f;text-align:center">${esc(error)}</p>
          <a class="btn primary block" href="/">Ir a iniciar sesión</a>`}
      </form></div>`;
    if (!info) return;
    $('.auth form').onsubmit = guard(async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      if (f.password !== f.password2) throw new Error('Las dos claves no son iguales');
      await api('invite/' + token, { method: 'POST', body: f, noAuthRedirect: true });
      history.replaceState(null, '', '/#/inicio');
      boot();
    });
  }

  // ================= GASTOS =================
  let expPeriod = 'mes', expCat = '', expFrom = '', expTo = '';
  function expRange() {
    const t = new Date(today() + 'T12:00:00');
    if (expPeriod === 'semana') { const d = new Date(t); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [iso(d), today()]; }
    if (expPeriod === 'mes') return [today().slice(0, 8) + '01', today()];
    if (expPeriod === 'mespasado') { const a = new Date(t.getFullYear(), t.getMonth() - 1, 1, 12), b = new Date(t.getFullYear(), t.getMonth(), 0, 12); return [iso(a), iso(b)]; }
    if (expPeriod === 'anio') return [today().slice(0, 4) + '-01-01', today()];
    if (expPeriod === 'todo') return ['0000-01-01', '9999-12-31'];
    return [expFrom || today().slice(0, 8) + '01', expTo || today()];
  }
  PAGES.gastos = async (main) => {
    const [from, to] = expRange();
    const [all, s] = await Promise.all([api('expenses'), api(`stats?from=${expPeriod === 'todo' ? '2000-01-01' : from}&to=${expPeriod === 'todo' ? today() : to}`)]);
    const inPeriod = all.filter((e) => e.date >= from && e.date <= to);
    const list = inPeriod.filter((e) => !expCat || (e.category || 'Sin categoría') === expCat);
    const total = inPeriod.reduce((t, e) => t + e.amount, 0);
    const byCat = {};
    inPeriod.forEach((e) => { const c = e.category || 'Sin categoría'; byCat[c] = (byCat[c] || 0) + e.amount; });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const maxCat = Math.max(1, ...cats.map((c) => c[1]));
    const gross = s.invoices.net - s.invoices.cost;
    main.innerHTML = `
      <div class="page-head"><div><h1>Gastos</h1><div class="muted small">${expPeriod === 'todo' ? 'Todos los gastos' : `${dateFmt(from)} – ${dateFmt(to)}`}</div></div>
        <div class="actions"><button class="btn wa" data-share>${icon('wa')}Enviar resumen</button><button class="btn primary" data-new>${icon('plus')}Registrar gasto</button></div></div>
      ${rangeBar(expPeriod, expPeriod === 'todo' ? '' : from, expPeriod === 'todo' ? '' : to, ['semana', 'mes', 'mespasado', 'anio', 'todo'])}
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Ganancia de los trabajos</div><div class="value">${money(gross)}</div></div>
        <div class="card kpi"><div class="label">Gastos (${inPeriod.length})</div><div class="value" style="color:var(--red)">− ${money(total)}</div></div>
        <div class="card kpi"><div class="label">Ganancia real</div><div class="value gold" style="${gross - total < 0 ? 'color:var(--red)' : ''}">${money(gross - total)}</div></div>
      </div>
      <p class="small muted" style="margin:-4px 0 14px">Ganancia de los trabajos = facturado sin ITBIS − costo de materiales y servicios. Ganancia real = eso menos todos los gastos.</p>
      <div class="grid two">
        <div class="card"><div class="card-head"><h2>Por categoría</h2>${expCat ? '<button class="btn sm ghost" data-allcats>Ver todas</button>' : ''}</div>
          <div class="list">${cats.length ? cats.map(([c, v]) => `
            <div class="item" data-cat="${esc(c)}" style="${expCat && expCat !== c ? 'opacity:.45' : ''}"><div class="main"><div class="title">${esc(c)}</div>
              <div style="height:6px;border-radius:4px;background:var(--surface-2);margin-top:6px"><div style="height:6px;border-radius:4px;width:${(v / maxCat) * 100}%;background:linear-gradient(90deg,var(--gold-2),var(--gold))"></div></div></div>
              <div class="end num"><b>${money(v)}</b><span class="small muted">${Math.round((v / (total || 1)) * 100)}%</span></div></div>`).join('') : '<div class="empty">Sin gastos en este período.</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>${expCat ? esc(expCat) : 'Lista de gastos'}</h2></div>
          <div class="list">${list.length ? list.map((e) => `
            <div class="item" data-exp="${e.id}"><div class="main"><div class="title">${esc(e.description)}</div><div class="sub">${e.petty_id ? '<span class="badge neutral">Caja chica</span> ' : ''}${esc(e.category || 'Sin categoría')} · ${dateFmt(e.date)}</div></div><div class="end num"><b>${money(e.amount)}</b></div></div>`).join('') : '<div class="empty">No hay gastos registrados. Toca "Registrar gasto" para agregar el primero.</div>'}</div></div>
      </div>`;
    bindRange(main, (k) => { expPeriod = k; refresh(); }, (a, b) => { expPeriod = 'rango'; expFrom = a; expTo = b; refresh(); });
    $('[data-share]', main).onclick = () => shareWhatsApp(
      `*${state.settings.company_name || 'SEGEMAT'} · Gastos*\n${expPeriod === 'todo' ? 'Todos los gastos' : dateFmt(from) + ' al ' + dateFmt(to)}\n\n` +
      cats.map(([c, v]) => `• ${c}: ${money(v)}`).join('\n') +
      `\n\n*Total gastos: ${money(total)}*\nGanancia de los trabajos: ${money(gross)}\n*Ganancia real: ${money(gross - total)}*`);
    $('[data-new]', main).onclick = () => expenseEditor({});
    $$('[data-cat]', main).forEach((el) => (el.onclick = () => { expCat = expCat === el.dataset.cat ? '' : el.dataset.cat; refresh(); }));
    const all2 = $('[data-allcats]', main); if (all2) all2.onclick = () => { expCat = ''; refresh(); };
    $$('[data-exp]', main).forEach((el) => (el.onclick = () => expenseEditor(all.find((e) => e.id === +el.dataset.exp))));
  };

  // ================= TRABAJOS ASIGNADOS =================
  const JOB_ST = { pendiente: 'Pendiente', en_atencion: 'En atención', resuelto: 'Resuelto' };
  const SEGMENTS = ['Sheetrock (paneles de yeso)', 'Aire acondicionado', 'Plomería', 'Construcción', 'Electricidad', 'Pintura', 'Impermeabilización', 'Otros'];
  const segShort = (s) => String(s || '').replace(' (paneles de yeso)', '');
  const segColor = (s) => (s && s !== 'Otros' ? catColor(s) : OTHER_COLOR);
  const segBadge = (s) => `<span class="badge seg"><span class="dot" style="--c:${segColor(s)}"></span>${esc(segShort(s))}</span>`;
  const guessSegment = (text) => { const c = catOf(text); return c === 'Albañilería' ? 'Construcción' : SEGMENTS.includes(c) ? c : ''; };
  const utc = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  function ago(s, to) {
    if (!s) return '';
    const mins = Math.max(0, Math.round(((to ? utc(to) : new Date()) - utc(s)) / 60000));
    if (mins < 60) return `${mins} min`;
    const h = Math.round(mins / 60);
    if (h < 24) return `${h} h`;
    const d = Math.floor(mins / 1440);
    return `${d} día${d === 1 ? '' : 's'}`;
  }
  // Color según la antigüedad de un trabajo abierto: verde < 1 día, amarillo < 3 días, rojo más
  const ageClass = (j) => {
    if (j.status === 'resuelto') return 'ok';
    const days = (new Date() - utc(j.created_at)) / 86400000;
    return days >= 3 ? 'vencido' : days >= 1 ? 'pendiente' : 'ok';
  };
  const jobBadge = (s) => `<span class="badge job-${s}">${JOB_ST[s] || s}</span>`;

  let jobTab = 'abiertos', jobTech = '', jobSearch = '', jobSeg = '';
  PAGES.trabajos = async (main) => {
    const staff = isStaff();
    const [rows, techs] = await Promise.all([api('jobs'), staff ? api('technicians') : Promise.resolve([])]);
    const segOk = (j) => !jobSeg || (j.segment || 'Otros') === jobSeg;
    const count = (s) => rows.filter((j) => segOk(j) && (!jobTech || j.assigned_to == jobTech) && (s === 'abiertos' ? j.status !== 'resuelto' : s === 'todos' || j.status === s)).length;
    const tabs = [['abiertos', 'Abiertos'], ['pendiente', 'Pendientes'], ['en_atencion', 'En atención'], ['resuelto', 'Resueltos'], ['todos', 'Todos']];
    main.innerHTML = `
      <div class="page-head"><div><h1>${staff ? 'Trabajos asignados' : 'Mis trabajos'}</h1><div class="muted small">${staff ? 'Crea un trabajo, asígnalo a un técnico y sigue su estado' : 'Los trabajos que te asignaron. Cambia el estado a medida que avanzas.'}</div></div>
        ${staff ? `<div class="actions"><button class="btn primary" data-new>${icon('plus')}Nuevo trabajo</button></div>` : ''}</div>
      ${staff ? '' : pushNudge()}
      <div class="toolbar">
        <div class="tabs">${tabs.map(([k, t]) => `<button data-jt="${k}" class="${jobTab === k ? 'active' : ''}">${t} (${count(k)})</button>`).join('')}</div>
        ${staff ? `<select data-tech style="max-width:220px"><option value="">Todos los técnicos</option>${techs.map((t) => `<option value="${t.id}" ${jobTech == t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>` : ''}
        <input class="search" type="search" placeholder="Buscar trabajo o cliente" value="${esc(jobSearch)}">
      </div>
      <div class="toolbar map-filters">
        <button class="chip ${!jobSeg ? 'active' : ''}" data-seg="">Todos los segmentos</button>
        ${SEGMENTS.map((sg) => { const n = rows.filter((j) => (j.segment || 'Otros') === sg && j.status !== 'resuelto').length; return `<button class="chip ${jobSeg === sg ? 'active' : ''}" data-seg="${esc(sg)}"><span class="dot" style="--c:${segColor(sg)}"></span>${esc(segShort(sg))}${n ? ` (${n})` : ''}</button>`; }).join('')}
      </div>
      <div class="card"><div class="list" id="job-list"></div></div>
      <p class="small muted">La <b>antigüedad</b> cuenta desde que se creó el trabajo: <span class="badge ok">menos de 1 día</span> <span class="badge pendiente">1 a 3 días</span> <span class="badge vencido">más de 3 días</span></p>`;
    const draw = () => {
      const q = jobSearch.toLowerCase();
      const list = rows.filter((j) => segOk(j) && (!jobTech || j.assigned_to == jobTech)
        && (jobTab === 'abiertos' ? j.status !== 'resuelto' : jobTab === 'todos' || j.status === jobTab)
        && (!q || `${j.title} ${j.client_name || ''} ${j.assigned_name || ''}`.toLowerCase().includes(q)));
      $('#job-list').innerHTML = list.length ? list.map((j) => `
        <div class="item" data-id="${j.id}"><div class="main">
            <div class="title">${j.priority === 'urgente' ? '<span class="badge vencido">Urgente</span> ' : ''}${esc(j.title)}</div>
            <div style="margin:3px 0">${segBadge(j.segment || 'Otros')}</div>
            <div class="sub">${esc(j.client_name || 'Sin cliente')}${staff ? ' · ' + esc(j.assigned_name || 'Sin asignar') : ''} · creado ${dateTimeFmt(j.created_at)}</div></div>
          <div class="end">${jobBadge(j.status)}<span class="badge ${ageClass(j)}" title="Antigüedad">${j.status === 'resuelto' ? 'en ' + ago(j.created_at, j.resolved_at) : ago(j.created_at)}</span>
            ${j.invoice_number ? `<span class="badge ${j.invoice_status}">${esc(j.invoice_number)}</span>` : ''}</div></div>`).join('')
        : `<div class="empty">${rows.length ? 'No hay trabajos en esta lista.' : staff ? 'Aún no hay trabajos. Crea el primero con "Nuevo trabajo".' : 'No tienes trabajos asignados por ahora.'}</div>`;
      $$('#job-list .item').forEach((el) => (el.onclick = () => jobView(+el.dataset.id)));
    };
    draw();
    $$('[data-jt]', main).forEach((b) => (b.onclick = () => { jobTab = b.dataset.jt; refresh(); }));
    $$('[data-seg]', main).forEach((b) => (b.onclick = () => { jobSeg = b.dataset.seg; refresh(); }));
    const ts = $('[data-tech]', main); if (ts) ts.onchange = () => { jobTech = ts.value; refresh(); };
    $('.search', main).oninput = debounce((e) => { jobSearch = e.target.value; draw(); }, 120);
    const nb = $('[data-new]', main); if (nb) nb.onclick = () => jobEditor(null, jobSeg ? { segment: jobSeg } : {});
  };

  async function jobEditor(j, preset = {}) {
    const [clients, techs] = await Promise.all([load('clients'), api('technicians')]);
    j = j || { priority: 'normal', ...preset };
    modal({
      title: j.id ? 'Editar trabajo' : 'Nuevo trabajo',
      body: `<div class="form">
        ${field('¿Qué hay que hacer?', 'title', j.title, 'text', 'required placeholder="ej.: Mantenimiento de aire 12,000 BTU"')}
        ${select('Segmento', 'segment', [['', 'Elige el segmento…'], ...SEGMENTS.map((x) => [x, x])], j.segment)}
        <label class="field"><span>Cliente</span><div style="display:flex;gap:6px"><select name="client_id" style="flex:1"><option value="">Sin cliente</option>${clients.map((c) => `<option value="${c.id}" ${c.id == j.client_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          <button type="button" class="btn" data-new-client>${icon('plus')}Nuevo cliente</button></div></label>
        <div class="row">
          <label class="field"><span>Asignar a</span><select name="assigned_to"></select></label>
          ${select('Prioridad', 'priority', [['normal', 'Normal'], ['urgente', 'Urgente']], j.priority)}
          ${field('Fecha programada (opcional)', 'scheduled_date', j.scheduled_date, 'date')}
        </div>
        ${field('Dirección del trabajo (opcional, si no es la del cliente)', 'address', j.address)}
        ${area('Detalles para el técnico (opcional)', 'description', j.description)}
      </div>`,
      buttons: [{ label: 'Cancelar' }, { label: j.id ? 'Guardar' : 'Crear trabajo', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.segment) throw new Error('Elige el segmento del trabajo');
        if (j.id) await api('jobs/' + j.id, { method: 'PUT', body: f });
        else j.id = (await api('jobs', { method: 'POST', body: f })).id;
        toast('Trabajo guardado');
        const tech = techs.find((t) => t.id == f.assigned_to);
        if (location.hash.startsWith('#/trabajos')) refresh();
        setTimeout(() => jobView(j.id, tech && !j._editing ? tech : null), 300);
      } }],
      onOpen: (d) => {
        // Técnicos del segmento primero; los demás aparecen aparte
        const drawTechs = () => {
          const seg = $('[name=segment]', d).value, cur = $('[name=assigned_to]', d).value || j.assigned_to || '';
          const opt = (t) => `<option value="${t.id}" ${t.id == cur ? 'selected' : ''}>${esc(t.name)} (${ROLE_NAMES[t.role]}${t.segment ? ' · ' + esc(segShort(t.segment)) : ''})</option>`;
          const match = techs.filter((t) => !seg || !t.segment || t.segment === seg), other = techs.filter((t) => !match.includes(t));
          $('[name=assigned_to]', d).innerHTML = '<option value="">Sin asignar</option>' +
            (seg ? `<optgroup label="${esc(segShort(seg))}">${match.map(opt).join('')}</optgroup>${other.length ? `<optgroup label="Otros segmentos">${other.map(opt).join('')}</optgroup>` : ''}` : techs.map(opt).join(''));
        };
        drawTechs();
        $('[name=segment]', d).onchange = drawTechs;
        $('[name=title]', d).addEventListener('change', (e) => { const sg = $('[name=segment]', d); if (!sg.value) { sg.value = guessSegment(e.target.value); drawTechs(); } });
        $('[data-new-client]', d).onclick = () => clientEditor(null, async (id) => {
          const list = await load('clients', true);
          $('[name=client_id]', d).innerHTML = '<option value="">Sin cliente</option>' + list.map((c) => `<option value="${c.id}" ${c.id == id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
        });
      },
    });
  }

  function jobMessage(j) {
    return fixDots(`Hola ${String(j.assigned_name || '').split(' ')[0]}, tienes un trabajo asignado en ${state.settings.company_name || 'SEGEMAT'}:\n\n` +
      `*${j.title}*${j.priority === 'urgente' ? ' (URGENTE)' : ''}\n` + (j.segment ? `Segmento: ${j.segment}\n` : '') +
      (j.client_name ? `Cliente: ${j.client_name}${j.client_phone ? ' · ' + j.client_phone : ''}\n` : '') +
      ((j.address || j.client_address) ? `Dirección: ${j.address || j.client_address}\n` : '') +
      (j.scheduled_date ? `Fecha: ${dateFmt(j.scheduled_date)}\n` : '') +
      (j.description ? `\n${j.description}\n` : '') +
      `\nVer en la app: ${location.origin}/#/trabajos`);
  }

  async function jobView(id, notifyTech) {
    const j = await api('jobs/' + id);
    const staff = isStaff();
    const place = { lat: j.client_lat, lng: j.client_lng, address: j.address || j.client_address, name: j.client_name || j.title };
    const buttons = [];
    if (isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox(`¿Eliminar el trabajo "${j.title}"?`))) return false;
      await api('jobs/' + id, { method: 'DELETE' }); toast('Trabajo eliminado'); refresh(); updateAlertBadge();
    } });
    buttons.push('spacer');
    if (staff) {
      buttons.push({ label: 'Editar', icon: 'edit', onClick: () => jobEditor({ ...j, _editing: true }) });
      if (j.assigned_to) buttons.push({ label: 'Avisar al técnico', wa: true, icon: 'wa', keepOpen: true, onClick: async () => {
        const techs = await api('technicians'); const t = techs.find((x) => x.id === j.assigned_to);
        shareWhatsApp(jobMessage(j), t?.phone);
        api('whatsapp-log', { method: 'POST', body: { entity: 'trabajo', entity_id: j.id, detail: `Aviso a ${j.assigned_name}` } }).catch(() => {});
      } });
    }
    if (j.invoice_id) buttons.push({ label: `Ver factura ${j.invoice_number}`, icon: 'invoice', onClick: () => setTimeout(() => invoiceView(j.invoice_id), 50) });
    else buttons.push({ label: 'Generar factura', primary: true, icon: 'invoice', onClick: () => setTimeout(() => invoiceEditor({ kind: 'factura', job: j }), 50) });
    modal({
      title: j.title,
      wide: true,
      body: `
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">${segBadge(j.segment || 'Otros')}${jobBadge(j.status)}
          ${j.priority === 'urgente' ? '<span class="badge vencido">Urgente</span>' : ''}
          <span class="badge ${ageClass(j)}">Antigüedad: ${j.status === 'resuelto' ? 'se resolvió en ' + ago(j.created_at, j.resolved_at) : ago(j.created_at)}</span></div>
        <div class="toolbar"><span class="small muted">Cambiar estado:</span><div class="tabs">${Object.keys(JOB_ST).map((s) => `<button data-js="${s}" class="${j.status === s ? 'active' : ''}">${JOB_ST[s]}</button>`).join('')}</div></div>
        <div class="grid two" style="gap:12px">
          <div class="card pad"><div class="muted small">Cliente</div><div style="font-weight:650">${esc(j.client_name || 'Sin cliente')}</div>
            <div class="small muted">${esc([j.client_phone, j.address || j.client_address].filter(Boolean).join(' · '))}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
              ${j.client_phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${waLink(j.client_phone, `Hola ${String(j.client_name || '').split(' ')[0]}, le saluda ${state.settings.company_name || 'SEGEMAT'}.`)}">${icon('wa')}WhatsApp</a>
                <a class="btn sm" href="tel:${esc(j.client_phone)}">${icon('phone')}Llamar</a>` : ''}
              ${place.lat != null || place.address ? `<a class="btn sm" target="_blank" rel="noopener" href="${wazeLink(place)}">${icon('nav')}Waze</a>` : ''}
            </div></div>
          <div class="card pad small">
            <div><span class="muted">Asignado a:</span> <b>${esc(j.assigned_name || 'Sin asignar')}</b></div>
            <div><span class="muted">Creado:</span> ${dateTimeFmt(j.created_at)}${j.created_by_name ? ' por ' + esc(j.created_by_name) : ''}</div>
            ${j.scheduled_date ? `<div><span class="muted">Programado para:</span> ${dateFmt(j.scheduled_date)}</div>` : ''}
            ${j.started_at ? `<div><span class="muted">En atención desde:</span> ${dateTimeFmt(j.started_at)}</div>` : ''}
            ${j.resolved_at ? `<div><span class="muted">Resuelto:</span> ${dateTimeFmt(j.resolved_at)}</div>` : ''}
            ${j.invoice_number ? `<div><span class="muted">Factura:</span> ${esc(j.invoice_number)} · ${money(j.invoice_total)} · <span class="badge ${j.invoice_status}">${statusName(j.invoice_status)}</span></div>` : ''}
          </div>
        </div>
        ${j.description ? `<p style="white-space:pre-wrap"><b>Detalles:</b> ${esc(j.description)}</p>` : ''}
        <label class="field" style="margin-top:12px"><span>Notas del técnico (qué se hizo, materiales, pendientes)</span><textarea data-notes>${esc(j.tech_notes || '')}</textarea></label>
        <div style="margin-top:6px"><button class="btn sm" data-save-notes>${icon('check')}Guardar notas</button></div>`,
      buttons,
      onOpen: (d, close) => {
        $$('[data-js]', d).forEach((b) => (b.onclick = guard(async () => {
          if (b.dataset.js === j.status) return;
          await api('jobs/' + id, { method: 'PUT', body: { status: b.dataset.js, tech_notes: $('[data-notes]', d).value } });
          toast('Estado: ' + JOB_ST[b.dataset.js]); close(); refresh(); updateAlertBadge();
          setTimeout(() => jobView(id), 300);
        })));
        $('[data-save-notes]', d).onclick = guard(async () => { await api('jobs/' + id, { method: 'PUT', body: { tech_notes: $('[data-notes]', d).value } }); toast('Notas guardadas'); });
        if (notifyTech) setTimeout(async () => {
          if (await confirmBox(`¿Avisarle a ${notifyTech.name} por WhatsApp que tiene este trabajo?`, 'Avisar')) {
            shareWhatsApp(jobMessage(j), notifyTech.phone);
            api('whatsapp-log', { method: 'POST', body: { entity: 'trabajo', entity_id: j.id, detail: `Aviso a ${j.assigned_name}` } }).catch(() => {});
          }
        }, 200);
      },
    });
  }

  // ================= INSTRUCTIVO =================
  const GUIDE = [
    { id: 'inicio', ic: 'rocket', c: '#0ca678', sub: 'Entrar, instalar la app y moverte por el menú', t: 'Primeros pasos', roles: 'all', b: `
      <p>Entra con tu <b>usuario</b>, tu <b>correo</b> o tu <b>celular</b>, y tu <b>clave</b>. La app funciona en el celular, la tableta y la computadora.</p>
      <ul><li><b>Instalar la app:</b> toca <b>Instalar la app</b> en la pantalla de entrada, en el menú, en el ícono de descarga de arriba (en el celular) o en Ajustes. Funciona en Android, iPhone y computadora. Si el equipo no la instala directo, te salen los pasos.</li>
      <li><b>Instalar en el celular a mano:</b> abre la app en Chrome (Android) o Safari (iPhone), toca el menú y elige "Instalar aplicación" o "Agregar a pantalla de inicio". También está en <b>Ajustes → Instalar la app</b>.</li>
      <li><b>Modo claro u oscuro:</b> en Ajustes o con el botón de la luna/sol arriba.</li>
      <li><b>Menú:</b> en la computadora está a la izquierda; en el celular, abajo (toca <b>Más</b> para ver todo).</li>
      <li><b>Cambiar tu clave:</b> Ajustes → Cambiar mi clave (pones la actual y dos veces la nueva). En <b>Ajustes → Mis datos</b> cambias tu nombre, celular, correo y dirección.</li>
      <li><b>Administrador:</b> en <b>Usuarios</b> toca cualquier persona para cambiar su nombre, usuario, celular, cédula, correo, dirección, segmento, rol, ponerle una clave nueva o desactivarla.</li>
      <li><b>Seguridad:</b> si alguien pone mal la clave 8 veces seguidas, ese usuario queda bloqueado 15 minutos. Si olvidaste la clave, pide al administrador que te mande <b>Enviar acceso</b>.</li></ul>` },
    { id: 'roles', ic: 'shield', c: '#7048e8', sub: 'Quién ve qué: administrador, gerente y técnico', t: 'Usuarios y roles', roles: 'all', b: `
      <ul><li><b>Administrador:</b> ve y hace todo: usuarios, roles, datos de la empresa y eliminar.</li>
      <li><b>Gerente:</b> ve todos los módulos (facturas, ganancias, gastos, inventario, trabajos…). No gestiona usuarios ni cambia los datos de la empresa.</li>
      <li><b>Técnico:</b> solo ve <b>sus trabajos asignados</b>. Desde cada trabajo puede generar la factura, enviarla por WhatsApp y marcarla cobrada. No ve ganancias, costos ni gastos.</li></ul>
      <p><b>Nuevo usuario:</b> la persona abre el enlace de registro, llena sus datos (nombre, cédula, teléfono, correo, dirección), crea su usuario y clave, y toca <b>Enviar solicitud</b>. Al administrador le aparece en <b>Usuarios → Solicitudes por aprobar</b> (y un aviso en Inicio). Ahí toca la solicitud, elige el rol y guarda.</p>
      <p><b>Personal de la empresa:</b> en <b>Usuarios → Nuevo usuario</b> escribe sus datos, su rol y su segmento, y toca <b>Crear y enviar acceso</b>: le llega por WhatsApp el enlace para entrar y crear su clave. En la lista, el botón verde <b>Enviar acceso</b> se lo vuelve a mandar cuando haga falta (también si olvidó la clave).</p>
      <p>También puedes compartir <b>Usuarios → Enviar enlace de registro</b> para que la persona llene sus datos ella misma.</p>` },
    { id: 'pantalla-inicio', ic: 'chart', c: '#f59f00', sub: 'Los seis cuadros del mes y los trabajos realizados', t: 'Pantalla de Inicio', roles: 'staff', b: `
      <p>Arriba salen <b>seis cuadros</b> con los números del mes en curso:</p>
      <ul><li><b>Facturado del mes:</b> el total de las facturas del mes (con ITBIS), sin contar las anuladas.</li>
      <li><b>Gastos del mes:</b> los gastos registrados (incluye caja chica) más el costo de los materiales usados en las facturas.</li>
      <li><b>Ganancia del mes:</b> lo facturado sin ITBIS, menos materiales y gastos.</li>
      <li><b>Meta operativa:</b> cuánto se quiere facturar cada mes. El administrador la pone tocando el cuadro o en Ajustes. La barrita muestra cuánto se lleva.</li>
      <li><b>Punto de equilibrio:</b> qué parte de los gastos del mes ya cubre lo que dejan los trabajos. <b>100%</b> quiere decir que ni se gana ni se pierde; más de 100% (verde) ya hay ganancia; menos (rojo) dice cuánto falta vender.</li>
      <li><b>Desvío operativo:</b> la diferencia entre lo facturado y la meta. Verde con + si se pasó; rojo con − lo que falta.</li></ul>
      <p>Debajo están los <b>trabajos realizados este mes</b> (los trabajos asignados que se marcaron resueltos). Toca uno para abrirlo.</p>` },
    { id: 'trabajos', ic: 'briefcase', c: '#1c7ed6', sub: 'Asignar trabajos y cambiarlos de estado', t: 'Trabajos asignados', roles: 'all', b: `
      <p>Cada trabajo tiene <b>fecha y hora de creación</b>, su <b>antigüedad</b> (cuánto tiempo lleva abierto) y un estado:</p>
      <ul><li><span class="badge job-pendiente">Pendiente</span>: todavía no se ha empezado.</li>
      <li><span class="badge job-en_atencion">En atención</span>: el técnico lo está trabajando.</li>
      <li><span class="badge job-resuelto">Resuelto</span>: terminado. Se guarda cuánto tardó.</li></ul>
      <p>La antigüedad cambia de color: <span class="badge ok">menos de 1 día</span> <span class="badge pendiente">1 a 3 días</span> <span class="badge vencido">más de 3 días</span>.</p>
      <p>Cada trabajo pertenece a un <b>segmento</b>: Sheetrock (paneles de yeso), Aire acondicionado, Plomería, Construcción, Electricidad, Pintura, Impermeabilización u Otros. Arriba de la lista hay botones para ver solo un segmento.</p>
      <p><b>Administrador o gerente:</b> toca <b>Nuevo trabajo</b>, escribe qué hay que hacer, elige el segmento (al elegirlo salen primero los técnicos de ese segmento), elige el cliente (o crea uno nuevo ahí mismo), elige el técnico y guarda. La app te ofrece avisarle al técnico por WhatsApp. Puedes filtrar por técnico y por estado.</p>
      <p><b>Técnico:</b> abre el trabajo y toca <b>En atención</b> cuando llegues y <b>Resuelto</b> al terminar. Escribe en las <b>Notas del técnico</b> lo que hiciste. Tienes botones para llamar o escribir al cliente y para abrir <b>Waze</b>.</p>
      <p><b>Facturar el trabajo:</b> dentro del trabajo toca <b>Generar factura</b>, agrega los servicios y materiales y crea la factura. Luego puedes enviarla por WhatsApp y marcarla <b>Cobrada</b> cuando te paguen.</p>` },
    { id: 'facturas', ic: 'invoice', c: '#e8590c', sub: 'Crear, cobrar y convertir cotizaciones', t: 'Facturas y cotizaciones', roles: 'staff', b: `
      <ul><li><b>Nueva factura:</b> desde Inicio o Facturas. Elige el cliente (o toca <b>Nuevo cliente</b>), agrega servicios, materiales o una línea libre, descuento e ITBIS si aplica.</li>
      <li><b>Estados:</b> Pendiente, Cobrada o Anulada. Al anular, los materiales vuelven al inventario.</li>
      <li><b>Materiales que se gastan:</b> en la parte de abajo de la factura o cotización agrega los tornillos, cables y demás que vas a usar. <b>El cliente no los ve</b>: salen del inventario y cuentan como costo. Con <b>Sumar a la mano de obra</b> su costo se agrega al precio de la mano de obra, y abajo ves el <b>costo total</b> y la <b>ganancia estimada</b> del trabajo.</li>
      <li><b>Cotización (presupuesto):</b> igual que la factura. Con <b>Convertir en factura</b> se pasa a factura sin volver a escribir.</li>
      <li><b>PDF:</b> botón PDF para descargarla con el logo de la empresa.</li></ul>` },
    { id: 'imprimir', ic: 'printer', c: '#343a40', sub: 'Desde la computadora o el celular, en hoja o en ticket', t: 'Imprimir facturas', roles: 'all', b: `
      <p>Abre la factura o cotización y toca <b>Imprimir</b> o <b>Ticket 58 mm</b> (para la impresora portátil). Tienes dos formas:</p>
      <ul><li><b>Hoja normal (carta):</b> sale el diálogo de impresión. En la <b>computadora</b> elige tu impresora y toca Imprimir. En el <b>celular Android</b> elige una impresora WiFi o Bluetooth que tengas agregada; en <b>iPhone</b>, una impresora AirPrint.</li>
      <li><b>RNC:</b> al crear o editar la factura, marca o desmarca <b>Mostrar RNC en la factura</b>. Si lo desmarcas, no sale ni el RNC de la empresa ni el del cliente.</li>
      <li><b>Ticket (impresora térmica):</b> para impresoras pequeñas de recibos de <b>58 mm</b> u <b>80 mm</b>. Elige el tamaño del papel una vez y se recuerda.</li></ul>
      <p><b>Impresora térmica Bluetooth con Android (la forma más fácil):</b></p>
      <ol><li>Enciende la impresora y emparéjala en <b>Ajustes del celular → Bluetooth</b> (la clave suele ser 0000 o 1234).</li>
      <li>Instala desde Play Store la app <b>RawBT</b> (o la app que trae tu impresora) y elige ahí tu impresora una sola vez.</li>
      <li>En la factura toca <b>Imprimir</b> → <b>Enviar el ticket a la app de la impresora</b> y elige <b>RawBT</b>. Sale impreso.</li></ol>
      <p>La garantía de SEGEMAT sale sola al final de cada factura, cotización y ticket.</p>` },
    { id: 'whatsapp', ic: 'wa', c: '#25a244', sub: 'Mandar la factura como imagen, PDF o texto', t: 'Enviar facturas por WhatsApp', roles: 'all', b: `
      <p>En cualquier factura o cotización toca <b>WhatsApp</b> y elige cómo enviarla:</p>
      <ul><li><b>Imagen y PDF:</b> el cliente ve la factura directo en el chat y además le llega el PDF adjunto. (Recomendado)</li>
      <li><b>Solo imagen:</b> una foto de la factura que se ve en el mensaje.</li>
      <li><b>Solo PDF:</b> el documento adjunto.</li>
      <li><b>Solo mensaje de texto:</b> el detalle y el total escritos, sin archivos.</li></ul>
      <p>En el celular se abre la lista para compartir: elige <b>WhatsApp</b> y el contacto. En la computadora, los archivos se descargan y se abre WhatsApp Web: arrastra los archivos al chat (o usa <b>Copiar imagen</b> y pégala con Ctrl+V).</p>` },
    { id: 'clientes', ic: 'map', c: '#d6336c', sub: 'Fichas de clientes, pines y filtros del mapa', t: 'Clientes y mapa', roles: 'staff', b: `
      <ul><li><b>Nuevo cliente:</b> solo el nombre es obligatorio; cédula, dirección y lo demás son opcionales. Puedes crear un cliente desde facturas, cotizaciones, mantenimientos, trabajos y ofertas.</li>
      <li><b>Pin en el mapa:</b> al editar el cliente, toca el mapa, usa "Mi ubicación" o pega un enlace de Google Maps.</li>
      <li><b>Ficha del cliente:</b> todo su historial de facturas y mantenimientos, y botones de WhatsApp, Llamar, Waze y Google Maps.</li>
      <li><b>Mi ubicación:</b> en el Mapa toca <b>Mi ubicación</b> (la primera vez el celular pide permiso). Sales como un punto azul y el mapa te sigue mientras te mueves.</li>
      <li><b>Filtros del mapa:</b> por tipo de servicio, por mantenimiento (ya le toca, vencido, próximos 30 días, próximos 3 meses, entre fechas o sin mantenimiento), clientes que deben, con trabajos abiertos o sin facturas, <b>cerca de mí</b> (2, 5, 10, 25 o 50 km) y por nombre o dirección. Pasa el dedo o el ratón por un pin para ver su próximo mantenimiento, lo que debe y a cuántos km está.</li>
      <li><b>Mapa:</b> cada pin tiene el color de su servicio (aire rojo, Sheetrock azul, electricidad amarilla…). Filtra por tipo. Los pines que <b>parpadean</b> son clientes a los que ya les toca mantenimiento.</li>
      <li><b>Tarjeta del cliente:</b> en el Mapa toca un pin y sale su tarjeta con el tipo de servicio, cuándo le toca mantenimiento, si debe o está al día, sus trabajos abiertos y a cuántos km está de ti. Desde ahí: <b>Ver ficha</b> (la ficha completa de siempre), <b>Factura</b>, <b>Trabajo</b>, <b>Llamar</b>, <b>WhatsApp</b> y <b>Cómo llegar</b> con <b>Google Maps</b> o <b>Waze</b>. Toca la X o el mapa para cerrarla.</li></ul>` },
    { id: 'servicios', ic: 'tag', c: '#f59f00', sub: 'Lista de servicios y precios', t: 'Servicios y ofertas', roles: 'staff', b: `
      <ul><li>Crea cada servicio con su precio y su costo. Puedes ponerle un <b>precio de oferta</b> con fecha de vencimiento.</li>
      <li><b>Enviar ofertas:</b> elige el cliente y los servicios en oferta y se arma el mensaje de WhatsApp.</li></ul>` },
    { id: 'inventario', ic: 'box', c: '#495057', sub: 'Materiales, gastables y compras', t: 'Inventario', roles: 'staff', b: `
      <ul><li>Hay dos tipos de material: <b>de venta</b> (se le cobra al cliente, como una plancha de Sheetrock) y <b>gastable</b> (tornillos, cables, cinta… que van dentro de la mano de obra). Usa las pestañas para ver cada tipo.</li>
      <li><b>Registrar compra:</b> cada vez que compres, pon la cantidad, el precio que pagaste, el suplidor y si se pagó con caja chica. La existencia sube sola y el costo se actualiza (promedio). Las compras salen en "Últimas compras".</li>
      <li>Las compras <b>no son gasto</b>: el material se vuelve costo cuando se usa en una factura o se da de salida.</li>
      <li>El botón <b>±</b> es para salidas fuera de una factura (pérdida, daño, uso interno), entradas sin compra o corregir la existencia después de contar.</li>
      <li>Cuando un material baja del mínimo sale en Inicio como "Inventario bajo".</li>
      <li>Al facturar un material (de venta o gastable) se descuenta solo de la existencia.</li>
      <li>Abajo verás <b>qué materiales dejan más ganancia</b> y puedes enviar la lista por WhatsApp.</li>
      <li><b>Mobiliario y herramientas:</b> toca esa pestaña para anotar lo que tiene la empresa (taladros, escaleras, equipos, escritorios, sillas, vehículos) con su cantidad y lo que costó. Arriba sale el <b>Total invertido</b>. Estas cosas no se venden ni bajan con las facturas. Anota también dónde está o quién la tiene y en qué estado.</li></ul>` },
    { id: 'mantenimientos', ic: 'cal', c: '#c92a2a', sub: 'Avisos de mantenimiento a clientes', t: 'Mantenimientos y alertas', roles: 'staff', b: `
      <ul><li><b>Lo hice hoy:</b> registra el mantenimiento que hiciste hoy y la app crea la alerta para dentro de los meses que elijas (por ejemplo, 3 meses para un aire).</li>
      <li><b>Programar una fecha:</b> para un mantenimiento futuro.</li>
      <li><b>Alertas:</b> cuando a un cliente le toca, aparece en la pestaña Alertas con el botón para enviarle el aviso por WhatsApp. El mensaje y los días de anticipación se cambian en Ajustes.</li>
      <li>Filtra por <b>Este mes</b>, <b>Próximos 3 meses</b> o un rango <b>Desde / Hasta</b>.</li></ul>` },
    { id: 'ganancias', ic: 'chart', c: '#2b8a3e', sub: 'Lo que entra, lo que sale y lo que queda', t: 'Ganancias y gastos', roles: 'staff', b: `
      <ul><li><b>Ganancias:</b> cuánto se facturó, cuánto costó y cuánto se ganó por semana, mes, año o un rango Desde / Hasta. Muestra <b>lo que más ganancia deja</b>.</li>
      <li><b>Gastos:</b> registra combustible, sueldos, herramientas y demás. La <b>ganancia real</b> es la ganancia de los trabajos menos los gastos.</li>
      <li>Los dos resúmenes se pueden enviar por WhatsApp.</li></ul>` },
    { id: 'caja', ic: 'wallet', c: '#9c36b5', sub: 'Depósitos, gastos y reposición mensual', t: 'Caja chica', roles: 'staff', b: `
      <ul><li><b>Fondo fijo:</b> el monto que debe tener la caja (el administrador lo cambia arriba, en "cambiar").</li>
      <li><b>Depositar:</b> cuando pones dinero en la caja (transferencia o efectivo).</li>
      <li><b>Registrar gasto:</b> fecha, monto, en qué se usó, tipo (combustible, transporte, comida, herramientas…) y, si fue para un trabajo, el trabajo.</li>
      <li><b>Compra de material:</b> lo que compres con la caja chica sube al inventario.</li>
      <li><b>Reponer:</b> cada mes la app te dice cuánto falta para completar el fondo. Toca <b>Reponer</b> y se registra el depósito.</li>
      <li>Ves el saldo, lo depositado y lo gastado por semana, mes, año o Desde / Hasta, con el saldo después de cada movimiento. El resumen se envía por WhatsApp.</li>
      <li>Los gastos de caja chica aparecen solos en <b>Gastos</b> y se restan de la ganancia real.</li></ul>` },
    { id: 'notificaciones', ic: 'bell', c: '#f08c00', sub: 'Avisos al celular o la computadora', t: 'Notificaciones', roles: 'all', b: `
      <p>La app te avisa al momento, aunque esté cerrada, con un mensaje en la pantalla del celular o de la computadora.</p>
      <ol><li>Ve a <b>Ajustes</b> → <b>Notificaciones</b>.</li>
      <li>Toca <b>Activar notificaciones en este equipo</b> y luego <b>Permitir</b>.</li>
      <li>Toca <b>Probar</b>: te debe llegar un aviso de prueba.</li>
      <li>Abajo prende o apaga cada tipo de aviso con su interruptor.</li></ol>
      <ul><li><b>Facturas:</b> cuando se crea una factura o una cotización y cuando una factura se marca cobrada.</li>
      <li><b>Trabajos:</b> al técnico le llega cuando le asignan un trabajo. Al administrador y al gerente, cuando un trabajo cambia de estado.</li>
      <li><b>Mantenimiento:</b> cada mañana a las 8:00 te dice a cuántos clientes les toca mantenimiento.</li>
      <li><b>Inventario:</b> cuando un material baja de su mínimo.</li>
      <li><b>Caja chica</b> y <b>compras de materiales</b>: cada depósito, gasto o compra.</li>
      <li><b>Usuarios:</b> al administrador le avisa cuando alguien pide acceso a la app.</li></ul>
      <p><b>En iPhone:</b> primero instala la app (Safari → Compartir → Agregar a pantalla de inicio), ábrela desde el ícono y actívalas ahí. Se activan una vez en cada equipo que uses. No te llegan avisos de lo que haces tú mismo.</p>` },
    { id: 'actividad', ic: 'log', c: '#5c7cfa', sub: 'Quién hizo qué y cuándo', t: 'Actividad', roles: 'staff', b: `<p>Registro de todo lo que hace cada usuario: quién creó, cambió, cobró o envió algo y cuándo. Puedes filtrar por persona.</p>` },
    { id: 'ajustes', ic: 'gear', c: '#868e96', sub: 'Tema, clave, mis datos y datos de la empresa', t: 'Ajustes', roles: 'all', b: `<p>Tema, instalar la app, cambiar tu clave y (solo el administrador) los datos de la empresa que salen en las facturas, el ITBIS y los mensajes de WhatsApp.</p>` },
  ];
  // Palabras de botones y módulos que salen con su iconito en el instructivo
  const GUIDE_WORDS = [
    [/^(Instalar la app|Instalar)/i, 'download'], [/WhatsApp/i, 'wa'], [/PDF/, 'pdf'], [/imagen/i, 'image'],
    [/^Editar/i, 'edit'], [/^(Eliminar|Borrar)/i, 'trash'], [/^(Nuev|Agregar|Crear)/i, 'plus'], [/Mi ubicación/i, 'locate'],
    [/^Ajustes/i, 'gear'], [/Caja chica/i, 'wallet'], [/^Mapa/i, 'map'], [/Google Maps|Waze/, 'nav'], [/^Llamar/, 'phone'], [/^Ver ficha/, 'users'], [/^Trabajos/i, 'briefcase'], [/^(Facturas?|Cotizaci)/i, 'invoice'],
    [/^Inventario/i, 'box'], [/^Usuarios/i, 'users'], [/^Clientes/i, 'users'], [/^Gastos/i, 'cash'], [/^Ganancias/i, 'chart'],
    [/^(Cobrad|Cobrar|Marcar cobrada)/i, 'check'], [/^Compra/i, 'cash'], [/^(Depositar|Reponer)/i, 'wallet'], [/^Enviar acceso/i, 'link'],
    [/clave/i, 'lock'], [/^Mantenimiento/i, 'cal'], [/^Actividad/i, 'log'], [/^Más$/, 'more'], [/^Imprimir/i, 'printer'], [/^Notificaciones|Avisos/i, 'bell'],
    [/^(Pendiente|En atención|Resuelto)$/i, 'dot'],
  ];
  const STATE_DOT = { pendiente: 'var(--amber, #f59f00)', 'en atención': '#1c7ed6', resuelto: 'var(--green)' };
  const decorateGuide = (html) => html.replace(/<b>([^<]{1,60})<\/b>/g, (m, txt) => {
    const clean = txt.replace(/[:.]$/, '').trim();
    const hit = GUIDE_WORDS.find(([re]) => re.test(clean));
    if (!hit) return m;
    if (hit[1] === 'dot') return `<b class="gk"><span class="dot" style="--c:${STATE_DOT[clean.toLowerCase()] || 'var(--accent)'}"></span>${txt}</b>`;
    return `<b class="gk">${icon(hit[1])}${txt}</b>`;
  });
  PAGES.instructivo = async (main) => {
    const list = GUIDE.filter((g) => g.roles === 'all' || isStaff());
    main.innerHTML = `
      <div class="card pad guide-hero"><img src="/icons/logo-600.jpg" alt="SEGEMAT S.R.L.">
        <div><h1 style="margin:0">Instructivo</h1><div class="muted small">Cómo usar la app de SEGEMAT, paso a paso. Toca un tema para aprenderlo.</div></div></div>
      <div class="guide-tiles">${list.map((g) => `<button type="button" class="guide-tile" data-go="${g.id}" style="--c:${g.c}"><span class="gi">${icon(g.ic)}</span><span>${esc(g.t)}</span></button>`).join('')}</div>
      <label class="guide-search">${icon('search')}<input class="search" type="search" placeholder="Buscar en el instructivo (ej.: factura, clave, mapa)"></label>
      <div class="guide">${list.map((g, i) => `<details class="card" id="guia-${g.id}" data-g="${g.id}" style="--c:${g.c}" ${i === 0 ? 'open' : ''}>
        <summary><span class="gi">${icon(g.ic)}</span><span class="gt"><span>${esc(g.t)}</span><small>${esc(g.sub || '')}</small></span></summary>
        <div class="guide-body">${decorateGuide(g.b)}</div></details>`).join('')}</div>
      <div class="card pad notice" style="margin-top:12px">${icon('bulb')}<div><b>Consejo:</b> las palabras con iconito son los mismos botones que vas a ver en la app. Si algo no te sale, pregúntale al administrador.</div></div>`;
    $$('[data-go]', main).forEach((b) => (b.onclick = () => {
      const d = $(`#guia-${b.dataset.go}`, main); d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    $('.search', main).oninput = debounce((e) => {
      const q = e.target.value.toLowerCase().trim();
      $$('.guide details', main).forEach((d) => {
        const hit = !q || d.textContent.toLowerCase().includes(q);
        d.style.display = hit ? '' : 'none'; if (q && hit) d.open = true;
      });
    }, 120);
  };

  // ================= COMPRAS DE MATERIALES =================
  async function purchaseEditor(p, opts = {}) {
    let [products, jobsList] = await Promise.all([load('products', true), opts.paid_from === 'caja' ? api('jobs') : Promise.resolve(null)]);
    const openJobs = (jobsList || []).filter((j) => j.status !== 'resuelto');
    const opt = (x) => `<option value="${x.id}" ${p && x.id === p.id ? 'selected' : ''}>${esc(x.name)}${x.kind === 'gastable' ? ' (gastable)' : ''}</option>`;
    modal({
      title: 'Registrar compra de material',
      body: `<div class="form">
        <label class="field"><span>Material</span><div style="display:flex;gap:6px"><select name="product_id" style="flex:1"><option value="">Elige el material…</option>${products.map(opt).join('')}</select>
          <button type="button" class="btn" data-new-prod>${icon('plus')}Nuevo</button></div></label>
        <div class="row">${field('Cantidad comprada', 'qty', '', 'number', 'min="0" step="any" inputmode="decimal" required')}${field('Precio de compra por unidad (RD$)', 'unit_cost', p ? p.cost : '', 'number', 'min="0" step="0.01" inputmode="decimal"')}</div>
        <div class="row">${field('Fecha', 'date', today(), 'date')}${field('Suplidor / ferretería (opcional)', 'supplier', '')}</div>
        ${select('¿Con qué se pagó?', 'paid_from', [['caja', 'Caja chica'], ['otra', 'Otra cuenta (banco, efectivo de la empresa…)']], opts.paid_from || 'otra')}
        <label class="field" data-jobwrap><span>Para el trabajo (opcional)</span><select name="job_id"><option value="">Ninguno</option></select></label>
        <div class="sum" data-total></div>
        <p class="small muted" style="margin:0">La compra <b>sube la existencia</b> y actualiza el costo (promedio). No se cuenta como gasto: se vuelve costo cuando el material se usa en una factura o trabajo.</p>
      </div>`,
      buttons: [{ label: 'Cancelar' }, { label: 'Guardar compra', primary: true, onClick: async (d) => {
        const f = formData(d);
        if (!f.product_id) throw new Error('Elige el material');
        const r = await api('purchases', { method: 'POST', body: f });
        invalidate('products'); toast(`Compra guardada. Costo por unidad ahora: ${money(r.cost)}`); refresh();
      } }],
      onOpen: async (d) => {
        let list = products;
        const drawTotal = () => { const f = formData(d); $('[data-total]', d).innerHTML = `<div class="grand"><span>Total de la compra</span><span class="num">${money((+f.qty || 0) * (+f.unit_cost || 0))}</span></div>`; };
        const fillJobs = async () => {
          const show = $('[name=paid_from]', d).value === 'caja';
          $('[data-jobwrap]', d).classList.toggle('hidden', !show);
          if (show && !jobsList) { const all = await api('jobs'); openJobs.push(...all.filter((j) => j.status !== 'resuelto')); jobsList = all; }
          $('[name=job_id]', d).innerHTML = '<option value="">Ninguno</option>' + openJobs.map((j) => `<option value="${j.id}">${esc(j.title)}${j.client_name ? ' · ' + esc(j.client_name) : ''}</option>`).join('');
        };
        $('[name=product_id]', d).onchange = (e) => { const x = list.find((y) => y.id == e.target.value); if (x) $('[name=unit_cost]', d).value = x.cost || ''; drawTotal(); };
        $$('[name=qty], [name=unit_cost]', d).forEach((i) => (i.oninput = drawTotal));
        $('[name=paid_from]', d).onchange = fillJobs;
        $('[data-new-prod]', d).onclick = () => productEditor(null, async (id) => {
          list = await load('products', true);
          $('[name=product_id]', d).innerHTML = '<option value="">Elige el material…</option>' + list.map((x) => `<option value="${x.id}" ${x.id == id ? 'selected' : ''}>${esc(x.name)}${x.kind === 'gastable' ? ' (gastable)' : ''}</option>`).join('');
        });
        drawTotal(); fillJobs();
      },
    });
  }

  // ================= CAJA CHICA =================
  const PETTY_CATEGORIES = ['Combustible', 'Compra de materiales', 'Transporte', 'Comida', 'Herramientas', 'Peajes y parqueo', 'Mensajería', 'Reparaciones', 'Otros'];
  let pettyPeriod = 'mes', pettyFrom = '', pettyTo = '', pettyCat = '';
  function pettyRange() {
    const t = new Date(today() + 'T12:00:00');
    if (pettyPeriod === 'semana') { const d = new Date(t); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [iso(d), today()]; }
    if (pettyPeriod === 'mespasado') { const a = new Date(t.getFullYear(), t.getMonth() - 1, 1), b = new Date(t.getFullYear(), t.getMonth(), 0); return [iso(a), iso(b)]; }
    if (pettyPeriod === 'anio') return [today().slice(0, 4) + '-01-01', today()];
    if (pettyPeriod === 'todo') return ['2000-01-01', '2999-12-31'];
    if (pettyPeriod === 'rango' && pettyFrom && pettyTo) return [pettyFrom, pettyTo];
    return [today().slice(0, 8) + '01', today()];
  }
  PAGES.caja = async (main) => {
    const [rows, s] = await Promise.all([api('petty'), api('settings')]);
    const fund = +(s.petty_fund || 0);
    const balance = rows.reduce((t, r) => t + (r.type === 'deposito' ? r.amount : -r.amount), 0);
    const missing = Math.max(0, Math.round((fund - balance) * 100) / 100);
    const [from, to] = pettyRange();
    const inPeriod = rows.filter((r) => r.date >= from && r.date <= to);
    const dep = inPeriod.filter((r) => r.type === 'deposito').reduce((t, r) => t + r.amount, 0);
    const spent = inPeriod.filter((r) => r.type === 'gasto').reduce((t, r) => t + r.amount, 0);
    const byCat = {};
    inPeriod.filter((r) => r.type === 'gasto').forEach((r) => { byCat[r.category || 'Otros'] = (byCat[r.category || 'Otros'] || 0) + r.amount; });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const maxCat = Math.max(1, ...cats.map((c) => c[1]));
    // saldo después de cada movimiento
    let run = 0; const after = {};
    rows.forEach((r) => { run += r.type === 'deposito' ? r.amount : -r.amount; after[r.id] = run; });
    const list = inPeriod.filter((r) => !pettyCat || (r.type === 'gasto' && (r.category || 'Otros') === pettyCat)).slice().reverse();
    const monthName = new Date().toLocaleDateString('es-DO', { month: 'long', year: 'numeric' });
    main.innerHTML = `
      <div class="page-head"><div><h1>Caja chica</h1><div class="muted small">Fondo fijo de ${money(fund)}${isAdmin() ? ` · <a href="#" data-fund>cambiar</a>` : ''}</div></div>
        <div class="actions"><button class="btn wa" data-share>${icon('wa')}Enviar resumen</button><button class="btn" data-dep>${icon('plus')}Depositar</button><button class="btn" data-buy>${icon('box')}Compra de material</button><button class="btn primary" data-gasto>${icon('minus')}Registrar gasto</button></div></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Saldo en caja</div><div class="value ${balance < 0 ? '' : 'gold'}" style="${balance < 0 ? 'color:var(--red)' : ''}">${money(balance)}</div></div>
        <div class="card kpi"><div class="label">Para completar el fondo</div><div class="value" style="color:${missing ? 'var(--red)' : 'var(--green)'}">${missing ? money(missing) : 'Completo'}</div>
          ${missing ? `<button class="btn sm primary" data-refill style="margin-top:8px">${icon('check')}Reponer ${money(missing)}</button>` : ''}</div>
        <div class="card kpi"><div class="label">Depositado en el período</div><div class="value">${money(dep)}</div></div>
        <div class="card kpi"><div class="label">Gastado en el período</div><div class="value" style="color:var(--red)">− ${money(spent)}</div></div>
      </div>
      ${rangeBar(pettyPeriod, pettyPeriod === 'todo' ? '' : from, pettyPeriod === 'todo' ? '' : to, ['semana', 'mes', 'mespasado', 'anio', 'todo'])}
      <div class="grid two">
        <div class="card"><div class="card-head"><h2>Gastos por tipo</h2>${pettyCat ? '<button class="btn sm ghost" data-allcats>Ver todos</button>' : ''}</div>
          <div class="list">${cats.length ? cats.map(([c, v]) => `
            <div class="item" data-cat="${esc(c)}" style="${pettyCat && pettyCat !== c ? 'opacity:.45' : ''}"><div class="main"><div class="title">${esc(c)}</div>
              <div style="height:6px;border-radius:4px;background:var(--surface-2);margin-top:6px"><div style="height:6px;border-radius:4px;width:${(v / maxCat) * 100}%;background:linear-gradient(90deg,var(--gold-2),var(--gold))"></div></div></div>
              <div class="end num"><b>${money(v)}</b><span class="small muted">${Math.round((v / (spent || 1)) * 100)}%</span></div></div>`).join('') : '<div class="empty">Sin gastos en este período.</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>${pettyCat ? esc(pettyCat) : 'Movimientos'}</h2></div>
          <div class="list">${list.length ? list.map((r) => `
            <div class="item" data-pid="${r.id}"><div class="main"><div class="title">${esc(r.description || r.category)}</div>
              <div class="sub">${dateFmt(r.date)} · ${esc(r.type === 'deposito' ? 'Depósito' : r.category || 'Otros')}${r.job_title ? ' · Trabajo: ' + esc(r.job_title) : ''}${r.created_by_name ? ' · ' + esc(r.created_by_name) : ''}</div></div>
              <div class="end num"><b style="color:${r.type === 'deposito' ? 'var(--green)' : 'var(--red)'}">${r.type === 'deposito' ? '+' : '−'} ${money(r.amount)}</b><span class="small muted">Saldo ${money(after[r.id])}</span></div></div>`).join('')
            : '<div class="empty">No hay movimientos en este período. Toca "Depositar" para poner dinero en la caja.</div>'}</div></div>
      </div>
      <p class="small muted">Cada mes, toca <b>Reponer</b> para completar el fondo. Los gastos de caja chica también aparecen en <a href="#/gastos">Gastos</a> y se restan de la ganancia real. Las compras de material suben el inventario.</p>`;
    bindRange(main, (k) => { pettyPeriod = k; refresh(); }, (a, b) => { pettyPeriod = 'rango'; pettyFrom = a; pettyTo = b; refresh(); });
    $('[data-dep]', main).onclick = () => pettyEditor({ type: 'deposito' });
    $('[data-gasto]', main).onclick = () => pettyEditor({ type: 'gasto' });
    $('[data-buy]', main).onclick = () => purchaseEditor(null, { paid_from: 'caja' });
    const rf = $('[data-refill]', main);
    if (rf) rf.onclick = () => pettyEditor({ type: 'deposito', amount: missing, description: `Reposición de caja chica (${monthName})` });
    const fl = $('[data-fund]', main);
    if (fl) fl.onclick = (e) => { e.preventDefault(); modal({
      title: 'Fondo fijo de caja chica',
      body: `<div class="form">${field('Monto que debe tener la caja al reponerla (RD$)', 'petty_fund', fund, 'number', 'min="0" step="0.01" inputmode="decimal"')}</div>`,
      buttons: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async (d) => { await api('settings', { method: 'PUT', body: formData(d) }); state.settings = await api('settings'); toast('Fondo guardado'); refresh(); } }],
    }); };
    $$('[data-cat]', main).forEach((el) => (el.onclick = () => { pettyCat = pettyCat === el.dataset.cat ? '' : el.dataset.cat; refresh(); }));
    const ac = $('[data-allcats]', main); if (ac) ac.onclick = () => { pettyCat = ''; refresh(); };
    $$('[data-pid]', main).forEach((el) => (el.onclick = () => {
      const r = rows.find((x) => x.id === +el.dataset.pid);
      if (r.purchase_id) return toast('Es una compra de material: se registró en Inventario (compras).');
      pettyEditor(r);
    }));
    $('[data-share]', main).onclick = () => shareWhatsApp(
      `*${state.settings.company_name || 'SEGEMAT'} · Caja chica*\n${pettyPeriod === 'todo' ? 'Todos los movimientos' : dateFmt(from) + ' al ' + dateFmt(to)}\n\n` +
      `Depositado: ${money(dep)}\nGastado: ${money(spent)}\n` + (cats.length ? `\n*Gastos por tipo:*\n${cats.map(([c, v]) => `• ${c}: ${money(v)}`).join('\n')}\n` : '') +
      `\n*Saldo en caja: ${money(balance)}*` + (missing ? `\nPara completar el fondo (${money(fund)}): ${money(missing)}` : ''));
  };

  async function pettyEditor(r) {
    const isDep = r.type === 'deposito';
    const jobsList = isDep ? [] : await api('jobs');
    const buttons = [];
    if (r.id && isAdmin()) buttons.push({ label: 'Eliminar', danger: true, icon: 'trash', onClick: async () => {
      if (!(await confirmBox('¿Eliminar este movimiento de caja chica?'))) return false;
      await api('petty/' + r.id, { method: 'DELETE' }); toast('Eliminado'); refresh();
    } });
    buttons.push('spacer', { label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async (d) => {
      const f = { ...formData(d), type: r.type };
      if (r.id) await api('petty/' + r.id, { method: 'PUT', body: f }); else await api('petty', { method: 'POST', body: f });
      toast(isDep ? 'Depósito guardado' : 'Gasto guardado'); refresh();
    } });
    const jobs = jobsList.filter((j) => j.status !== 'resuelto' || j.id === r.job_id);
    modal({
      title: r.id ? (isDep ? 'Editar depósito' : 'Editar gasto de caja chica') : (isDep ? 'Depositar en caja chica' : 'Gasto de caja chica'),
      body: `<div class="form">
        <div class="row">${field('Monto (RD$)', 'amount', r.amount ?? '', 'number', 'min="0" step="0.01" inputmode="decimal" required')}${field('Fecha', 'date', r.date || today(), 'date')}</div>
        ${isDep ? field('Nota (opcional)', 'description', r.description, 'text', 'placeholder="Ej.: Transferencia de reposición"') : `
          ${field('¿En qué se usó?', 'description', r.description, 'text', 'required placeholder="Ej.: Gasolina para ir donde el cliente"')}
          ${select('Tipo de gasto', 'category', PETTY_CATEGORIES.filter((c) => c !== 'Compra de materiales').map((c) => [c, c]), r.category || 'Combustible')}
          ${select('Trabajo (opcional)', 'job_id', [['', 'Ninguno'], ...jobs.map((j) => [j.id, j.title + (j.client_name ? ' · ' + j.client_name : '')])], r.job_id)}
          <p class="small muted" style="margin:0">¿Compraste materiales? Usa <b>Compra de material</b> para que suban al inventario.</p>`}
      </div>`,
      buttons,
    });
  }

  // ================= AJUSTES =================
  // ================= NOTIFICACIONES =================
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const keyBytes = (b64) => { const t = b64.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); };
  const deviceName = () => { const ua = navigator.userAgent; return (isIOS() ? 'iPhone/iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Equipo') + (isInstalled() ? ' (app)' : ' (navegador)'); };
  async function currentSub() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null;
  }
  async function enablePush() {
    if (!pushSupported()) {
      if (isIOS() && !isInstalled()) throw new Error('En iPhone primero instala la app (Compartir → Agregar a pantalla de inicio) y ábrela desde el ícono. Luego activa las notificaciones ahí.');
      throw new Error('Este navegador no permite notificaciones. Usa Chrome, Edge o Safari actualizados.');
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('No diste permiso. Para activarlas, permite las notificaciones de este sitio en la configuración del navegador.');
    const info = await api('push');
    const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.publicKey) });
    await api('push/subscribe', { method: 'POST', body: { ...sub.toJSON(), device: deviceName() } });
  }
  async function disablePush() {
    const sub = await currentSub();
    if (sub) { await api('push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
  }
  // Aviso en Inicio / Mis trabajos para que cada quien las active
  const pushNudge = () => (pushSupported() && Notification.permission === 'default') || (isIOS() && !isInstalled() && !pushSupported())
    ? `<a class="card pad notice" href="#/ajustes" data-push-nudge>${icon('bell')}<div><b>Activa las notificaciones</b><div class="small muted">Te avisamos al momento de facturas, cobros, trabajos asignados y más. Toca aquí.</div></div></a>` : '';
  async function pushCard(box) {
    let info; try { info = await api('push'); } catch (e) { box.innerHTML = ''; return; }
    const sub = await currentSub().catch(() => null);
    const on = !!sub && Notification.permission === 'granted';
    const blocked = pushSupported() && Notification.permission === 'denied';
    box.innerHTML = `<h2 style="margin-bottom:4px;display:flex;gap:8px;align-items:center">${icon('bell')}Notificaciones</h2>
      <p class="small muted" style="margin:0 0 12px">Te llega un aviso al celular o la computadora aunque la app esté cerrada.</p>
      <div class="form">
        ${on ? `<p class="small" style="margin:0;color:var(--green)">✓ Activadas en este equipo${info.devices > 1 ? ` (y en ${info.devices - 1} equipo${info.devices > 2 ? 's' : ''} más)` : ''}.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-push-test>${icon('bell')}Probar</button><button type="button" class="btn ghost" data-push-off>Desactivar en este equipo</button></div>`
        : blocked ? `<p class="small" style="margin:0;color:var(--red)">Las notificaciones están bloqueadas para este sitio. Ábrelas en el candado de la barra de direcciones (o en Ajustes del celular → Notificaciones) y permítelas.</p>`
        : `<button type="button" class="btn primary" data-push-on>${icon('bell')}Activar notificaciones en este equipo</button>
          ${isIOS() && !isInstalled() ? '<p class="small muted" style="margin:0">En iPhone: primero instala la app (Compartir → Agregar a pantalla de inicio), ábrela desde el ícono y activa aquí.</p>' : ''}`}
        <div><div class="small" style="font-weight:650;margin-bottom:6px">¿Qué avisos quieres recibir?</div>
          <div class="push-list">${info.events.map((e) => `<label class="switch-row"><span>${esc(e.label)}</span><input type="checkbox" class="switch" data-ev="${e.key}" ${e.on ? 'checked' : ''}></label>`).join('')}</div>
          <p class="small muted" style="margin:6px 0 0">Esto vale para todos tus equipos. No te llegan avisos de lo que haces tú mismo.</p></div>
      </div>`;
    const reload = () => pushCard(box);
    const onBtn = $('[data-push-on]', box); if (onBtn) onBtn.onclick = guard(async () => { await enablePush(); toast('¡Notificaciones activadas!'); reload(); });
    const off = $('[data-push-off]', box); if (off) off.onclick = guard(async () => { await disablePush(); toast('Notificaciones desactivadas en este equipo'); reload(); });
    const test = $('[data-push-test]', box); if (test) test.onclick = guard(async () => {
      const r = await api('push/test', { method: 'POST', body: {} });
      toast(r.sent ? 'Aviso de prueba enviado. Debe llegarte en unos segundos.' : 'No se pudo enviar. Desactiva y vuelve a activar.', !r.sent);
    });
    $$('[data-ev]', box).forEach((c) => (c.onchange = guard(async () => {
      const prefs = {}; $$('[data-ev]', box).forEach((x) => (prefs[x.dataset.ev] = x.checked));
      await api('push/prefs', { method: 'PUT', body: prefs }); toast(c.checked ? 'Aviso prendido' : 'Aviso apagado');
    })));
  }

  PAGES.ajustes = async (main) => {
    const s = await api('settings');
    const admin = isAdmin();
    main.innerHTML = `
      <div class="page-head"><h1>Ajustes</h1></div>
      <div class="grid two">
        <div class="card pad"><h2 style="margin-bottom:12px">Apariencia e instalación</h2>
          <div class="form">
            <div class="tabs">${THEMES.map((t) => `<button data-set-theme="${t}" class="${currentTheme() === t ? 'active' : ''}">${themeName[t]}</button>`).join('')}</div>
            <p class="small muted" style="margin:0">"Automático" usa el modo del celular o la computadora.</p>
            ${isInstalled() ? '<p class="small" style="margin:0;color:var(--green)">✓ Ya estás usando la app instalada.</p>' : `<button class="btn" data-install-any>${icon('download')}Instalar la app en este equipo</button>`}
          </div></div>
        <div class="card pad" id="notificaciones" data-push-card><p class="muted small">Cargando notificaciones…</p></div>
        <div class="card pad"><h2 style="margin-bottom:12px">Cambiar mi clave</h2>
          <form class="form" data-pass>${field('Clave actual', 'current', '', 'password', 'autocomplete="current-password" required')}${field('Clave nueva (mínimo 6)', 'password', '', 'password', 'autocomplete="new-password" minlength="6" required')}${field('Repite la clave nueva', 'password2', '', 'password', 'autocomplete="new-password" minlength="6" required')}
          <button class="btn primary">Cambiar clave</button>
          <p class="small muted" style="margin:0">¿No recuerdas tu clave actual? Pide al administrador que te mande <b>Enviar acceso</b> o que te ponga una nueva.</p></form></div>
        <div class="card pad"><h2 style="margin-bottom:4px">Mis datos</h2><p class="small muted" style="margin:0 0 12px">Usuario: <b>@${esc(state.user.username)}</b> · ${ROLE_NAMES[state.user.role] || ''}. Puedes entrar con tu usuario, tu correo o tu celular.</p>
          <form class="form" data-profile>${field('Nombre completo', 'name', state.user.name, 'text', 'required')}
            <div class="row">${field('Celular', 'phone', state.user.phone, 'tel')}${field('Correo', 'email', state.user.email, 'email')}</div>
            ${field('Dirección', 'address', state.user.address)}
            <button class="btn">Guardar mis datos</button></form></div>
      </div>
      <div class="card pad ${isStaff() ? '' : 'hidden'}" style="margin-top:14px"><h2 style="margin-bottom:4px">Datos de la empresa</h2><p class="small muted" style="margin:0 0 12px">Aparecen en las facturas, cotizaciones y mensajes.${admin ? '' : ' Solo un administrador los puede cambiar.'}</p>
        <form class="form" data-company>
          <div class="row">${field('Nombre', 'company_name', s.company_name)}${field('RNC', 'company_rnc', s.company_rnc)}</div>
          <div class="row">${field('Teléfono', 'company_phone', s.company_phone, 'tel')}${field('Correo', 'company_email', s.company_email, 'email')}</div>
          ${field('Dirección', 'company_address', s.company_address)}
          <div class="row">${field('ITBIS (%)', 'tax_rate', s.tax_rate, 'number', 'min="0" step="0.01"')}${field('Pie de la factura', 'invoice_footer', s.invoice_footer)}</div>
          ${area('Garantía (sale al final de todas las facturas y cotizaciones; déjala vacía para no mostrarla)', 'warranty_text', s.warranty_text)}
          ${field('Saludo para las ofertas por WhatsApp ({cliente} se cambia por el nombre)', 'offer_message', s.offer_message)}
          <div class="row">${field('Meta operativa: cuánto se quiere facturar cada mes (RD$)', 'monthly_goal', s.monthly_goal, 'number', 'min="0" step="0.01" inputmode="decimal"')}${field('Avisar de mantenimientos con cuántos días de anticipación', 'alert_days', s.alert_days, 'number', 'min="0" max="60"')}</div>
          ${area('Mensaje de aviso de mantenimiento ({cliente}, {servicio}, {fecha}, {empresa})', 'maint_message', s.maint_message)}
          ${admin ? '<div><button class="btn primary">Guardar datos</button></div>' : ''}
        </form></div>`;
    if (!admin) $$('[data-company] input, [data-company] textarea', main).forEach((i) => (i.disabled = true));
    $$('[data-set-theme]', main).forEach((b) => (b.onclick = () => { setTheme(b.dataset.setTheme); $$('[data-set-theme]').forEach((x) => x.classList.toggle('active', x === b)); }));
    const ia = $('[data-install-any]', main); if (ia) ia.onclick = installApp;
    pushCard($('[data-push-card]', main));
    $('[data-pass]', main).onsubmit = guard(async (e) => {
      e.preventDefault(); const f = formData(e.target);
      if (f.password !== f.password2) throw new Error('Las dos claves nuevas no son iguales');
      await api('me', { method: 'PUT', body: f }); e.target.reset(); toast('Clave cambiada');
    });
    $('[data-profile]', main).onsubmit = guard(async (e) => {
      e.preventDefault(); await api('me/profile', { method: 'PUT', body: formData(e.target) });
      const me = await api('me'); state.user = me.user; toast('Datos guardados'); renderShell();
    });
    $('[data-company]', main).onsubmit = guard(async (e) => {
      e.preventDefault(); await api('settings', { method: 'PUT', body: formData(e.target) });
      state.settings = await api('settings'); toast('Datos guardados'); updateAlertBadge();
    });
  };

  boot();
})();
