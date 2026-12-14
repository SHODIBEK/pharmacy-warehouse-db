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
  const dateTime = s => s ? `${date(s)} ${s.slice(11, 16)}` : '—';
  const isoToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const isoShift = n => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const ROLE_NAMES = { admin: 'Администратор', pharmacist: 'Провизор', storekeeper: 'Кладовщик' };
  const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
  const can = (...roles) => state.user && roles.includes(state.user.role);

  function toast(msg, isErr) {
    $toast.textContent = msg;
    $toast.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => $toast.classList.add('hidden'), 3500);
  }
  function openModal(title, html, narrow) {
    $modal.innerHTML = `<div class="modal-box ${narrow ? 'narrow' : ''}"><div class="modal-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Закрыть">×</button></div>${html}</div>`;
    $modal.classList.remove('hidden');
    return $modal.querySelector('.modal-box');
  }
  const closeModal = () => { $modal.classList.add('hidden'); $modal.innerHTML = ''; };
  $modal.addEventListener('click', e => { if (e.target === $modal || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  function expiryBadge(daysLeft) {
    if (daysLeft <= 0) return `<span class="badge b-danger">просрочено</span>`;
    if (daysLeft <= 30) return `<span class="badge b-warn">${daysLeft} дн.</span>`;
    if (daysLeft <= 90) return `<span class="badge b-info">${daysLeft} дн.</span>`;
    return `<span class="badge b-gray">${daysLeft} дн.</span>`;
  }
  const statusBadge = s => `<span class="badge ${{ 'годна': 'b-ok', 'карантин': 'b-info', 'заблокирована': 'b-danger' }[s] || 'b-gray'}">${esc(s)}</span>`;
  const zoneBadge = z => `<span class="badge ${{ 'холодильная': 'b-info', 'сейфовая': 'b-danger', 'прохладная': 'b-ok', 'карантин': 'b-warn' }[z] || 'b-gray'}">${esc(z)}</span>`;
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
  function renderLogin() {
    const demo = API.mode === 'demo';
    $app.innerHTML = `
      <div class="login">
        <div class="login-side">
          <div class="logo"><span class="logo-mark">+</span> Аптечный склад</div>
          <div>
            <h1>Система управления аптечным складом</h1>
            <p>Учёт препаратов и партий, приёмка через карантин, отгрузка в аптеки по принципу FEFO, контроль сроков годности и списания.</p>
          </div>
          <p class="small">Самостоятельная работа по дисциплине «Базы данных», тема №19. MySQL · Node.js · Express</p>
        </div>
        <div class="login-main">
          <form class="login-card" id="loginForm">
            <h2>Вход в систему</h2>
            <p class="muted" style="margin:0 0 22px">${demo ? 'Демо-режим: данные хранятся в вашем браузере.' : 'Подключено к базе MySQL.'}</p>
            <div class="field"><label for="login">Логин</label><input id="login" name="login" autocomplete="username" required></div>
            <div class="field"><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>
            <button class="btn" style="width:100%">Войти</button>
            <p class="form-error hidden" id="loginErr"></p>
            <div class="demo-users">
              <span class="muted small">Тестовые пользователи (нажмите, чтобы подставить):</span>
              ${[['admin', 'admin123', 'Администратор', 'всё, включая справочники'], ['pharmacist', 'pharm123', 'Провизор', 'карантин, списания'], ['storekeeper', 'store123', 'Кладовщик', 'приход и отгрузка']]
                .map(([l, p, r, d]) => `<button type="button" class="demo-user" data-l="${l}" data-p="${p}"><div><b>${r}</b><span>${d}</span></div><span class="mono">${l} / ${p}</span></button>`).join('')}
            </div>
          </form>
        </div>
      </div>`;
    const f = document.getElementById('loginForm');
    f.querySelectorAll('.demo-user').forEach(b => b.onclick = () => { f.login.value = b.dataset.l; f.password.value = b.dataset.p; });
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        const res = await API.post('/auth/login', { login: f.login.value.trim(), password: f.password.value });
        localStorage.setItem(API.TOKEN_KEY, res.token);
        localStorage.setItem('pw-user', JSON.stringify(res.user));
        state.user = res.user;
        location.hash = '#/';
        await startApp();
      } catch (err) {
        const el = document.getElementById('loginErr');
        el.textContent = err.message; el.classList.remove('hidden');
      }
    };
  }

  function logout() {
    localStorage.removeItem(API.TOKEN_KEY);
    localStorage.removeItem('pw-user');
    state.user = null;
    renderLogin();
  }

  // ---------- Каркас ----------
  const PAGES = [
    ['#/', '▦', 'Обзор', pageDashboard],
    ['#/medicines', '✚', 'Препараты', pageMedicines],
    ['#/batches', '▤', 'Партии', pageBatches],
    ['#/receipts', '↓', 'Приход', pageReceipts],
    ['#/shipments', '↑', 'Отгрузка', pageShipments],
    ['#/write-offs', '✕', 'Списание', pageWriteOffs],
    ['#/reports', '▥', 'Отчёты', pageReports],
    ['#/directory', '☰', 'Справочники', pageDirectory],
  ];

  function renderLayout() {
    $app.innerHTML = `
      <div class="layout">
        <aside class="sidebar">
          <div class="logo"><span class="logo-mark">+</span> Аптечный склад</div>
          <nav class="nav">${PAGES.map(([h, i, t]) => `<a href="${h}" data-h="${h}"><span class="ico">${i}</span>${t}</a>`).join('')}</nav>
          <div class="sidebar-foot">
            <b>${esc(state.user.name)}</b>${esc(ROLE_NAMES[state.user.role])}
            <div style="margin-top:10px"><button class="btn ghost small" id="logout" style="color:#DCEFE7;border-color:#2C5751">Выйти</button></div>
          </div>
        </aside>
        <main class="main"><div id="page"></div></main>
      </div>`;
    document.getElementById('logout').onclick = logout;
  }

  function header(title, sub, actions = '') {
    const demo = API.mode === 'demo';
    return `<div class="topbar"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      <div class="row">${actions}<span class="mode ${demo ? 'demo' : ''}" title="${demo ? 'Данные хранятся в localStorage браузера' : 'Данные хранятся в MySQL'}">${demo ? '● Демо-режим' : '● MySQL'}</span>
      ${demo ? '<button class="btn ghost small" id="resetDemo">Сбросить демо-данные</button>' : ''}</div></div>`;
  }

  async function route() {
    if (!state.user) return;
    const hash = location.hash.split('?')[0] || '#/';
    const page = PAGES.find(p => p[0] === hash) || PAGES[0];
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.dataset.h === page[0]));
    const el = document.getElementById('page');
    el.innerHTML = '<div class="muted">Загрузка…</div>';
    if (!state.meta) state.meta = await call(() => API.get('/meta'));
    if (!state.meta) return;
    await page[3](el);
    const r = document.getElementById('resetDemo');
    if (r) r.onclick = () => { if (confirm('Вернуть демо-данные к исходному состоянию?')) { API.resetDemo(); state.meta = null; route(); toast('Демо-данные сброшены'); } };
  }
  window.addEventListener('hashchange', route);

  const options = (list, val, label, selected) => list.map(x => `<option value="${x[val]}" ${String(x[val]) === String(selected) ? 'selected' : ''}>${esc(label(x))}</option>`).join('');

  // ---------- Обзор ----------
  async function pageDashboard(el) {
    const [d, expiring] = await Promise.all([call(() => API.get('/dashboard')), call(() => API.get('/reports/expiring?days=30'))]);
    if (!d) return;
    const t = d.totals, max = Math.max(1, ...d.byPharmacy.map(x => x.total));
    el.innerHTML = header('Обзор склада', `Сегодня ${date(isoToday())}`) + `
      <div class="grid g4" style="margin-bottom:16px">
        <div class="card kpi"><div class="label">Препаратов в справочнике</div><div class="value">${num(t.medicines)}</div></div>
        <div class="card kpi"><div class="label">Партий с остатком</div><div class="value">${num(t.batches)}</div></div>
        <div class="card kpi"><div class="label">Упаковок доступно к отгрузке</div><div class="value">${num(t.units)}</div></div>
        <div class="card kpi"><div class="label">Стоимость запаса (закуп.)</div><div class="value" style="font-size:22px">${money(t.stock_value)}</div></div>
      </div>
      <div class="grid g3" style="margin-bottom:16px">
        <a class="alert info" href="#/batches?status=карантин"><b>${t.quarantine}</b><span>${plural(t.quarantine, 'партия', 'партии', 'партий')} в карантине<br><span class="small muted">ждут входного контроля</span></span></a>
        <a class="alert warn" href="#/reports"><b>${t.expiring}</b><span>${plural(t.expiring, 'партия истекает', 'партии истекают', 'партий истекают')} в течение 30 дней<br><span class="small muted">отгрузить в первую очередь</span></span></a>
        <a class="alert danger" href="#/write-offs"><b>${t.expired}</b><span>${plural(t.expired, 'партия', 'партии', 'партий')} с истёкшим сроком<br><span class="small muted">нужно оформить списание</span></span></a>
      </div>
      <div class="grid g2">
        <div class="card"><h3>Истекают в ближайшие 30 дней</h3>${batchTable(expiring || [], false)}</div>
        <div class="card"><h3>Отгрузки по аптекам за 90 дней</h3>
          ${d.byPharmacy.length ? d.byPharmacy.map(x => `<div class="bar"><span>${esc(x.name.replace('Аптека ', ''))}</span><div class="bar-track"><div class="bar-fill" style="width:${(x.total / max * 100).toFixed(1)}%"></div></div><span class="num small">${money(x.total)}</span></div>`).join('') : '<div class="empty">Нет отгрузок</div>'}
        </div>
      </div>`;
  }

  function batchTable(rows, actions) {
    if (!rows.length) return '<div class="empty">Нет данных</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th>Осталось</th><th class="num">Остаток, уп.</th><th>Зона</th><th>Статус</th>${actions ? '<th></th>' : ''}</tr></thead><tbody>
      ${rows.map(b => `<tr>
        <td><b>${esc(b.trade_name)}</b> <span class="muted">${esc(b.dosage || '')}</span></td>
        <td class="mono">${esc(b.series_no)}</td><td class="nowrap">${date(b.expiry_date)}</td><td>${expiryBadge(b.days_left)}</td>
        <td class="num">${num(b.quantity)}</td><td><span class="mono">${esc(b.zone_code)}</span> ${zoneBadge(b.zone_type)}</td><td>${statusBadge(b.status)}</td>
        ${actions ? `<td class="nowrap">${batchActions(b)}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>`;
  }
  function batchActions(b) {
    const out = [];
    if (can('admin', 'pharmacist') && b.status === 'карантин') {
      if (b.days_left > 0) out.push(`<button class="btn small" data-act="approve" data-id="${b.batch_id}">Допустить</button>`);
      out.push(`<button class="btn ghost small" data-act="block" data-id="${b.batch_id}">Заблокировать</button>`);
    }
    if (can('admin', 'pharmacist') && b.quantity > 0) out.push(`<button class="btn ghost small" data-act="writeoff" data-id="${b.batch_id}">Списать</button>`);
    return out.join(' ');
  }

  // ---------- Препараты ----------
  async function pageMedicines(el) {
    const rows = await call(() => API.get('/medicines'));
    if (!rows) return;
    el.innerHTML = header('Препараты', 'Справочник и остатки по всем партиям',
      `<input class="search" id="q" placeholder="Поиск по названию или МНН">${can('admin') ? '<button class="btn" id="add">+ Препарат</button>' : ''}`) +
      `<div class="card table-wrap"><table><thead><tr><th>Препарат</th><th>МНН</th><th>Группа</th><th>Производитель</th><th>Отпуск</th><th>Хранение</th>
        <th class="num">Доступно</th><th class="num">Карантин</th><th class="num">Просрочено</th><th>Ближайший срок</th></tr></thead><tbody id="tb"></tbody></table></div>`;
    const draw = q => {
      const f = rows.filter(m => !q || (m.trade_name + ' ' + m.inn_name).toLowerCase().includes(q.toLowerCase()));
      document.getElementById('tb').innerHTML = f.map(m => `<tr class="click" data-id="${m.medicine_id}">
        <td><b>${esc(m.trade_name)}</b><div class="small muted">${esc(m.dosage_form)}${m.dosage ? ', ' + esc(m.dosage) : ''} №${m.pack_size}</div></td>
        <td>${esc(m.inn_name)}</td><td class="small">${esc(m.category)}</td><td class="small">${esc(m.manufacturer)}<div class="muted">${esc(m.country)}</div></td>
        <td>${m.is_prescription ? '<span class="badge b-warn">по рецепту</span>' : '<span class="badge b-gray">без рецепта</span>'}</td>
        <td>${zoneBadge(m.required_zone_type)}</td>
        <td class="num"><b>${num(m.available)}</b></td><td class="num">${m.in_quarantine ? num(m.in_quarantine) : '—'}</td>
        <td class="num">${m.expired ? `<span style="color:var(--danger)">${num(m.expired)}</span>` : '—'}</td>
        <td class="nowrap">${m.nearest_expiry ? date(m.nearest_expiry) : '—'}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">Ничего не найдено</td></tr>';
      document.querySelectorAll('#tb tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/batches?medicine=' + tr.dataset.id; });
    };
    draw('');
    document.getElementById('q').oninput = e => draw(e.target.value);
    const add = document.getElementById('add');
    if (add) add.onclick = () => medicineForm(() => route());
  }

  function medicineForm(done) {
    const m = state.meta;
    const box = openModal('Новый препарат', `
      <form id="f">
        <div class="grid g2" style="grid-template-columns:1fr 1fr;gap:0 16px">
          <div class="field"><label>Торговое наименование</label><input name="trade_name" required></div>
          <div class="field"><label>МНН</label><input name="inn_name" required></div>
          <div class="field"><label>Лекарственная форма</label><input name="dosage_form" required placeholder="таблетки"></div>
          <div class="field"><label>Дозировка</label><input name="dosage" placeholder="500 мг"></div>
          <div class="field"><label>Единиц в упаковке</label><input name="pack_size" type="number" min="1" value="20" required></div>
          <div class="field"><label>Условия хранения</label><select name="required_zone_type">${['общая', 'прохладная', 'холодильная', 'сейфовая'].map(z => `<option>${z}</option>`).join('')}</select></div>
          <div class="field"><label>Фармакологическая группа</label><select name="category_id">${options(m.categories, 'category_id', x => x.name)}</select></div>
          <div class="field"><label>Производитель</label><select name="manufacturer_id">${options(m.manufacturers, 'manufacturer_id', x => `${x.name} (${x.country})`)}</select></div>
        </div>
        <label class="row" style="margin-bottom:16px"><input type="checkbox" name="is_prescription"> Отпуск по рецепту</label>
        <div class="row"><button class="btn">Сохранить</button><button type="button" class="btn ghost" data-close>Отмена</button></div>
      </form>`, true);
    box.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      fd.is_prescription = !!fd.is_prescription;
      if (await call(() => API.post('/medicines', fd))) { closeModal(); toast('Препарат добавлен'); done(); }
    };
  }

  // ---------- Партии ----------
  async function pageBatches(el) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    let tab = params.get('status') || 'all';
    const medFilter = params.get('medicine');
    const all = await call(() => API.get('/batches' + (medFilter ? '?medicine_id=' + medFilter : '')));
    if (!all) return;
    const med = medFilter && state.meta && all[0];
    const tabs = [['all', 'Все с остатком'], ['годна', 'Годные'], ['карантин', 'Карантин'], ['заблокирована', 'Заблокированные'], ['expired', 'Просроченные'], ['empty', 'Израсходованные']];
    el.innerHTML = header('Партии', medFilter && med ? `Препарат: <b>${esc(med.trade_name)}</b> · <a href="#/batches">показать все</a>` : 'Каждая серия препарата учитывается отдельно') +
      `<div class="hint">Новая партия попадает в <b>карантин</b>. Провизор проверяет её и допускает к отгрузке — тогда партия автоматически переносится в зону с нужным режимом хранения.</div>
      <div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? 'active' : ''}">${t}</button>`).join('')}</div>
      <div class="card" id="list"></div>`;
    const draw = () => {
      const f = all.filter(b => tab === 'all' ? b.quantity > 0 : tab === 'expired' ? b.quantity > 0 && b.days_left <= 0 : tab === 'empty' ? b.quantity === 0 : b.status === tab && b.quantity > 0);
      document.getElementById('list').innerHTML = batchTable(f, true);
      document.querySelectorAll('[data-act]').forEach(btn => btn.onclick = () => batchAction(btn.dataset.act, Number(btn.dataset.id), all));
      el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    draw();
  }

  async function batchAction(act, id, list) {
    const b = list.find(x => x.batch_id === id);
    if (act === 'approve' || act === 'block') {
      const status = act === 'approve' ? 'годна' : 'заблокирована';
      if (await call(() => API.patch(`/batches/${id}/status`, { status }))) {
        toast(act === 'approve' ? `Партия ${b.series_no} допущена и перенесена в зону «${b.required_zone_type}»` : `Партия ${b.series_no} заблокирована`);
        route();
      }
    } else if (act === 'writeoff') writeOffForm(b, () => route());
  }

  function writeOffForm(batch, done, batches) {
    const box = openModal('Списание', `
      <form id="f">
        ${batch ? `<p><b>${esc(batch.trade_name)}</b> ${esc(batch.dosage || '')}, серия <span class="mono">${esc(batch.series_no)}</span>, остаток ${num(batch.quantity)} уп.</p><input type="hidden" name="batch_id" value="${batch.batch_id}">`
        : `<div class="field"><label>Партия</label><select name="batch_id" required>${batches.map(b => `<option value="${b.batch_id}">${esc(b.trade_name)} ${esc(b.dosage || '')} — серия ${esc(b.series_no)}, до ${date(b.expiry_date)}, ост. ${b.quantity}${b.days_left <= 0 ? ' (просрочено)' : ''}</option>`).join('')}</select></div>`}
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:0 16px">
          <div class="field"><label>Количество, уп.</label><input name="quantity" type="number" min="1" ${batch ? `max="${batch.quantity}" value="${batch.days_left <= 0 ? batch.quantity : 1}"` : 'value="1"'} required></div>
          <div class="field"><label>Причина</label><select name="reason">${['истёк срок', 'брак', 'бой', 'изъятие'].map(r => `<option ${batch && batch.days_left <= 0 && r === 'истёк срок' ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
        </div>
        <div class="row"><button class="btn danger">Списать</button><button type="button" class="btn ghost" data-close>Отмена</button></div>
      </form>`, true);
    box.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      if (await call(() => API.post('/write-offs', Object.fromEntries(new FormData(e.target))))) { closeModal(); toast('Акт списания оформлен'); done(); }
    };
  }

  // ---------- Приход ----------
  async function pageReceipts(el) {
    const rows = await call(() => API.get('/receipts'));
    if (!rows) return;
    el.innerHTML = header('Приход товара', 'Приходные накладные от поставщиков', can('admin', 'storekeeper') ? '<button class="btn" id="add">+ Новый приход</button>' : '') +
      `<div class="card table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Накладная</th><th>Поставщик</th><th>Принял</th><th class="num">Строк</th><th class="num">Сумма</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="click" data-id="${r.receipt_id}"><td>${r.receipt_id}</td><td class="nowrap">${dateTime(r.receipt_date)}</td><td class="mono">${esc(r.invoice_no)}</td>
        <td>${esc(r.supplier)}</td><td class="small">${esc(r.employee)}</td><td class="num">${r.line_count}</td><td class="num">${money(r.total)}</td></tr>`).join('')}</tbody></table></div>`;
    expandable(el, '/receipts/', items => `<table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>
      ${items.map(i => `<tr><td>${esc(i.trade_name)} <span class="muted">${esc(i.dosage || '')}</span></td><td class="mono">${esc(i.series_no)}</td><td>${date(i.expiry_date)}</td><td class="num">${i.quantity}</td><td class="num">${money(i.price)}</td><td class="num">${money(i.price * i.quantity)}</td></tr>`).join('')}</tbody></table>`, 7);
    const add = document.getElementById('add');
    if (add) add.onclick = receiptForm;
  }

  function expandable(el, path, render, cols) {
    el.querySelectorAll('tr.click').forEach(tr => tr.onclick = async () => {
      const next = tr.nextElementSibling;
      if (next && next.classList.contains('detail')) return next.remove();
      const items = await call(() => API.get(path + tr.dataset.id));
      if (!items) return;
      tr.insertAdjacentHTML('afterend', `<tr class="detail"><td colspan="${cols}">${render(items)}</td></tr>`);
    });
  }

  function receiptForm() {
    const m = state.meta;
    let meds = [];
    const box = openModal('Новый приход', `
      <form id="f">
        <div class="grid" style="grid-template-columns:2fr 1fr;gap:0 16px">
          <div class="field"><label>Поставщик</label><select name="supplier_id">${options(m.suppliers, 'supplier_id', x => x.name)}</select></div>
          <div class="field"><label>Номер накладной</label><input name="invoice_no" required placeholder="ФД-25/1234"></div>
        </div>
        <div class="lines" id="lines"></div>
        <div class="row" style="margin-bottom:18px"><button type="button" class="btn ghost small" id="addLine">+ Строка</button><span class="grow"></span><b id="sum"></b></div>
        <div class="hint" style="margin-bottom:16px">После сохранения новые партии получат статус «карантин» и будут размещены в зоне карантина до проверки провизором.</div>
        <div class="row"><button class="btn">Провести приход</button><button type="button" class="btn ghost" data-close>Отмена</button></div>
      </form>`);
    const lines = box.querySelector('#lines');
    const addLine = () => {
      const i = lines.children.length;
      lines.insertAdjacentHTML('beforeend', `<div class="line rec">
        <div class="field"><label>Препарат</label><select data-k="medicine_id">${meds.map(x => `<option value="${x.medicine_id}">${esc(x.trade_name)} ${esc(x.dosage || '')}</option>`).join('')}</select></div>
        <div class="field"><label>Серия</label><input data-k="series_no" required placeholder="AB2601"></div>
        <div class="field"><label>Произведена</label><input data-k="manufacture_date" type="date" required value="${isoShift(-30)}"></div>
        <div class="field"><label>Годна до</label><input data-k="expiry_date" type="date" required value="${isoShift(700)}"></div>
        <div class="field"><label>Цена, сум</label><input data-k="price" type="number" min="0" step="100" required value="10000"></div>
        <div class="field"><label>Кол-во</label><input data-k="quantity" type="number" min="1" required value="100"></div>
        <button type="button" class="btn ghost small" data-rm title="Удалить строку" ${i === 0 ? 'style="visibility:hidden"' : ''}>✕</button></div>`);
      recalc();
    };
    const collect = () => [...lines.children].map(l => Object.fromEntries([...l.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
    const recalc = () => { box.querySelector('#sum').textContent = 'Итого: ' + money(collect().reduce((s, x) => s + Number(x.price) * Number(x.quantity), 0)); };
    lines.addEventListener('input', recalc);
    lines.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('.line').remove(); recalc(); } });
    box.querySelector('#addLine').onclick = addLine;
    call(() => API.get('/medicines')).then(r => { meds = r || []; addLine(); });
    box.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const res = await call(() => API.post('/receipts', { supplier_id: f.supplier_id.value, invoice_no: f.invoice_no.value.trim(), items: collect() }));
      if (res) { closeModal(); toast(`Приход №${res.id} проведён, партии в карантине`); route(); }
    };
  }

  // ---------- Отгрузка ----------
  async function pageShipments(el) {
    const rows = await call(() => API.get('/shipments'));
    if (!rows) return;
    el.innerHTML = header('Отгрузка в аптеки', 'Расходные накладные. Партии подбираются автоматически по принципу FEFO', can('admin', 'storekeeper') ? '<button class="btn" id="add">+ Новая отгрузка</button>' : '') +
      `<div class="card table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Аптека</th><th>Оформил</th><th>Статус</th><th class="num">Строк</th><th class="num">Сумма</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="click" data-id="${r.shipment_id}"><td>${r.shipment_id}</td><td class="nowrap">${dateTime(r.shipment_date)}</td><td>${esc(r.pharmacy)}</td>
        <td class="small">${esc(r.employee)}</td><td><span class="badge b-ok">${esc(r.status)}</span></td><td class="num">${r.line_count}</td><td class="num">${money(r.total)}</td></tr>`).join('')}</tbody></table></div>`;
    expandable(el, '/shipments/', items => `<table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>
      ${items.map(i => `<tr><td>${esc(i.trade_name)} <span class="muted">${esc(i.dosage || '')}</span></td><td class="mono">${esc(i.series_no)}</td><td>${date(i.expiry_date)}</td><td class="num">${i.quantity}</td><td class="num">${money(i.price)}</td><td class="num">${money(i.price * i.quantity)}</td></tr>`).join('')}</tbody></table>`, 7);
    const add = document.getElementById('add');
    if (add) add.onclick = shipmentForm;
  }

  function shipmentForm() {
    const m = state.meta;
    let meds = [], plan = null;
    const box = openModal('Новая отгрузка', `
      <form id="f">
        <div class="field"><label>Аптека-получатель</label><select name="pharmacy_id">${options(m.pharmacies, 'pharmacy_id', x => `${x.name} — ${x.address}`)}</select></div>
        <div class="lines" id="lines"></div>
        <div class="row" style="margin-bottom:12px"><button type="button" class="btn ghost small" id="addLine">+ Строка</button><span class="grow"></span><button type="button" class="btn ghost" id="preview">Подобрать партии (FEFO)</button></div>
        <div class="plan" id="plan"></div>
        <div class="row" style="margin-top:16px"><button class="btn" id="go" disabled>Отгрузить</button><button type="button" class="btn ghost" data-close>Отмена</button></div>
      </form>`);
    const lines = box.querySelector('#lines'), go = box.querySelector('#go'), planEl = box.querySelector('#plan');
    const invalidate = () => { plan = null; go.disabled = true; planEl.innerHTML = ''; };
    const addLine = () => {
      lines.insertAdjacentHTML('beforeend', `<div class="line ship">
        <div class="field"><label>Препарат (доступно)</label><select data-k="medicine_id">${meds.filter(x => x.available > 0).map(x => `<option value="${x.medicine_id}">${esc(x.trade_name)} ${esc(x.dosage || '')} — ${x.available} уп.${x.is_prescription ? ' · Rx' : ''}</option>`).join('')}</select></div>
        <div class="field"><label>Количество, уп.</label><input data-k="quantity" type="number" min="1" value="10" required></div>
        <button type="button" class="btn ghost small" data-rm ${lines.children.length === 0 ? 'style="visibility:hidden"' : ''}>✕</button></div>`);
      invalidate();
    };
    const collect = () => [...lines.children].map(l => Object.fromEntries([...l.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
    lines.addEventListener('input', invalidate);
    lines.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('.line').remove(); invalidate(); } });
    box.querySelector('#addLine').onclick = addLine;
    box.querySelector('#preview').onclick = async () => {
      const p = await call(() => API.post('/shipments/preview', { items: collect() }));
      if (!p) return invalidate();
      plan = p; go.disabled = false;
      planEl.innerHTML = `<h3 style="margin:0 0 8px;font-size:15px">Какие партии будут отгружены</h3>
        <p class="small muted" style="margin:0 0 10px">Сначала берутся партии с ближайшим сроком годности. Партии в карантине, заблокированные и просроченные не используются.</p>
        <table><thead><tr><th>Препарат</th><th>Серия</th><th>Годна до</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>
        ${p.map(x => `<tr><td>${esc(x.trade_name)}</td><td class="mono">${esc(x.series_no)}</td><td>${date(x.expiry_date)} ${expiryBadge(daysLeftOf(x.expiry_date))}</td><td class="num">${x.quantity}</td><td class="num">${money(x.price)}</td><td class="num">${money(x.price * x.quantity)}</td></tr>`).join('')}
        <tr><td colspan="5"><b>Итого</b></td><td class="num"><b>${money(p.reduce((s, x) => s + x.price * x.quantity, 0))}</b></td></tr></tbody></table>`;
    };
    call(() => API.get('/medicines')).then(r => { meds = r || []; addLine(); });
    box.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      if (!plan) return;
      const res = await call(() => API.post('/shipments', { pharmacy_id: e.target.pharmacy_id.value, items: collect() }));
      if (res) { closeModal(); toast(`Отгрузка №${res.id} оформлена`); route(); }
    };
  }

  // ---------- Списание ----------
  async function pageWriteOffs(el) {
    const [rows, batches] = await Promise.all([call(() => API.get('/write-offs')), call(() => API.get('/batches?in_stock=1'))]);
    if (!rows || !batches) return;
    const expired = batches.filter(b => b.days_left <= 0);
    el.innerHTML = header('Списание', 'Акты списания просроченных, бракованных и повреждённых препаратов', can('admin', 'pharmacist') ? '<button class="btn danger" id="add">+ Акт списания</button>' : '') +
      (expired.length ? `<div class="card" style="margin-bottom:16px;border-color:var(--danger)"><h3 style="color:var(--danger)">На складе есть просроченные партии</h3>${batchTable(expired, true)}</div>` : '') +
      `<div class="card table-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Препарат</th><th>Серия</th><th>Причина</th><th class="num">Кол-во</th><th class="num">Убыток</th><th>Оформил</th></tr></thead>
      <tbody>${rows.map(w => `<tr><td>${w.write_off_id}</td><td>${date(w.write_off_date)}</td><td>${esc(w.trade_name)} <span class="muted">${esc(w.dosage || '')}</span></td><td class="mono">${esc(w.series_no)}</td>
        <td><span class="badge ${w.reason === 'истёк срок' ? 'b-warn' : 'b-danger'}">${esc(w.reason)}</span></td><td class="num">${w.quantity}</td><td class="num">${money(w.loss)}</td><td class="small">${esc(w.employee)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Списаний нет</td></tr>'}</tbody></table></div>`;
    el.querySelectorAll('[data-act]').forEach(btn => btn.onclick = () => batchAction(btn.dataset.act, Number(btn.dataset.id), batches));
    const add = document.getElementById('add');
    if (add) add.onclick = () => writeOffForm(null, () => route(), batches);
  }

  // ---------- Отчёты ----------
  async function pageReports(el) {
    let tab = 'expiring';
    const tabs = [['expiring', 'Истекающие сроки'], ['series', 'Движение серии'], ['pharmacy', 'Отгрузки по аптекам'], ['writeoffs', 'Списания по причинам']];
    el.innerHTML = header('Отчёты') + `<div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}">${t}</button>`).join('')}</div><div class="card" id="rep"></div>`;
    const rep = document.getElementById('rep');
    const period = `<div class="field"><label>С</label><input type="date" id="from" value="${isoShift(-90)}"></div><div class="field"><label>По</label><input type="date" id="to" value="${isoToday()}"></div><button class="btn" id="run" style="margin-bottom:14px">Показать</button>`;
    const draw = async () => {
      el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      if (tab === 'expiring') {
        rep.innerHTML = `<div class="row" style="align-items:end"><div class="field"><label>Срок годности истекает в течение, дней</label><input type="number" id="days" value="90" min="1" style="width:220px"></div><button class="btn" id="run" style="margin-bottom:14px">Показать</button></div><div id="out"></div>`;
        const run = async () => { const r = await call(() => API.get('/reports/expiring?days=' + document.getElementById('days').value)); if (r) document.getElementById('out').innerHTML = `<p class="muted">Найдено партий: ${r.length}, упаковок: ${num(r.reduce((s, b) => s + b.quantity, 0))}</p>` + batchTable(r, false); };
        document.getElementById('run').onclick = run; run();
      } else if (tab === 'series') {
        rep.innerHTML = `<div class="row" style="align-items:end"><div class="field"><label>Номер серии</label><input id="ser" value="PR2405" class="mono" style="width:220px"></div><button class="btn" id="run" style="margin-bottom:14px">Найти</button></div>
          <p class="small muted" style="margin-top:0">Нужен при отзыве серии с рынка: откуда пришла партия и в какие аптеки ушла. Примеры: PR2405, IB2402, OM2401, EN2403.</p><div id="out"></div>`;
        const run = async () => {
          const r = await call(() => API.get('/reports/series?series=' + encodeURIComponent(document.getElementById('ser').value.trim())));
          if (!r) return;
          const out = document.getElementById('out');
          if (!r.batch) return out.innerHTML = '<div class="empty">Серия не найдена</div>';
          const b = r.batch;
          out.innerHTML = `<div class="grid g4" style="margin:8px 0 18px">
              <div><div class="small muted">Препарат</div><b>${esc(b.trade_name)} ${esc(b.dosage || '')}</b></div>
              <div><div class="small muted">Годна до</div><b>${date(b.expiry_date)}</b> ${expiryBadge(b.days_left)}</div>
              <div><div class="small muted">Статус</div>${statusBadge(b.status)}</div>
              <div><div class="small muted">Остаток на складе</div><b>${num(b.quantity)} уп.</b></div></div>
            <h3>Поступило</h3><table><thead><tr><th>Дата</th><th>Накладная</th><th>Поставщик</th><th class="num">Кол-во</th></tr></thead><tbody>${r.receipts.map(x => `<tr><td>${dateTime(x.date)}</td><td class="mono">${esc(x.invoice_no)}</td><td>${esc(x.supplier)}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table>
            <h3 style="margin-top:18px">Отгружено в аптеки</h3>${r.shipments.length ? `<table><thead><tr><th>Дата</th><th>Отгрузка</th><th>Аптека</th><th>Телефон</th><th class="num">Кол-во</th></tr></thead><tbody>${r.shipments.map(x => `<tr><td>${dateTime(x.date)}</td><td>№${x.shipment_id}</td><td>${esc(x.pharmacy)}</td><td class="nowrap">${esc(x.phone || '')}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Не отгружалась</div>'}
            ${r.writeOffs.length ? `<h3 style="margin-top:18px">Списано</h3><table><thead><tr><th>Дата</th><th>Причина</th><th class="num">Кол-во</th></tr></thead><tbody>${r.writeOffs.map(x => `<tr><td>${date(x.date)}</td><td>${esc(x.reason)}</td><td class="num">${x.quantity}</td></tr>`).join('')}</tbody></table>` : ''}`;
        };
        document.getElementById('run').onclick = run; run();
      } else if (tab === 'pharmacy') {
        rep.innerHTML = `<div class="row" style="align-items:end">${period}</div><div id="out"></div>`;
        const run = async () => {
          const r = await call(() => API.get(`/reports/by-pharmacy?from=${document.getElementById('from').value}&to=${document.getElementById('to').value}`));
          if (r) document.getElementById('out').innerHTML = r.length ? `<table><thead><tr><th>Аптека</th><th class="num">Отгрузок</th><th class="num">Упаковок</th><th class="num">Сумма</th></tr></thead><tbody>${r.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${x.shipments}</td><td class="num">${num(x.units)}</td><td class="num">${money(x.total)}</td></tr>`).join('')}
            <tr><td><b>Итого</b></td><td class="num"><b>${r.reduce((s, x) => s + x.shipments, 0)}</b></td><td class="num"><b>${num(r.reduce((s, x) => s + Number(x.units), 0))}</b></td><td class="num"><b>${money(r.reduce((s, x) => s + Number(x.total), 0))}</b></td></tr></tbody></table>` : '<div class="empty">За период отгрузок нет</div>';
        };
        document.getElementById('run').onclick = run; run();
      } else {
        rep.innerHTML = `<div class="row" style="align-items:end">${period}</div><div id="out"></div>`;
        document.getElementById('from').value = isoShift(-365);
        const run = async () => {
          const r = await call(() => API.get(`/reports/write-offs?from=${document.getElementById('from').value}&to=${document.getElementById('to').value}`));
          if (r) document.getElementById('out').innerHTML = r.length ? `<table><thead><tr><th>Причина</th><th class="num">Актов</th><th class="num">Упаковок</th><th class="num">Убыток по закупочной цене</th></tr></thead><tbody>${r.map(x => `<tr><td>${esc(x.reason)}</td><td class="num">${x.acts}</td><td class="num">${num(x.units)}</td><td class="num">${money(x.loss)}</td></tr>`).join('')}
            <tr><td><b>Итого</b></td><td></td><td class="num"><b>${num(r.reduce((s, x) => s + Number(x.units), 0))}</b></td><td class="num"><b>${money(r.reduce((s, x) => s + Number(x.loss), 0))}</b></td></tr></tbody></table>` : '<div class="empty">За период списаний нет</div>';
        };
        document.getElementById('run').onclick = run; run();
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
    let tab = 'pharmacies';
    const tabs = [['pharmacies', 'Аптеки'], ['suppliers', 'Поставщики'], ['zones', 'Зоны хранения'], ['categories', 'Группы'], ['manufacturers', 'Производители'], ['employees', 'Сотрудники']];
    el.innerHTML = header('Справочники') + `<div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}">${t}</button>`).join('')}</div><div class="card table-wrap" id="dir"></div>`;
    const T = (head, rows) => `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const draw = () => {
      el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      const d = document.getElementById('dir');
      const addBtn = label => can('admin') ? `<div class="row" style="margin-bottom:12px"><span class="grow"></span><button class="btn" id="add">${label}</button></div>` : '';
      if (tab === 'pharmacies') d.innerHTML = addBtn('+ Аптека') + T(['Название', 'Адрес', 'Телефон', 'Лицензия'], m.pharmacies.map(x => [`<b>${esc(x.name)}</b>`, esc(x.address), esc(x.phone || ''), `<span class="mono">${esc(x.license_no)}</span>`]));
      if (tab === 'suppliers') d.innerHTML = addBtn('+ Поставщик') + T(['Название', 'ИНН', 'Лицензия', 'Телефон', 'Адрес'], m.suppliers.map(x => [`<b>${esc(x.name)}</b>`, `<span class="mono">${esc(x.inn)}</span>`, esc(x.license_no), esc(x.phone || ''), esc(x.address || '')]));
      if (tab === 'zones') d.innerHTML = T(['Код', 'Тип', 'Температура'], m.zones.map(x => [`<span class="mono">${esc(x.code)}</span>`, zoneBadge(x.zone_type), `от ${x.temp_min} до ${x.temp_max} °C`]));
      if (tab === 'categories') d.innerHTML = T(['Группа', 'Описание'], m.categories.map(x => [`<b>${esc(x.name)}</b>`, esc(x.description || '')]));
      if (tab === 'manufacturers') d.innerHTML = T(['Производитель', 'Страна'], m.manufacturers.map(x => [`<b>${esc(x.name)}</b>`, esc(x.country)]));
      if (tab === 'employees') d.innerHTML = T(['Ф.И.О.', 'Должность', 'Логин', 'Роль'], m.employees.map(x => [`<b>${esc(x.full_name)}</b>`, esc(x.position), `<span class="mono">${esc(x.login)}</span>`, ROLE_NAMES[x.role]]));
      const add = document.getElementById('add');
      if (add) add.onclick = () => dirForm(tab, () => pageDirectory(el));
    };
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    draw();
  }

  function dirForm(kind, done) {
    const ph = kind === 'pharmacies';
    const box = openModal(ph ? 'Новая аптека' : 'Новый поставщик', `<form id="f">
      <div class="field"><label>Название</label><input name="name" required></div>
      ${ph ? '' : '<div class="field"><label>ИНН (9 цифр)</label><input name="inn" pattern="\\d{9}" required></div>'}
      <div class="field"><label>Номер лицензии</label><input name="license_no" required></div>
      <div class="field"><label>Телефон</label><input name="phone" placeholder="+998 71 000-00-00"></div>
      <div class="field"><label>Адрес</label><input name="address" ${ph ? 'required' : ''}></div>
      <div class="row"><button class="btn">Сохранить</button><button type="button" class="btn ghost" data-close>Отмена</button></div></form>`, true);
    box.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      if (await call(() => API.post('/' + kind, Object.fromEntries(new FormData(e.target))))) { closeModal(); toast('Сохранено'); state.meta = null; done(); }
    };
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
