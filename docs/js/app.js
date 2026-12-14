/* Клиентская часть системы управления аптечным складом (без фреймворков) */
(function () {
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal');
  const $toast = document.getElementById('toast');

  // ---------- Утилиты ----------
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => Math.round(Number(v) || 0).toLocaleString('ru-RU').replace(/,/g, ' ') + ' сум';
  const num = v => (Number(v) || 0).toLocaleString('ru-RU');
  const date = s => s ? s.slice(0, 10).split('-').reverse().join('.') : '—';
  const dateTime = s => s ? `${date(s)} <span class="muted">${s.slice(11, 16)}</span>` : '—';
  const isoToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const isoShift = n => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const ROLE_NAMES = { admin: 'Администратор', pharmacist: 'Провизор', storekeeper: 'Кладовщик' };
  const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
  const can = (...roles) => state.user && roles.includes(state.user.role);
  const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

  // ---------- Иконки (Lucide) ----------
  const ic = (name, cls = '') => `<i data-lucide="${name}"${cls ? ` class="${cls}"` : ''} aria-hidden="true"></i>`;
  let iconQueued = false;
  const drawIcons = () => {
    iconQueued = false;
    if (window.lucide && document.querySelector('i[data-lucide]')) window.lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
  };
  new MutationObserver(() => { if (!iconQueued) { iconQueued = true; requestAnimationFrame(drawIcons); } })
    .observe(document.body, { childList: true, subtree: true });

  const emptyState = (icon, title, text = '') =>
    `<div class="empty"><div class="ei">${ic(icon)}</div><b>${title}</b>${text ? `<span class="small">${text}</span>` : ''}</div>`;
  const emptyRow = (cols, icon, title, text) => `<tr><td colspan="${cols}" class="empty-cell">${emptyState(icon, title, text)}</td></tr>`;

  // ---------- Уведомления и окна ----------
  function toast(msg, isErr) {
    $toast.innerHTML = `<span class="ti">${ic(isErr ? 'circle-alert' : 'circle-check')}</span><span>${esc(msg)}</span>`;
    $toast.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => $toast.classList.add('hidden'), isErr ? 5000 : 3500);
  }
  function openModal(title, html, size = '', icon = 'file-plus', iconCls = '') {
    $modal.innerHTML = `<div class="modal-box ${size}">
      <div class="modal-head"><span class="mi ${iconCls}">${ic(icon)}</span><h2>${esc(title)}</h2><button class="x" data-close aria-label="Закрыть">${ic('x')}</button></div>
      <div class="modal-body">${html}</div></div>`;
    $modal.classList.remove('hidden');
    const box = $modal.querySelector('.modal-box');
    setTimeout(() => { const f = box.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body button'); if (f) f.focus(); }, 30);
    return box;
  }
  const closeModal = () => { $modal.classList.add('hidden'); $modal.innerHTML = ''; };
  $modal.addEventListener('click', e => { if (e.target === $modal || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closeNav(); } });

  function confirmDialog(title, text, okLabel = 'Подтвердить', danger = false) {
    return new Promise(resolve => {
      const box = openModal(title, `<p style="margin:0;color:var(--text-2);line-height:1.6">${text}</p>
        <div class="modal-foot"><button type="button" class="btn ghost" data-no>Отмена</button><button type="button" class="btn ${danger ? 'danger' : ''}" data-yes>${okLabel}</button></div>`,
        'xs', danger ? 'triangle-alert' : 'circle-help', danger ? 'red' : '');
      const done = v => { closeModal(); resolve(v); };
      box.querySelector('[data-yes]').onclick = () => done(true);
      box.querySelector('[data-no]').onclick = () => done(false);
      box.querySelector('[data-close]').onclick = () => done(false);
    });
  }

  // Кнопка в состоянии загрузки, пока идёт запрос
  async function busy(btn, fn) {
    if (!btn) return fn();
    btn.classList.add('loading'); btn.disabled = true;
    try { return await fn(); } finally { btn.classList.remove('loading'); btn.disabled = false; }
  }

  // ---------- Метки ----------
  function expiryBadge(daysLeft) {
    if (daysLeft <= 0) return `<span class="badge b-danger">просрочено</span>`;
    if (daysLeft <= 30) return `<span class="badge b-warn">${daysLeft} дн.</span>`;
    if (daysLeft <= 90) return `<span class="badge b-info">${daysLeft} дн.</span>`;
    return `<span class="badge b-gray">${daysLeft} дн.</span>`;
  }
  const statusBadge = s => `<span class="badge ${{ 'годна': 'b-ok', 'карантин': 'b-info', 'заблокирована': 'b-danger' }[s] || 'b-gray'}">${esc(s)}</span>`;
  const ZONE_ICONS = { 'холодильная': 'snowflake', 'сейфовая': 'lock', 'прохладная': 'thermometer', 'карантин': 'shield-alert', 'общая': 'warehouse' };
  const zoneBadge = z => `<span class="badge plain ${{ 'холодильная': 'b-info', 'сейфовая': 'b-violet', 'прохладная': 'b-ok', 'карантин': 'b-warn' }[z] || 'b-gray'}">${ic(ZONE_ICONS[z] || 'warehouse', 'i-sm')}${esc(z)}</span>`;
  const daysLeftOf = d => Math.round((new Date(d.slice(0, 10) + 'T12:00:00') - new Date(isoToday() + 'T12:00:00')) / 86400000);

  // ---------- Состояние ----------
  const state = { user: null, meta: null };

  async function call(fn) {
    try { return await fn(); } catch (e) {
      if (e.status === 401 && state.user) { logout(); toast('Сессия истекла, войдите заново', true); return null; }
      toast(e.message, true);
      return null;
    }
  }

  // ---------- Вход ----------
  const DEMO_USERS = [
    ['admin', 'admin123', 'Администратор', 'всё, включая справочники', 'shield-check', 't-green'],
    ['pharmacist', 'pharm123', 'Провизор', 'карантин и списания', 'flask-conical', 't-blue'],
    ['storekeeper', 'store123', 'Кладовщик', 'приход и отгрузка', 'package', 't-amber'],
  ];

  function renderLogin() {
    const demo = API.mode === 'demo';
    $app.innerHTML = `
      <div class="login">
        <div class="login-side">
          <div class="logo"><span class="logo-mark">${ic('cross')}</span><div>Аптечный склад<small>Warehouse Management System</small></div></div>
          <div>
            <span class="eyebrow">${ic('graduation-cap', 'i-sm')} Базы данных · тема №19</span>
            <h1>Система управления аптечным складом</h1>
            <p>Учёт препаратов и партий, приёмка через карантин, отгрузка в аптеки по принципу FEFO, контроль сроков годности и списания.</p>
            <div class="features">
              ${[['boxes', 'Учёт по сериям', 'срок, цена и зона у каждой партии'],
                 ['shield-check', 'Карантин', 'входной контроль провизором'],
                 ['truck', 'FEFO-отгрузка', 'сначала ближайший срок годности'],
                 ['scan-search', 'Отзыв серии', 'куда ушла каждая партия']]
                .map(([i, t, d]) => `<div class="feature"><span class="fi">${ic(i)}</span><div><b>${t}</b><span>${d}</span></div></div>`).join('')}
            </div>
          </div>
          <div class="login-foot">${['MySQL 8.0', 'Node.js', 'Express', 'REST API', 'JWT'].map(t => `<span class="chip">${t}</span>`).join('')}</div>
        </div>
        <div class="login-main">
          <form class="login-card" id="loginForm" novalidate>
            <h2>Вход в систему</h2>
            <div class="conn"><span class="mode ${demo ? 'demo' : ''}"><span class="dot"></span>${demo ? 'Демо-режим' : 'MySQL'}</span>${demo ? 'данные хранятся в браузере' : 'подключено к базе данных'}</div>
            <div class="field"><label for="login">Логин</label><div class="input-icon">${ic('user')}<input id="login" name="login" autocomplete="username" required placeholder="Введите логин"></div></div>
            <div class="field"><label for="password">Пароль</label><div class="input-icon">${ic('key-round')}<input id="password" name="password" type="password" autocomplete="current-password" required placeholder="Введите пароль">
              <button type="button" class="eye" id="eye" aria-label="Показать пароль">${ic('eye')}</button></div></div>
            <button class="btn block" id="loginBtn">${ic('log-in')} Войти</button>
            <p class="form-error hidden" id="loginErr" role="alert"></p>
            <div class="demo-users">
              <div class="demo-title">Тестовые пользователи</div>
              ${DEMO_USERS.map(([l, p, r, d, i, t]) => `<button type="button" class="demo-user" data-l="${l}" data-p="${p}" title="Подставить логин и пароль">
                <span class="av ${t}">${ic(i)}</span><span class="who"><b>${r}</b><span>${d}</span></span><span class="code">${l}</span></button>`).join('')}
            </div>
          </form>
        </div>
      </div>`;
    const f = document.getElementById('loginForm');
    const err = document.getElementById('loginErr');
    const showErr = msg => { err.innerHTML = ic('circle-alert') + esc(msg); err.classList.remove('hidden'); };
    document.getElementById('eye').onclick = e => {
      const show = f.password.type === 'password';
      f.password.type = show ? 'text' : 'password';
      e.currentTarget.innerHTML = ic(show ? 'eye-off' : 'eye');
      e.currentTarget.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    };
    f.querySelectorAll('.demo-user').forEach(b => b.onclick = () => {
      f.login.value = b.dataset.l; f.password.value = b.dataset.p; err.classList.add('hidden');
      document.getElementById('loginBtn').focus();
    });
    f.onsubmit = async e => {
      e.preventDefault();
      if (!f.login.value.trim() || !f.password.value) return showErr('Введите логин и пароль');
      await busy(document.getElementById('loginBtn'), async () => {
        try {
          const res = await API.post('/auth/login', { login: f.login.value.trim(), password: f.password.value });
          localStorage.setItem(API.TOKEN_KEY, res.token);
          localStorage.setItem('pw-user', JSON.stringify(res.user));
          state.user = res.user;
          location.hash = '#/';
          await startApp();
        } catch (ex) { showErr(ex.message); }
      });
    };
    // на телефоне не ставим фокус сразу: иначе выскакивает клавиатура и страница прокручивается
    if (matchMedia('(min-width: 861px)').matches) f.login.focus();
  }

  function logout() {
    localStorage.removeItem(API.TOKEN_KEY);
    localStorage.removeItem('pw-user');
    state.user = null;
    renderLogin();
  }

  // ---------- Каркас ----------
  const PAGES = [
    ['#/', 'layout-dashboard', 'Обзор', pageDashboard, 'Главное'],
    ['#/medicines', 'pill', 'Препараты', pageMedicines, 'Склад'],
    ['#/batches', 'boxes', 'Партии', pageBatches, 'Склад'],
    ['#/receipts', 'package-plus', 'Приход', pageReceipts, 'Операции'],
    ['#/shipments', 'truck', 'Отгрузка', pageShipments, 'Операции'],
    ['#/write-offs', 'trash-2', 'Списание', pageWriteOffs, 'Операции'],
    ['#/reports', 'chart-column', 'Отчёты', pageReports, 'Аналитика'],
    ['#/directory', 'book-open', 'Справочники', pageDirectory, 'Аналитика'],
  ];
  let currentPage = PAGES[0];

  function renderLayout() {
    let lastGroup = '';
    const nav = PAGES.map(([h, i, t, , g]) => {
      const head = g !== lastGroup ? `<div class="nav-group">${g}</div>` : '';
      lastGroup = g;
      return `${head}<a href="${h}" data-h="${h}">${ic(i)}<span>${t}</span></a>`;
    }).join('');
    $app.innerHTML = `
      <div class="layout" id="layout">
        <aside class="sidebar" id="sidebar" aria-label="Навигация">
          <div class="logo"><span class="logo-mark">${ic('cross')}</span><div>Аптечный склад<small>Управление запасами</small></div></div>
          <nav class="nav">${nav}</nav>
          <div class="sidebar-foot">
            <div class="user-card">
              <span class="avatar">${esc(initials(state.user.name))}</span>
              <div class="who"><b title="${esc(state.user.name)}">${esc(state.user.name)}</b><span>${esc(ROLE_NAMES[state.user.role])}</span></div>
              <button class="icon-btn" id="logout" title="Выйти" aria-label="Выйти">${ic('log-out')}</button>
            </div>
          </div>
        </aside>
        <div class="scrim hidden" id="scrim"></div>
        <main class="main">
          <div class="mobilebar">
            <button class="icon-btn" id="burger" aria-label="Открыть меню">${ic('menu')}</button>
            <div class="logo"><span class="logo-mark">${ic('cross')}</span>Аптечный склад</div>
          </div>
          <div class="content" id="page"></div>
        </main>
      </div>`;
    document.getElementById('logout').onclick = async () => { if (await confirmDialog('Выход', 'Завершить сеанс и выйти из системы?', 'Выйти')) logout(); };
    document.getElementById('burger').onclick = () => { document.getElementById('layout').classList.add('nav-open'); document.getElementById('scrim').classList.remove('hidden'); };
    document.getElementById('scrim').onclick = closeNav;
  }
  function closeNav() {
    const l = document.getElementById('layout'); if (l) l.classList.remove('nav-open');
    const s = document.getElementById('scrim'); if (s) s.classList.add('hidden');
  }

  function header(title, sub, actions = '') {
    const demo = API.mode === 'demo';
    return `<div class="topbar"><div>
        <div class="crumbs">${ic(currentPage[1], 'i-sm')}${esc(currentPage[4])}${ic('chevron-right', 'i-sm')}${esc(currentPage[2])}</div>
        <h1 tabindex="-1">${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      <div class="row">${actions}
        <span class="mode ${demo ? 'demo' : ''}" title="${demo ? 'Данные хранятся в localStorage браузера' : 'Данные хранятся в MySQL'}"><span class="dot"></span>${demo ? 'Демо-режим' : 'MySQL'}</span>
        ${demo ? `<button class="btn ghost small" id="resetDemo" title="Вернуть исходные тестовые данные">${ic('rotate-ccw')} Сбросить</button>` : ''}
      </div></div>`;
  }

  const skeleton = () => `<div class="skeleton"><div class="sk" style="height:58px;width:40%"></div>
    <div class="grid g4">${'<div class="sk" style="height:92px"></div>'.repeat(4)}</div><div class="sk" style="height:320px"></div></div>`;

  async function route() {
    if (!state.user) return;
    closeNav();
    const hash = location.hash.split('?')[0] || '#/';
    const page = PAGES.find(p => p[0] === hash) || PAGES[0];
    currentPage = page;
    document.querySelectorAll('.nav a').forEach(a => { const on = a.dataset.h === page[0]; a.classList.toggle('active', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    document.title = `${page[2]} — Аптечный склад`;
    const el = document.getElementById('page');
    el.classList.remove('page-enter');
    el.innerHTML = skeleton();
    if (!state.meta) state.meta = await call(() => API.get('/meta'));
    if (!state.meta) return;
    await page[3](el);
    void el.offsetWidth; el.classList.add('page-enter');
    window.scrollTo(0, 0);
    const r = document.getElementById('resetDemo');
    if (r) r.onclick = async () => {
      if (await confirmDialog('Сброс демо-данных', 'Все изменения, сделанные в демо-режиме, будут удалены, а данные вернутся к исходному состоянию.', 'Сбросить', true)) {
        API.resetDemo(); state.meta = null; route(); toast('Демо-данные сброшены');
      }
    };
  }
  window.addEventListener('hashchange', route);

  const options = (list, val, label, selected) => list.map(x => `<option value="${x[val]}" ${String(x[val]) === String(selected) ? 'selected' : ''}>${esc(label(x))}</option>`).join('');
  const cardHead = (icon, title, extra = '', cls = '') => `<div class="card-head"><span class="hi ${cls}">${ic(icon)}</span><h3>${title}</h3><span class="grow"></span>${extra}</div>`;

  // ---------- Обзор ----------
  async function pageDashboard(el) {
    const [d, expiring] = await Promise.all([call(() => API.get('/dashboard')), call(() => API.get('/reports/expiring?days=30'))]);
    if (!d) return;
    const t = d.totals, max = Math.max(1, ...d.byPharmacy.map(x => x.total));
    const kpi = (icon, tone, label, value) => `<div class="card kpi"><span class="ki ${tone}">${ic(icon)}</span><div><div class="label">${label}</div><div class="value">${value}</div></div></div>`;
    const alertCard = (cls, tone, icon, href, n, text, hint) =>
      `<a class="alert ${cls} ${n ? '' : 'zero'}" href="${href}"><span class="ai ${tone}">${ic(icon)}</span><span class="at"><b>${n}</b><span>${text}</span><small>${hint}</small></span>${ic('chevron-right', 'go')}</a>`;
    const hello = { admin: 'Администратор', pharmacist: 'Провизор', storekeeper: 'Кладовщик' }[state.user.role];
    el.innerHTML = header('Обзор склада', `${ic('calendar', 'i-sm')} Сегодня <b>${date(isoToday())}</b> · ${esc(hello)} ${esc(state.user.name)}`) + `
      <div class="grid g4 mb">
        ${kpi('pill', 't-green', 'Препаратов в справочнике', num(t.medicines))}
        ${kpi('boxes', 't-blue', 'Партий с остатком', num(t.batches))}
        ${kpi('package-check', 't-violet', 'Упаковок к отгрузке', num(t.units))}
        ${kpi('wallet', 't-amber', 'Стоимость запаса (закуп.)', `${Math.round(t.stock_value).toLocaleString('ru-RU')}<small>сум</small>`)}
      </div>
      <div class="grid g3 mb">
        ${alertCard('info', 't-blue', 'shield-alert', '#/batches?status=карантин', t.quarantine, `${plural(t.quarantine, 'партия', 'партии', 'партий')} в карантине`, 'ждут входного контроля')}
        ${alertCard('warn', 't-amber', 'hourglass', '#/reports', t.expiring, `${plural(t.expiring, 'партия истекает', 'партии истекают', 'партий истекают')} за 30 дней`, 'отгрузить в первую очередь')}
        ${alertCard('danger', 't-red', 'calendar-x-2', '#/write-offs', t.expired, `${plural(t.expired, 'партия', 'партии', 'партий')} с истёкшим сроком`, 'нужно оформить списание')}
      </div>
      <div class="grid g2">
        <div class="card">${cardHead('calendar-clock', 'Истекают в ближайшие 30 дней', `<a class="btn ghost small" href="#/reports">Все ${ic('arrow-right')}</a>`, 't-amber')}${batchTable(expiring || [], false)}</div>
        <div class="card">${cardHead('chart-column', 'Отгрузки по аптекам за 90 дней', '', 't-green')}
          ${d.byPharmacy.length ? d.byPharmacy.map((x, i) => `<div class="bar" title="${esc(x.name)}: ${money(x.total)}"><span class="bn">${esc(x.name.replace('Аптека ', ''))}</span><div class="bar-track"><div class="bar-fill" style="width:${(x.total / max * 100).toFixed(1)}%;animation-delay:${i * 50}ms"></div></div><span class="bv small">${money(x.total)}</span></div>`).join('') : emptyState('truck', 'Нет отгрузок', 'За последние 90 дней отгрузок не было')}
        </div>
      </div>`;
  }

  function batchTable(rows, actions) {
    if (!rows.length) return emptyState('inbox', 'Нет партий', 'По выбранному условию ничего не найдено');
    return `<div class="table-wrap"><table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th>Осталось</th><th class="num">Остаток, уп.</th><th>Зона</th><th>Статус</th>${actions ? '<th class="num">Действия</th>' : ''}</tr></thead><tbody>
      ${rows.map(b => `<tr>
        <td class="med-name"><b>${esc(b.trade_name)}</b> <span class="muted">${esc(b.dosage || '')}</span></td>
        <td><span class="code">${esc(b.series_no)}</span></td><td class="nowrap">${date(b.expiry_date)}</td><td>${expiryBadge(b.days_left)}</td>
        <td class="num"><b>${num(b.quantity)}</b></td><td class="nowrap"><span class="mono muted">${esc(b.zone_code)}</span> ${zoneBadge(b.zone_type)}</td><td>${statusBadge(b.status)}</td>
        ${actions ? `<td><div class="actions">${batchActions(b) || '<span class="muted small">—</span>'}</div></td>` : ''}</tr>`).join('')}
      </tbody></table></div>`;
  }
  function batchActions(b) {
    const out = [];
    if (can('admin', 'pharmacist') && b.status === 'карантин') {
      if (b.days_left > 0) out.push(`<button class="btn small" data-act="approve" data-id="${b.batch_id}">${ic('check')} Допустить</button>`);
      out.push(`<button class="btn ghost small" data-act="block" data-id="${b.batch_id}">${ic('ban')} Блок</button>`);
    }
    if (can('admin', 'pharmacist') && b.quantity > 0) out.push(`<button class="btn danger-ghost small" data-act="writeoff" data-id="${b.batch_id}" title="Списать">${ic('trash-2')} Списать</button>`);
    return out.join('');
  }

  // ---------- Препараты ----------
  async function pageMedicines(el) {
    const rows = await call(() => API.get('/medicines'));
    if (!rows) return;
    el.innerHTML = header('Препараты', 'Справочник и остатки по всем партиям',
      can('admin') ? `<button class="btn" id="add">${ic('plus')} Препарат</button>` : '') +
      `<div class="card flush">
        <div class="toolbar"><label class="search">${ic('search')}<span class="sr-only">Поиск</span><input id="q" type="search" placeholder="Поиск по названию или МНН"></label><span class="grow"></span><span class="count" id="cnt"></span></div>
        <div class="table-wrap"><table><thead><tr><th>Препарат</th><th>МНН</th><th>Группа</th><th>Производитель</th><th>Отпуск</th><th>Хранение</th>
        <th class="num">Доступно</th><th class="num">Карантин</th><th class="num">Просрочено</th><th>Ближ. срок</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
    const draw = q => {
      const f = rows.filter(m => !q || (m.trade_name + ' ' + m.inn_name).toLowerCase().includes(q.toLowerCase()));
      document.getElementById('cnt').textContent = `${f.length} из ${rows.length}`;
      document.getElementById('tb').innerHTML = f.map(m => `<tr class="click" data-id="${m.medicine_id}" tabindex="0" title="Показать партии препарата">
        <td class="med-name"><b>${esc(m.trade_name)}</b><div class="sub">${esc(m.dosage_form)}${m.dosage ? ', ' + esc(m.dosage) : ''} №${m.pack_size}</div></td>
        <td>${esc(m.inn_name)}</td><td class="small">${esc(m.category)}</td><td class="small">${esc(m.manufacturer)}<div class="muted">${esc(m.country)}</div></td>
        <td>${m.is_prescription ? '<span class="badge b-warn">Rx · рецепт</span>' : '<span class="badge b-gray">без рецепта</span>'}</td>
        <td>${zoneBadge(m.required_zone_type)}</td>
        <td class="num"><b>${num(m.available)}</b></td><td class="num">${m.in_quarantine ? num(m.in_quarantine) : '<span class="muted">—</span>'}</td>
        <td class="num">${m.expired ? `<span class="danger-text">${num(m.expired)}</span>` : '<span class="muted">—</span>'}</td>
        <td class="nowrap">${m.nearest_expiry ? date(m.nearest_expiry) : '<span class="muted">—</span>'}</td><td>${ic('chevron-right', 'chev')}</td></tr>`).join('')
        || emptyRow(11, 'search-x', 'Ничего не найдено', 'Попробуйте изменить запрос');
      document.querySelectorAll('#tb tr[data-id]').forEach(tr => {
        const go = () => { location.hash = '#/batches?medicine=' + tr.dataset.id; };
        tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); };
      });
    };
    draw('');
    document.getElementById('q').oninput = e => draw(e.target.value);
    const add = document.getElementById('add');
    if (add) add.onclick = () => medicineForm(() => route());
  }

  const req = '<span class="req" aria-hidden="true">*</span>';
  const formFoot = (label, cls = '', icon = 'check') => `<div class="modal-foot"><button type="button" class="btn ghost" data-close>Отмена</button><button class="btn ${cls}" data-submit>${ic(icon)} ${label}</button></div>`;
  const onSubmit = (box, fn) => {
    box.querySelector('#f').onsubmit = async e => { e.preventDefault(); await busy(box.querySelector('[data-submit]'), () => fn(e.target)); };
  };

  function medicineForm(done) {
    const m = state.meta;
    const box = openModal('Новый препарат', `
      <form id="f">
        <div class="form-grid">
          <div class="field"><label>Торговое наименование ${req}</label><input name="trade_name" required></div>
          <div class="field"><label>МНН ${req}</label><input name="inn_name" required></div>
          <div class="field"><label>Лекарственная форма ${req}</label><input name="dosage_form" required placeholder="таблетки"></div>
          <div class="field"><label>Дозировка</label><input name="dosage" placeholder="500 мг"></div>
          <div class="field"><label>Единиц в упаковке ${req}</label><input name="pack_size" type="number" min="1" value="20" required></div>
          <div class="field"><label>Условия хранения</label><select name="required_zone_type">${['общая', 'прохладная', 'холодильная', 'сейфовая'].map(z => `<option>${z}</option>`).join('')}</select></div>
          <div class="field"><label>Фармакологическая группа</label><select name="category_id">${options(m.categories, 'category_id', x => x.name)}</select></div>
          <div class="field"><label>Производитель</label><select name="manufacturer_id">${options(m.manufacturers, 'manufacturer_id', x => `${x.name} (${x.country})`)}</select></div>
        </div>
        <label class="check"><input type="checkbox" name="is_prescription"> Отпуск по рецепту</label>
        ${formFoot('Сохранить')}
      </form>`, 'narrow', 'pill');
    onSubmit(box, async form => {
      const fd = Object.fromEntries(new FormData(form));
      fd.is_prescription = !!fd.is_prescription;
      if (await call(() => API.post('/medicines', fd))) { closeModal(); toast('Препарат добавлен'); done(); }
    });
  }

  // ---------- Партии ----------
  async function pageBatches(el) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    let tab = params.get('status') || 'all';
    const medFilter = params.get('medicine');
    const all = await call(() => API.get('/batches' + (medFilter ? '?medicine_id=' + medFilter : '')));
    if (!all) return;
    const med = medFilter && state.meta && all[0];
    const tabs = [['all', 'Все с остатком', 'layers'], ['годна', 'Годные', 'circle-check'], ['карантин', 'Карантин', 'shield-alert'], ['заблокирована', 'Заблокированные', 'ban'], ['expired', 'Просроченные', 'calendar-x-2'], ['empty', 'Израсходованные', 'archive']];
    const match = k => b => k === 'all' ? b.quantity > 0 : k === 'expired' ? b.quantity > 0 && b.days_left <= 0 : k === 'empty' ? b.quantity === 0 : b.status === k && b.quantity > 0;
    el.innerHTML = header('Партии', medFilter && med ? `Препарат: <b>${esc(med.trade_name)}</b> · <a href="#/batches">показать все партии</a>` : 'Каждая серия препарата учитывается отдельно') +
      `<div class="hint">${ic('info')}<div>Новая партия попадает в <b>карантин</b>. Провизор проверяет её и допускает к отгрузке — тогда партия автоматически переносится в зону с нужным режимом хранения.</div></div>
      <div class="tabs" role="tablist">${tabs.map(([k, t, i]) => `<button role="tab" data-tab="${k}" class="${k === tab ? 'active' : ''}">${ic(i)}${t}<span class="n">${all.filter(match(k)).length}</span></button>`).join('')}</div>
      <div class="card" id="list"></div>`;
    const draw = () => {
      document.getElementById('list').innerHTML = batchTable(all.filter(match(tab)), true);
      document.querySelectorAll('[data-act]').forEach(btn => btn.onclick = () => batchAction(btn.dataset.act, Number(btn.dataset.id), all, btn));
      el.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
    };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    draw();
  }

  async function batchAction(act, id, list, btn) {
    const b = list.find(x => x.batch_id === id);
    if (act === 'approve' || act === 'block') {
      if (act === 'block' && !await confirmDialog('Заблокировать партию?', `Партия <b>${esc(b.trade_name)}</b>, серия <span class="code">${esc(b.series_no)}</span> не будет доступна для отгрузки.`, 'Заблокировать', true)) return;
      const status = act === 'approve' ? 'годна' : 'заблокирована';
      if (await busy(btn, () => call(() => API.patch(`/batches/${id}/status`, { status })))) {
        toast(act === 'approve' ? `Партия ${b.series_no} допущена и перенесена в зону «${b.required_zone_type}»` : `Партия ${b.series_no} заблокирована`);
        route();
      }
    } else if (act === 'writeoff') writeOffForm(b, () => route());
  }

  function writeOffForm(batch, done, batches) {
    const box = openModal('Акт списания', `
      <form id="f">
        ${batch ? `<div class="summary-box"><span class="hi t-red" style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center">${ic('package-x')}</span><div><b>${esc(batch.trade_name)}</b> ${esc(batch.dosage || '')}<div class="small muted">Серия <span class="code">${esc(batch.series_no)}</span> · остаток ${num(batch.quantity)} уп. · до ${date(batch.expiry_date)}</div></div></div><input type="hidden" name="batch_id" value="${batch.batch_id}">`
        : `<div class="field"><label>Партия ${req}</label><select name="batch_id" required>${batches.map(b => `<option value="${b.batch_id}">${esc(b.trade_name)} ${esc(b.dosage || '')} — серия ${esc(b.series_no)}, до ${date(b.expiry_date)}, ост. ${b.quantity}${b.days_left <= 0 ? ' (просрочено)' : ''}</option>`).join('')}</select></div>`}
        <div class="form-grid">
          <div class="field"><label>Количество, уп. ${req}</label><input name="quantity" type="number" min="1" ${batch ? `max="${batch.quantity}" value="${batch.days_left <= 0 ? batch.quantity : 1}"` : 'value="1"'} required></div>
          <div class="field"><label>Причина</label><select name="reason">${['истёк срок', 'брак', 'бой', 'изъятие'].map(r => `<option ${batch && batch.days_left <= 0 && r === 'истёк срок' ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
        </div>
        <div class="hint warn">${ic('triangle-alert')}<div>Списание необратимо: остаток партии уменьшится, убыток попадёт в отчёт по закупочной цене.</div></div>
        ${formFoot('Списать', 'danger', 'trash-2')}
      </form>`, 'narrow', 'trash-2', 'red');
    onSubmit(box, async form => {
      if (await call(() => API.post('/write-offs', Object.fromEntries(new FormData(form))))) { closeModal(); toast('Акт списания оформлен'); done(); }
    });
  }

  // ---------- Приход ----------
  const itemsTable = items => `<table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>
    ${items.map(i => `<tr><td>${esc(i.trade_name)} <span class="muted">${esc(i.dosage || '')}</span></td><td><span class="code">${esc(i.series_no)}</span></td><td>${date(i.expiry_date)}</td><td class="num">${i.quantity}</td><td class="num">${money(i.price)}</td><td class="num"><b>${money(i.price * i.quantity)}</b></td></tr>`).join('')}</tbody></table>`;

  async function pageReceipts(el) {
    const rows = await call(() => API.get('/receipts'));
    if (!rows) return;
    el.innerHTML = header('Приход товара', 'Приходные накладные от поставщиков · нажмите на строку, чтобы раскрыть состав', can('admin', 'storekeeper') ? `<button class="btn" id="add">${ic('plus')} Новый приход</button>` : '') +
      `<div class="card flush table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Накладная</th><th>Поставщик</th><th>Принял</th><th class="num">Строк</th><th class="num">Сумма</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="click" data-id="${r.receipt_id}" tabindex="0" aria-expanded="false"><td class="nowrap">${ic('chevron-right', 'chev')} ${r.receipt_id}</td><td class="nowrap">${dateTime(r.receipt_date)}</td><td><span class="code">${esc(r.invoice_no)}</span></td>
        <td><b>${esc(r.supplier)}</b></td><td class="small">${esc(r.employee)}</td><td class="num">${r.line_count}</td><td class="num"><b>${money(r.total)}</b></td></tr>`).join('') || emptyRow(7, 'package-open', 'Приходов пока нет')}</tbody></table></div>`;
    expandable(el, '/receipts/', itemsTable, 7);
    const add = document.getElementById('add');
    if (add) add.onclick = receiptForm;
  }

  function expandable(el, path, render, cols) {
    el.querySelectorAll('tr.click').forEach(tr => {
      const toggle = async () => {
        const next = tr.nextElementSibling;
        if (next && next.classList.contains('detail')) { next.remove(); tr.classList.remove('open'); tr.setAttribute('aria-expanded', 'false'); return; }
        const items = await call(() => API.get(path + tr.dataset.id));
        if (!items) return;
        tr.classList.add('open'); tr.setAttribute('aria-expanded', 'true');
        tr.insertAdjacentHTML('afterend', `<tr class="detail"><td colspan="${cols}">${render(items)}</td></tr>`);
      };
      tr.onclick = toggle;
      tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
  }

  function receiptForm() {
    const m = state.meta;
    let meds = [];
    const box = openModal('Новый приход', `
      <form id="f">
        <div class="form-grid wide">
          <div class="field"><label>Поставщик</label><select name="supplier_id">${options(m.suppliers, 'supplier_id', x => x.name)}</select></div>
          <div class="field"><label>Номер накладной ${req}</label><input name="invoice_no" required placeholder="ФД-25/1234"></div>
        </div>
        <div class="section-title">${ic('list')} Позиции накладной</div>
        <div class="lines" id="lines"><div class="sk" style="height:76px"></div></div>
        <div class="row" style="margin-bottom:16px"><button type="button" class="btn soft small" id="addLine">${ic('plus')} Добавить строку</button><span class="grow"></span><span class="sum" id="sum"></span></div>
        <div class="hint">${ic('shield-alert')}<div>После сохранения новые партии получат статус «карантин» и будут размещены в зоне карантина до проверки провизором.</div></div>
        ${formFoot('Провести приход')}
      </form>`, '', 'package-plus');
    const lines = box.querySelector('#lines');
    const addLine = () => {
      const i = lines.querySelectorAll('.line').length;
      lines.insertAdjacentHTML('beforeend', `<div class="line rec">
        <div class="field"><label>Препарат</label><select data-k="medicine_id">${meds.map(x => `<option value="${x.medicine_id}">${esc(x.trade_name)} ${esc(x.dosage || '')}</option>`).join('')}</select></div>
        <div class="field"><label>Серия</label><input data-k="series_no" required placeholder="AB2601"></div>
        <div class="field"><label>Произведена</label><input data-k="manufacture_date" type="date" required value="${isoShift(-30)}"></div>
        <div class="field"><label>Годна до</label><input data-k="expiry_date" type="date" required value="${isoShift(700)}"></div>
        <div class="field"><label>Цена, сум</label><input data-k="price" type="number" min="0" step="100" required value="10000"></div>
        <div class="field"><label>Кол-во</label><input data-k="quantity" type="number" min="1" required value="100"></div>
        <button type="button" class="rm" data-rm title="Удалить строку" aria-label="Удалить строку" ${i === 0 ? 'hidden' : ''}>${ic('x')}</button></div>`);
      recalc();
    };
    const collect = () => [...lines.querySelectorAll('.line')].map(l => Object.fromEntries([...l.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
    const recalc = () => { box.querySelector('#sum').innerHTML = 'Итого: <b>' + money(collect().reduce((s, x) => s + Number(x.price) * Number(x.quantity), 0)) + '</b>'; };
    lines.addEventListener('input', recalc);
    lines.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('.line').remove(); recalc(); } });
    box.querySelector('#addLine').onclick = addLine;
    call(() => API.get('/medicines')).then(r => { meds = r || []; lines.innerHTML = ''; addLine(); });
    onSubmit(box, async f => {
      const res = await call(() => API.post('/receipts', { supplier_id: f.supplier_id.value, invoice_no: f.invoice_no.value.trim(), items: collect() }));
      if (res) { closeModal(); toast(`Приход №${res.id} проведён, партии в карантине`); route(); }
    });
  }

  // ---------- Отгрузка ----------
  async function pageShipments(el) {
    const rows = await call(() => API.get('/shipments'));
    if (!rows) return;
    el.innerHTML = header('Отгрузка в аптеки', 'Расходные накладные · партии подбираются автоматически по принципу FEFO', can('admin', 'storekeeper') ? `<button class="btn" id="add">${ic('plus')} Новая отгрузка</button>` : '') +
      `<div class="card flush table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Аптека</th><th>Оформил</th><th>Статус</th><th class="num">Строк</th><th class="num">Сумма</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="click" data-id="${r.shipment_id}" tabindex="0" aria-expanded="false"><td class="nowrap">${ic('chevron-right', 'chev')} ${r.shipment_id}</td><td class="nowrap">${dateTime(r.shipment_date)}</td><td><b>${esc(r.pharmacy)}</b></td>
        <td class="small">${esc(r.employee)}</td><td><span class="badge b-ok">${esc(r.status)}</span></td><td class="num">${r.line_count}</td><td class="num"><b>${money(r.total)}</b></td></tr>`).join('') || emptyRow(7, 'truck', 'Отгрузок пока нет')}</tbody></table></div>`;
    expandable(el, '/shipments/', itemsTable, 7);
    const add = document.getElementById('add');
    if (add) add.onclick = shipmentForm;
  }

  function shipmentForm() {
    const m = state.meta;
    let meds = [], plan = null;
    const box = openModal('Новая отгрузка', `
      <form id="f">
        <div class="field"><label>Аптека-получатель</label><select name="pharmacy_id">${options(m.pharmacies, 'pharmacy_id', x => `${x.name} — ${x.address}`)}</select></div>
        <div class="section-title">${ic('list')} Что отгрузить</div>
        <div class="lines" id="lines"><div class="sk" style="height:76px"></div></div>
        <div class="row" style="margin-bottom:12px"><button type="button" class="btn soft small" id="addLine">${ic('plus')} Добавить строку</button><span class="grow"></span><button type="button" class="btn ghost" id="preview">${ic('wand-sparkles')} Подобрать партии (FEFO)</button></div>
        <div class="plan" id="plan"></div>
        <div class="modal-foot"><span class="small muted grow" id="planHint">${ic('info', 'i-sm')} Сначала подберите партии, затем подтвердите отгрузку</span><button type="button" class="btn ghost" data-close>Отмена</button><button class="btn" id="go" data-submit disabled>${ic('truck')} Отгрузить</button></div>
      </form>`, '', 'truck');
    const lines = box.querySelector('#lines'), go = box.querySelector('#go'), planEl = box.querySelector('#plan'), planHint = box.querySelector('#planHint');
    const invalidate = () => { plan = null; go.disabled = true; planEl.innerHTML = ''; planHint.classList.remove('hidden'); };
    const addLine = () => {
      const n = lines.querySelectorAll('.line').length;
      lines.insertAdjacentHTML('beforeend', `<div class="line ship">
        <div class="field"><label>Препарат (доступно)</label><select data-k="medicine_id">${meds.filter(x => x.available > 0).map(x => `<option value="${x.medicine_id}">${esc(x.trade_name)} ${esc(x.dosage || '')} — ${x.available} уп.${x.is_prescription ? ' · Rx' : ''}</option>`).join('')}</select></div>
        <div class="field"><label>Количество, уп.</label><input data-k="quantity" type="number" min="1" value="10" required></div>
        <button type="button" class="rm" data-rm title="Удалить строку" aria-label="Удалить строку" ${n === 0 ? 'hidden' : ''}>${ic('x')}</button></div>`);
      invalidate();
    };
    const collect = () => [...lines.querySelectorAll('.line')].map(l => Object.fromEntries([...l.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
    lines.addEventListener('input', invalidate);
    lines.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('.line').remove(); invalidate(); } });
    box.querySelector('#addLine').onclick = addLine;
    box.querySelector('#preview').onclick = e => busy(e.currentTarget, async () => {
      const p = await call(() => API.post('/shipments/preview', { items: collect() }));
      if (!p) return invalidate();
      plan = p; go.disabled = false; planHint.classList.add('hidden');
      planEl.innerHTML = `<div class="card" style="background:var(--surface-2)">${cardHead('list-checks', 'Какие партии будут отгружены', '', 't-green')}
        <p class="small muted" style="margin:-6px 0 12px">Сначала берутся партии с ближайшим сроком годности. Партии в карантине, заблокированные и просроченные не используются.</p>
        <div class="table-wrap"><table style="background:#fff"><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>
        ${p.map(x => `<tr><td>${esc(x.trade_name)}</td><td><span class="code">${esc(x.series_no)}</span></td><td class="nowrap">${date(x.expiry_date)} ${expiryBadge(daysLeftOf(x.expiry_date))}</td><td class="num">${x.quantity}</td><td class="num">${money(x.price)}</td><td class="num">${money(x.price * x.quantity)}</td></tr>`).join('')}
        <tr class="total"><td colspan="5">Итого</td><td class="num">${money(p.reduce((s, x) => s + x.price * x.quantity, 0))}</td></tr></tbody></table></div></div>`;
      planEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    call(() => API.get('/medicines')).then(r => { meds = r || []; lines.innerHTML = ''; addLine(); });
    onSubmit(box, async f => {
      if (!plan) return;
      const res = await call(() => API.post('/shipments', { pharmacy_id: f.pharmacy_id.value, items: collect() }));
      if (res) { closeModal(); toast(`Отгрузка №${res.id} оформлена`); route(); }
    });
  }

  // ---------- Списание ----------
  async function pageWriteOffs(el) {
    const [rows, batches] = await Promise.all([call(() => API.get('/write-offs')), call(() => API.get('/batches?in_stock=1'))]);
    if (!rows || !batches) return;
    const expired = batches.filter(b => b.days_left <= 0);
    const totalLoss = rows.reduce((s, w) => s + Number(w.loss || 0), 0);
    el.innerHTML = header('Списание', 'Акты списания просроченных, бракованных и повреждённых препаратов', can('admin', 'pharmacist') ? `<button class="btn danger" id="add">${ic('plus')} Акт списания</button>` : '') +
      (expired.length ? `<div class="card callout-danger mb">${cardHead('calendar-x-2', `На складе есть просроченные партии · ${expired.length}`)}${batchTable(expired, true)}</div>` : '') +
      `<div class="card flush">${`<div class="toolbar">${ic('file-text')}<b>Журнал актов</b><span class="grow"></span><span class="count">Актов: ${rows.length} · убыток: <b>${money(totalLoss)}</b></span></div>`}
      <div class="table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Препарат</th><th>Серия</th><th>Причина</th><th class="num">Кол-во</th><th class="num">Убыток</th><th>Оформил</th></tr></thead>
      <tbody>${rows.map(w => `<tr><td>${w.write_off_id}</td><td class="nowrap">${date(w.write_off_date)}</td><td>${esc(w.trade_name)} <span class="muted">${esc(w.dosage || '')}</span></td><td><span class="code">${esc(w.series_no)}</span></td>
        <td><span class="badge ${w.reason === 'истёк срок' ? 'b-warn' : 'b-danger'}">${esc(w.reason)}</span></td><td class="num">${w.quantity}</td><td class="num"><b>${money(w.loss)}</b></td><td class="small">${esc(w.employee)}</td></tr>`).join('') || emptyRow(8, 'clipboard-check', 'Списаний нет', 'Акты списания появятся здесь')}</tbody></table></div></div>`;
    el.querySelectorAll('[data-act]').forEach(btn => btn.onclick = () => batchAction(btn.dataset.act, Number(btn.dataset.id), batches, btn));
    const add = document.getElementById('add');
    if (add) add.onclick = () => writeOffForm(null, () => route(), batches);
  }

  // ---------- Отчёты ----------
  async function pageReports(el) {
    let tab = 'expiring';
    const tabs = [['expiring', 'Истекающие сроки', 'hourglass'], ['series', 'Движение серии', 'scan-search'], ['pharmacy', 'Отгрузки по аптекам', 'store'], ['writeoffs', 'Списания по причинам', 'chart-pie']];
    el.innerHTML = header('Отчёты', 'Аналитика по запасам, отгрузкам и потерям') + `<div class="tabs" role="tablist">${tabs.map(([k, t, i]) => `<button role="tab" data-tab="${k}">${ic(i)}${t}</button>`).join('')}</div><div class="card" id="rep"></div>`;
    const rep = document.getElementById('rep');
    const period = `<div class="field"><label for="from">С</label><input type="date" id="from" value="${isoShift(-90)}"></div><div class="field"><label for="to">По</label><input type="date" id="to" value="${isoToday()}"></div><button class="btn" id="run">${ic('play')} Показать</button>`;
    const loading = () => { document.getElementById('out').innerHTML = '<div class="sk" style="height:160px"></div>'; };
    const bind = run => { const b = document.getElementById('run'); b.onclick = () => busy(b, run); rep.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') b.click(); }); loading(); run(); };
    const draw = async () => {
      el.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
      if (tab === 'expiring') {
        rep.innerHTML = `<div class="filters"><div class="field"><label for="days">Срок годности истекает в течение, дней</label><input type="number" id="days" value="90" min="1" style="width:240px"></div><button class="btn" id="run">${ic('play')} Показать</button></div><div id="out"></div>`;
        bind(async () => { const r = await call(() => API.get('/reports/expiring?days=' + document.getElementById('days').value)); if (r) document.getElementById('out').innerHTML = `<div class="stats" style="grid-template-columns:repeat(2,minmax(0,200px))"><div class="stat"><div class="small muted">Найдено партий</div><b>${r.length}</b></div><div class="stat"><div class="small muted">Упаковок</div><b>${num(r.reduce((s, b) => s + b.quantity, 0))}</b></div></div>` + batchTable(r, false); });
      } else if (tab === 'series') {
        rep.innerHTML = `<div class="filters"><div class="field"><label for="ser">Номер серии</label><div class="search">${ic('search')}<input id="ser" value="PR2405" class="mono" style="width:240px"></div></div><button class="btn" id="run">${ic('scan-search')} Найти</button></div>
          <div class="hint">${ic('info')}<div>Нужен при отзыве серии с рынка: откуда пришла партия и в какие аптеки ушла. Примеры: ${['PR2405', 'IB2402', 'OM2401', 'EN2403'].map(s => `<button type="button" class="btn link" data-ser="${s}">${s}</button>`).join(', ')}.</div></div><div id="out"></div>`;
        rep.querySelectorAll('[data-ser]').forEach(b => b.onclick = () => { document.getElementById('ser').value = b.dataset.ser; document.getElementById('run').click(); });
        bind(async () => {
          const r = await call(() => API.get('/reports/series?series=' + encodeURIComponent(document.getElementById('ser').value.trim())));
          if (!r) return;
          const out = document.getElementById('out');
          if (!r.batch) return out.innerHTML = emptyState('search-x', 'Серия не найдена', 'Проверьте номер серии');
          const b = r.batch;
          out.innerHTML = `<div class="stats">
              <div class="stat"><div class="small muted">Препарат</div><b>${esc(b.trade_name)} ${esc(b.dosage || '')}</b></div>
              <div class="stat"><div class="small muted">Годна до</div><b>${date(b.expiry_date)}</b> ${expiryBadge(b.days_left)}</div>
              <div class="stat"><div class="small muted">Статус</div>${statusBadge(b.status)}</div>
              <div class="stat"><div class="small muted">Остаток на складе</div><b>${num(b.quantity)} уп.</b></div></div>
            <div class="section-title">${ic('package-plus')} Поступило</div><div class="table-wrap"><table><thead><tr><th>Дата</th><th>Накладная</th><th>Поставщик</th><th class="num">Кол-во</th></tr></thead><tbody>${r.receipts.map(x => `<tr><td>${dateTime(x.date)}</td><td><span class="code">${esc(x.invoice_no)}</span></td><td>${esc(x.supplier)}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table></div>
            <div class="section-title">${ic('truck')} Отгружено в аптеки</div>${r.shipments.length ? `<div class="table-wrap"><table><thead><tr><th>Дата</th><th>Отгрузка</th><th>Аптека</th><th>Телефон</th><th class="num">Кол-во</th></tr></thead><tbody>${r.shipments.map(x => `<tr><td>${dateTime(x.date)}</td><td>№${x.shipment_id}</td><td><b>${esc(x.pharmacy)}</b></td><td class="nowrap">${esc(x.phone || '')}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table></div>` : emptyState('truck', 'Не отгружалась')}
            ${r.writeOffs.length ? `<div class="section-title">${ic('trash-2')} Списано</div><div class="table-wrap"><table><thead><tr><th>Дата</th><th>Причина</th><th class="num">Кол-во</th></tr></thead><tbody>${r.writeOffs.map(x => `<tr><td>${date(x.date)}</td><td>${esc(x.reason)}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
        });
      } else if (tab === 'pharmacy') {
        rep.innerHTML = `<div class="filters">${period}</div><div id="out"></div>`;
        bind(async () => {
          const r = await call(() => API.get(`/reports/by-pharmacy?from=${document.getElementById('from').value}&to=${document.getElementById('to').value}`));
          if (r) document.getElementById('out').innerHTML = r.length ? `<div class="table-wrap"><table><thead><tr><th>Аптека</th><th class="num">Отгрузок</th><th class="num">Упаковок</th><th class="num">Сумма</th></tr></thead><tbody>${r.map(x => `<tr><td><b>${esc(x.name)}</b></td><td class="num">${x.shipments}</td><td class="num">${num(x.units)}</td><td class="num">${money(x.total)}</td></tr>`).join('')}
            <tr class="total"><td>Итого</td><td class="num">${r.reduce((s, x) => s + x.shipments, 0)}</td><td class="num">${num(r.reduce((s, x) => s + Number(x.units), 0))}</td><td class="num">${money(r.reduce((s, x) => s + Number(x.total), 0))}</td></tr></tbody></table></div>` : emptyState('calendar-search', 'За период отгрузок нет', 'Выберите другой период');
        });
      } else {
        rep.innerHTML = `<div class="filters">${period}</div><div id="out"></div>`;
        document.getElementById('from').value = isoShift(-365);
        bind(async () => {
          const r = await call(() => API.get(`/reports/write-offs?from=${document.getElementById('from').value}&to=${document.getElementById('to').value}`));
          if (r) document.getElementById('out').innerHTML = r.length ? `<div class="table-wrap"><table><thead><tr><th>Причина</th><th class="num">Актов</th><th class="num">Упаковок</th><th class="num">Убыток по закупочной цене</th></tr></thead><tbody>${r.map(x => `<tr><td><span class="badge ${x.reason === 'истёк срок' ? 'b-warn' : 'b-danger'}">${esc(x.reason)}</span></td><td class="num">${x.acts}</td><td class="num">${num(x.units)}</td><td class="num">${money(x.loss)}</td></tr>`).join('')}
            <tr class="total"><td>Итого</td><td></td><td class="num">${num(r.reduce((s, x) => s + Number(x.units), 0))}</td><td class="num">${money(r.reduce((s, x) => s + Number(x.loss), 0))}</td></tr></tbody></table></div>` : emptyState('calendar-search', 'За период списаний нет', 'Выберите другой период');
        });
      }
    };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    draw();
  }

  // ---------- Справочники ----------
  async function pageDirectory(el) {
    state.meta = await call(() => API.get('/meta'));
    const m = state.meta;
    if (!m) return;
    let tab = pageDirectory.tab || 'pharmacies';
    const tabs = [['pharmacies', 'Аптеки', 'store'], ['suppliers', 'Поставщики', 'building-2'], ['zones', 'Зоны хранения', 'thermometer'], ['categories', 'Группы', 'tags'], ['manufacturers', 'Производители', 'factory'], ['employees', 'Сотрудники', 'users']];
    el.innerHTML = header('Справочники', 'Нормативно-справочная информация системы') + `<div class="tabs" role="tablist">${tabs.map(([k, t, i]) => `<button role="tab" data-tab="${k}">${ic(i)}${t}<span class="n">${m[k].length}</span></button>`).join('')}</div><div class="card flush" id="dir"></div>`;
    const T = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const draw = () => {
      pageDirectory.tab = tab;
      el.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
      const d = document.getElementById('dir');
      const cur = tabs.find(x => x[0] === tab);
      const bar = (label) => `<div class="toolbar">${ic(cur[2])}<b>${cur[1]}</b><span class="count">· ${m[tab].length}</span><span class="grow"></span>${label && can('admin') ? `<button class="btn small" id="add">${ic('plus')} ${label}</button>` : ''}</div>`;
      if (tab === 'pharmacies') d.innerHTML = bar('Аптека') + T(['Название', 'Адрес', 'Телефон', 'Лицензия'], m.pharmacies.map(x => [`<b>${esc(x.name)}</b>`, `<span class="muted">${ic('map-pin', 'i-sm')}</span> ${esc(x.address)}`, `<span class="nowrap">${esc(x.phone || '')}</span>`, `<span class="code">${esc(x.license_no)}</span>`]));
      if (tab === 'suppliers') d.innerHTML = bar('Поставщик') + T(['Название', 'ИНН', 'Лицензия', 'Телефон', 'Адрес'], m.suppliers.map(x => [`<b>${esc(x.name)}</b>`, `<span class="code">${esc(x.inn)}</span>`, esc(x.license_no), `<span class="nowrap">${esc(x.phone || '')}</span>`, esc(x.address || '')]));
      if (tab === 'zones') d.innerHTML = bar() + T(['Код', 'Тип', 'Температура'], m.zones.map(x => [`<span class="code">${esc(x.code)}</span>`, zoneBadge(x.zone_type), `<span class="nowrap">от ${x.temp_min} до ${x.temp_max} °C</span>`]));
      if (tab === 'categories') d.innerHTML = bar() + T(['Группа', 'Описание'], m.categories.map(x => [`<b>${esc(x.name)}</b>`, `<span class="muted">${esc(x.description || '')}</span>`]));
      if (tab === 'manufacturers') d.innerHTML = bar() + T(['Производитель', 'Страна'], m.manufacturers.map(x => [`<b>${esc(x.name)}</b>`, esc(x.country)]));
      if (tab === 'employees') d.innerHTML = bar() + T(['Ф.И.О.', 'Должность', 'Логин', 'Роль'], m.employees.map(x => [`<div class="row" style="gap:10px;flex-wrap:nowrap"><span class="avatar" style="width:32px;height:32px;font-size:12px">${esc(initials(x.full_name))}</span><b>${esc(x.full_name)}</b></div>`, esc(x.position), `<span class="code">${esc(x.login)}</span>`, `<span class="badge ${{ admin: 'b-ok', pharmacist: 'b-info', storekeeper: 'b-warn' }[x.role] || 'b-gray'}">${ROLE_NAMES[x.role]}</span>`]));
      const add = document.getElementById('add');
      if (add) add.onclick = () => dirForm(tab, () => pageDirectory(el));
    };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    draw();
  }

  function dirForm(kind, done) {
    const ph = kind === 'pharmacies';
    const box = openModal(ph ? 'Новая аптека' : 'Новый поставщик', `<form id="f">
      <div class="field"><label>Название ${req}</label><input name="name" required></div>
      ${ph ? '' : `<div class="field"><label>ИНН ${req}</label><input name="inn" pattern="\\d{9}" inputmode="numeric" maxlength="9" required><span class="help">9 цифр</span></div>`}
      <div class="form-grid">
        <div class="field"><label>Номер лицензии ${req}</label><input name="license_no" required></div>
        <div class="field"><label>Телефон</label><input name="phone" type="tel" placeholder="+998 71 000-00-00"></div>
      </div>
      <div class="field"><label>Адрес ${ph ? req : ''}</label><input name="address" ${ph ? 'required' : ''}></div>
      ${formFoot('Сохранить')}</form>`, 'narrow', ph ? 'store' : 'building-2');
    onSubmit(box, async form => {
      if (await call(() => API.post('/' + kind, Object.fromEntries(new FormData(form))))) { closeModal(); toast('Сохранено'); state.meta = null; done(); }
    });
  }

  // ---------- Запуск ----------
  async function startApp() {
    renderLayout();
    state.meta = null;
    await route();
  }

  (async function boot() {
    await API.init();
    try { state.user = JSON.parse(localStorage.getItem('pw-user')); } catch { state.user = null; }
    if (state.user && localStorage.getItem(API.TOKEN_KEY)) {
      // проверяем, что токен ещё действует
      try { await API.get('/meta'); await startApp(); return; } catch { /* нет */ }
    }
    state.user = null;
    renderLogin();
  })();
})();
