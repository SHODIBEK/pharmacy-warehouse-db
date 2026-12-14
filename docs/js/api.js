/*
 * Слой доступа к данным.
 * Если рядом запущен сервер (Node.js + MySQL) — запросы идут в REST API /api/...
 * Если сервера нет (например, GitHub Pages) — включается демо-режим:
 * та же логика выполняется прямо в браузере, данные хранятся в localStorage.
 */
(function () {
  const TOKEN_KEY = 'pw-token';

  // ================= REST (настоящий сервер) =================
  const RestApi = {
    mode: 'mysql',
    async request(method, path, body) {
      const res = await fetch('api' + path, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem(TOKEN_KEY) || '') },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || 'Ошибка ' + res.status);
        err.status = res.status;
        throw err;
      }
      return data;
    },
  };

  // ================= Демо-режим (данные в браузере) =================
  const STORE_KEY = 'pw-demo-v1';
  const ROLE_RULES = {
    'POST /medicines': ['admin'], 'POST /suppliers': ['admin'], 'POST /pharmacies': ['admin'],
    'PATCH /batches/status': ['admin', 'pharmacist'],
    'POST /receipts': ['admin', 'storekeeper'], 'POST /shipments': ['admin', 'storekeeper'],
    'POST /write-offs': ['admin', 'pharmacist'],
  };
  const pad = n => String(n).padStart(2, '0');
  const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => fmtDate(new Date());
  const addDays = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return fmtDate(d); };
  const nowStamp = () => { const d = new Date(); return `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const daysLeft = date => Math.round((new Date(date + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
  const fail = (status, msg) => { const e = new Error(msg); e.status = status; throw e; };
  const posInt = (v, name) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) fail(400, `Поле «${name}» должно быть положительным целым числом`); return n; };

  function freshState() {
    const S = window.SEED, { qty, MARKUP } = S.build();
    const price = b => S.batches.find(x => x[0] === b)[5];
    let ri = 0, si = 0;
    return {
      markup: MARKUP,
      categories: S.categories.map(([category_id, name, description]) => ({ category_id, name, description })),
      manufacturers: S.manufacturers.map(([manufacturer_id, name, country]) => ({ manufacturer_id, name, country })),
      zones: S.zones.map(([zone_id, code, zone_type, temp_min, temp_max]) => ({ zone_id, code, zone_type, temp_min, temp_max })),
      medicines: S.medicines.map(([medicine_id, trade_name, inn_name, dosage_form, dosage, pack_size, is_prescription, required_zone_type, category_id, manufacturer_id]) =>
        ({ medicine_id, trade_name, inn_name, dosage_form, dosage, pack_size, is_prescription, required_zone_type, category_id, manufacturer_id })),
      suppliers: S.suppliers.map(([supplier_id, name, inn, license_no, phone, address]) => ({ supplier_id, name, inn, license_no, phone, address })),
      pharmacies: S.pharmacies.map(([pharmacy_id, name, address, phone, license_no]) => ({ pharmacy_id, name, address, phone, license_no })),
      employees: S.employees.map(([employee_id, full_name, position, login, password, role]) => ({ employee_id, full_name, position, login, password, role })),
      batches: S.batches.map(([batch_id, medicine_id, series_no, mf, ex, purchase_price, zone_id, status]) =>
        ({ batch_id, medicine_id, series_no, manufacture_date: addDays(mf), expiry_date: addDays(ex), purchase_price, quantity: qty[batch_id], zone_id, status })),
      receipts: S.receipts.map(([receipt_id, invoice_no, d, supplier_id, employee_id]) => ({ receipt_id, invoice_no, receipt_date: addDays(d) + ' 09:30:00', supplier_id, employee_id })),
      receipt_items: S.receipts.flatMap(([rid, , , , , lines]) => lines.map(([batch_id, quantity]) => ({ item_id: ++ri, receipt_id: rid, batch_id, quantity, price: price(batch_id) }))),
      shipments: S.shipments.map(([shipment_id, pharmacy_id, d, employee_id]) => ({ shipment_id, pharmacy_id, shipment_date: addDays(d) + ' 14:30:00', status: 'отгружена', employee_id })),
      shipment_items: S.shipments.flatMap(([sid, , , , lines]) => lines.map(([batch_id, quantity]) => ({ item_id: ++si, shipment_id: sid, batch_id, quantity, price: Math.round(price(batch_id) * MARKUP) }))),
      write_offs: S.writeOffs.map(([write_off_id, batch_id, quantity, reason, d, employee_id]) => ({ write_off_id, batch_id, quantity, reason, write_off_date: addDays(d), employee_id })),
    };
  }

  let db = null;
  const load = () => {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(STORE_KEY)); } catch { db = null; }
    if (!db) { db = freshState(); save(); }
    return db;
  };
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch { /* приватный режим */ } };
  const nextId = (arr, key) => arr.reduce((m, x) => Math.max(m, x[key]), 0) + 1;
  const by = (arr, key, val) => arr.find(x => x[key] === val);
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

  function batchView(b) {
    const m = by(db.medicines, 'medicine_id', b.medicine_id), z = by(db.zones, 'zone_id', b.zone_id);
    return { ...b, trade_name: m.trade_name, dosage: m.dosage, required_zone_type: m.required_zone_type, zone_code: z.code, zone_type: z.zone_type, days_left: daysLeft(b.expiry_date) };
  }
  const sortBatches = (a, b) => a.trade_name.localeCompare(b.trade_name, 'ru') || a.expiry_date.localeCompare(b.expiry_date);
  const usable = b => b.status === 'годна' && b.quantity > 0 && daysLeft(b.expiry_date) > 0;

  function allocate(items) {
    const plan = [];
    for (const it of items) {
      const medId = posInt(it.medicine_id, 'Препарат');
      let need = posInt(it.quantity, 'Количество');
      const list = db.batches.filter(b => b.medicine_id === medId && usable(b)).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
      const available = sum(list, b => b.quantity);
      const m = by(db.medicines, 'medicine_id', medId);
      if (available < need) fail(400, `Недостаточно «${m ? m.trade_name : medId}»: нужно ${need}, доступно ${available}`);
      for (const b of list) {
        if (!need) break;
        const take = Math.min(need, b.quantity);
        plan.push({ batch_id: b.batch_id, trade_name: m.trade_name, series_no: b.series_no, expiry_date: b.expiry_date, quantity: take, price: Math.round(b.purchase_price * db.markup) });
        need -= take;
      }
    }
    return plan;
  }

  const routes = [
    ['GET', /^\/health$/, () => ({ ok: true, mode: 'demo' })],
    ['POST', /^\/auth\/login$/, (_, body) => {
      const u = db.employees.find(e => e.login === body.login && e.password === body.password);
      if (!u) fail(401, 'Неверный логин или пароль');
      return { token: 'demo-' + u.employee_id, user: { id: u.employee_id, name: u.full_name, role: u.role, position: u.position } };
    }],
    ['GET', /^\/meta$/, () => ({
      categories: db.categories, manufacturers: db.manufacturers, zones: db.zones, suppliers: db.suppliers, pharmacies: db.pharmacies,
      employees: db.employees.map(({ password, ...e }) => e),
    })],
    ['POST', /^\/suppliers$/, (_, b) => {
      if (!b.name || !/^\d{9}$/.test(b.inn || '') || !b.license_no) fail(400, 'Укажите название, ИНН из 9 цифр и номер лицензии');
      if (db.suppliers.some(s => s.inn === b.inn)) fail(400, 'Такая запись уже существует');
      const id = nextId(db.suppliers, 'supplier_id');
      db.suppliers.push({ supplier_id: id, name: b.name, inn: b.inn, license_no: b.license_no, phone: b.phone || null, address: b.address || null });
      return { id };
    }],
    ['POST', /^\/pharmacies$/, (_, b) => {
      if (!b.name || !b.address || !b.license_no) fail(400, 'Укажите название, адрес и номер лицензии');
      const id = nextId(db.pharmacies, 'pharmacy_id');
      db.pharmacies.push({ pharmacy_id: id, name: b.name, address: b.address, phone: b.phone || null, license_no: b.license_no });
      return { id };
    }],
    ['GET', /^\/medicines$/, () => db.medicines.map(m => {
      const bs = db.batches.filter(b => b.medicine_id === m.medicine_id);
      const c = by(db.categories, 'category_id', m.category_id), mf = by(db.manufacturers, 'manufacturer_id', m.manufacturer_id);
      const avail = bs.filter(b => b.status === 'годна' && daysLeft(b.expiry_date) > 0);
      const near = avail.filter(b => b.quantity > 0).map(b => b.expiry_date).sort()[0] || null;
      return { ...m, category: c.name, manufacturer: mf.name, country: mf.country,
        available: sum(avail, b => b.quantity), in_quarantine: sum(bs.filter(b => b.status === 'карантин'), b => b.quantity),
        expired: sum(bs.filter(b => daysLeft(b.expiry_date) <= 0), b => b.quantity), nearest_expiry: near };
    }).sort((a, b) => a.trade_name.localeCompare(b.trade_name, 'ru'))],
    ['POST', /^\/medicines$/, (_, b) => {
      if (!b.trade_name || !b.inn_name || !b.dosage_form) fail(400, 'Заполните название, МНН и лекарственную форму');
      const id = nextId(db.medicines, 'medicine_id');
      db.medicines.push({ medicine_id: id, trade_name: b.trade_name, inn_name: b.inn_name, dosage_form: b.dosage_form, dosage: b.dosage || null,
        pack_size: posInt(b.pack_size, 'Кол-во в упаковке'), is_prescription: b.is_prescription ? 1 : 0, required_zone_type: b.required_zone_type || 'общая',
        category_id: posInt(b.category_id, 'Группа'), manufacturer_id: posInt(b.manufacturer_id, 'Производитель') });
      return { id };
    }],
    ['GET', /^\/batches$/, q => db.batches
      .filter(b => (!q.status || b.status === q.status) && (!q.medicine_id || b.medicine_id === Number(q.medicine_id)) && (q.in_stock !== '1' || b.quantity > 0))
      .map(batchView).sort(sortBatches)],
    ['PATCH', /^\/batches\/(\d+)\/status$/, (_, body, [id]) => {
      const b = by(db.batches, 'batch_id', Number(id));
      if (!b) fail(404, 'Партия не найдена');
      if (!['годна', 'заблокирована', 'карантин'].includes(body.status)) fail(400, 'Неизвестный статус');
      const v = batchView(b);
      if (body.status === 'годна') {
        if (v.days_left <= 0) fail(400, 'Нельзя допустить партию с истёкшим сроком годности');
        if (v.zone_type !== v.required_zone_type) {
          const z = db.zones.filter(z => z.zone_type === v.required_zone_type).sort((a, c) => a.code.localeCompare(c.code))[0];
          if (!z) fail(400, `На складе нет зоны типа «${v.required_zone_type}»`);
          b.zone_id = z.zone_id;
        }
      }
      b.status = body.status;
      return { ok: true };
    }],
    ['GET', /^\/receipts$/, () => db.receipts.map(r => {
      const items = db.receipt_items.filter(i => i.receipt_id === r.receipt_id);
      return { receipt_id: r.receipt_id, invoice_no: r.invoice_no, receipt_date: r.receipt_date, supplier: by(db.suppliers, 'supplier_id', r.supplier_id).name,
        employee: by(db.employees, 'employee_id', r.employee_id).full_name, line_count: items.length, total: sum(items, i => i.quantity * i.price) };
    }).sort((a, b) => b.receipt_date.localeCompare(a.receipt_date))],
    ['GET', /^\/receipts\/(\d+)$/, (_, __, [id]) => db.receipt_items.filter(i => i.receipt_id === Number(id)).map(i => {
      const b = by(db.batches, 'batch_id', i.batch_id), m = by(db.medicines, 'medicine_id', b.medicine_id);
      return { ...i, series_no: b.series_no, expiry_date: b.expiry_date, trade_name: m.trade_name, dosage: m.dosage };
    })],
    ['POST', /^\/receipts$/, (_, body, __, user) => {
      if (!body.invoice_no) fail(400, 'Укажите номер накладной');
      if (!Array.isArray(body.items) || !body.items.length) fail(400, 'Добавьте хотя бы одну строку');
      const qz = db.zones.find(z => z.zone_type === 'карантин');
      const rid = nextId(db.receipts, 'receipt_id');
      const newBatches = [], newItems = [], updates = [];
      for (const it of body.items) {
        const qty = posInt(it.quantity, 'Количество'), price = Number(it.price), medId = posInt(it.medicine_id, 'Препарат');
        if (!(price >= 0)) fail(400, 'Неверная цена');
        if (!it.series_no || !it.manufacture_date || !it.expiry_date) fail(400, 'Укажите серию и даты для каждой строки');
        if (it.expiry_date <= it.manufacture_date) fail(400, `Серия ${it.series_no}: срок годности раньше даты производства`);
        let b = db.batches.concat(newBatches).find(x => x.medicine_id === medId && x.series_no === it.series_no);
        if (b) updates.push([b, qty]);
        else {
          b = { batch_id: nextId(db.batches.concat(newBatches), 'batch_id'), medicine_id: medId, series_no: it.series_no, manufacture_date: it.manufacture_date,
            expiry_date: it.expiry_date, purchase_price: price, quantity: 0, zone_id: qz.zone_id, status: 'карантин' };
          newBatches.push(b); updates.push([b, qty]);
        }
        newItems.push({ item_id: nextId(db.receipt_items.concat(newItems), 'item_id'), receipt_id: rid, batch_id: b.batch_id, quantity: qty, price });
      }
      // все проверки прошли — «фиксируем транзакцию»
      db.batches.push(...newBatches);
      updates.forEach(([b, q]) => { b.quantity += q; });
      db.receipts.push({ receipt_id: rid, invoice_no: body.invoice_no, receipt_date: nowStamp(), supplier_id: posInt(body.supplier_id, 'Поставщик'), employee_id: user.id });
      db.receipt_items.push(...newItems);
      return { id: rid };
    }],
    ['POST', /^\/shipments\/preview$/, (_, body) => allocate(body.items || [])],
    ['GET', /^\/shipments$/, () => db.shipments.map(s => {
      const items = db.shipment_items.filter(i => i.shipment_id === s.shipment_id);
      return { shipment_id: s.shipment_id, shipment_date: s.shipment_date, status: s.status, pharmacy: by(db.pharmacies, 'pharmacy_id', s.pharmacy_id).name,
        employee: by(db.employees, 'employee_id', s.employee_id).full_name, line_count: items.length, total: sum(items, i => i.quantity * i.price) };
    }).sort((a, b) => b.shipment_date.localeCompare(a.shipment_date))],
    ['GET', /^\/shipments\/(\d+)$/, (_, __, [id]) => db.shipment_items.filter(i => i.shipment_id === Number(id)).map(i => {
      const b = by(db.batches, 'batch_id', i.batch_id), m = by(db.medicines, 'medicine_id', b.medicine_id);
      return { ...i, series_no: b.series_no, expiry_date: b.expiry_date, trade_name: m.trade_name, dosage: m.dosage };
    })],
    ['POST', /^\/shipments$/, (_, body, __, user) => {
      if (!Array.isArray(body.items) || !body.items.length) fail(400, 'Добавьте хотя бы одну строку');
      const phId = posInt(body.pharmacy_id, 'Аптека');
      const plan = allocate(body.items);
      const sid = nextId(db.shipments, 'shipment_id');
      db.shipments.push({ shipment_id: sid, pharmacy_id: phId, shipment_date: nowStamp(), status: 'отгружена', employee_id: user.id });
      for (const p of plan) {
        db.shipment_items.push({ item_id: nextId(db.shipment_items, 'item_id'), shipment_id: sid, batch_id: p.batch_id, quantity: p.quantity, price: p.price });
        by(db.batches, 'batch_id', p.batch_id).quantity -= p.quantity;
      }
      return { id: sid, plan };
    }],
    ['GET', /^\/write-offs$/, () => db.write_offs.map(w => {
      const b = by(db.batches, 'batch_id', w.batch_id), m = by(db.medicines, 'medicine_id', b.medicine_id);
      return { ...w, series_no: b.series_no, purchase_price: b.purchase_price, trade_name: m.trade_name, dosage: m.dosage,
        employee: by(db.employees, 'employee_id', w.employee_id).full_name, loss: w.quantity * b.purchase_price };
    }).sort((a, b) => b.write_off_date.localeCompare(a.write_off_date) || b.write_off_id - a.write_off_id)],
    ['POST', /^\/write-offs$/, (_, body, __, user) => {
      const b = by(db.batches, 'batch_id', posInt(body.batch_id, 'Партия'));
      const qty = posInt(body.quantity, 'Количество');
      if (!['истёк срок', 'брак', 'бой', 'изъятие'].includes(body.reason)) fail(400, 'Укажите причину списания');
      if (!b) fail(404, 'Партия не найдена');
      if (b.quantity < qty) fail(400, `В партии только ${b.quantity} уп.`);
      db.write_offs.push({ write_off_id: nextId(db.write_offs, 'write_off_id'), batch_id: b.batch_id, quantity: qty, reason: body.reason, write_off_date: today(), employee_id: user.id });
      b.quantity -= qty;
      return { ok: true };
    }],
    ['GET', /^\/dashboard$/, () => {
      const ok = db.batches.filter(usable);
      const from = addDays(-90);
      const byPh = {};
      for (const s of db.shipments.filter(s => s.shipment_date >= from)) {
        const name = by(db.pharmacies, 'pharmacy_id', s.pharmacy_id).name;
        byPh[name] = (byPh[name] || 0) + sum(db.shipment_items.filter(i => i.shipment_id === s.shipment_id), i => i.quantity * i.price);
      }
      return {
        totals: {
          medicines: db.medicines.length, batches: db.batches.filter(b => b.quantity > 0).length,
          units: sum(ok, b => b.quantity), stock_value: sum(ok, b => b.quantity * b.purchase_price),
          quarantine: db.batches.filter(b => b.status === 'карантин' && b.quantity > 0).length,
          expired: db.batches.filter(b => b.quantity > 0 && daysLeft(b.expiry_date) <= 0).length,
          expiring: db.batches.filter(b => b.quantity > 0 && daysLeft(b.expiry_date) > 0 && daysLeft(b.expiry_date) <= 30).length,
        },
        byPharmacy: Object.entries(byPh).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
      };
    }],
    ['GET', /^\/reports\/expiring$/, q => {
      const days = Math.min(Math.max(parseInt(q.days, 10) || 30, 1), 3650);
      return db.batches.filter(b => b.quantity > 0 && daysLeft(b.expiry_date) <= days).map(batchView).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    }],
    ['GET', /^\/reports\/series$/, q => {
      const b = db.batches.find(x => x.series_no === String(q.series || '').trim());
      if (!b) return { batch: null, receipts: [], shipments: [], writeOffs: [] };
      return {
        batch: batchView(b),
        receipts: db.receipt_items.filter(i => i.batch_id === b.batch_id).map(i => {
          const r = by(db.receipts, 'receipt_id', i.receipt_id);
          return { date: r.receipt_date, invoice_no: r.invoice_no, supplier: by(db.suppliers, 'supplier_id', r.supplier_id).name, quantity: i.quantity };
        }),
        shipments: db.shipment_items.filter(i => i.batch_id === b.batch_id).map(i => {
          const s = by(db.shipments, 'shipment_id', i.shipment_id), p = by(db.pharmacies, 'pharmacy_id', s.pharmacy_id);
          return { date: s.shipment_date, shipment_id: s.shipment_id, pharmacy: p.name, phone: p.phone, quantity: i.quantity };
        }).sort((a, c) => a.date.localeCompare(c.date)),
        writeOffs: db.write_offs.filter(w => w.batch_id === b.batch_id).map(w => ({ date: w.write_off_date, reason: w.reason, quantity: w.quantity })),
      };
    }],
    ['GET', /^\/reports\/by-pharmacy$/, q => {
      const from = q.from || '2000-01-01', to = q.to || '2999-12-31', acc = {};
      for (const s of db.shipments) {
        const d = s.shipment_date.slice(0, 10);
        if (d < from || d > to) continue;
        const name = by(db.pharmacies, 'pharmacy_id', s.pharmacy_id).name;
        const a = acc[name] || (acc[name] = { name, shipments: 0, units: 0, total: 0 });
        const items = db.shipment_items.filter(i => i.shipment_id === s.shipment_id);
        a.shipments++; a.units += sum(items, i => i.quantity); a.total += sum(items, i => i.quantity * i.price);
      }
      return Object.values(acc).sort((a, b) => b.total - a.total);
    }],
    ['GET', /^\/reports\/write-offs$/, q => {
      const from = q.from || '2000-01-01', to = q.to || '2999-12-31', acc = {};
      for (const w of db.write_offs) {
        if (w.write_off_date < from || w.write_off_date > to) continue;
        const b = by(db.batches, 'batch_id', w.batch_id);
        const a = acc[w.reason] || (acc[w.reason] = { reason: w.reason, acts: 0, units: 0, loss: 0 });
        a.acts++; a.units += w.quantity; a.loss += w.quantity * b.purchase_price;
      }
      return Object.values(acc).sort((a, b) => b.loss - a.loss);
    }],
  ];

  const DemoApi = {
    mode: 'demo',
    async request(method, fullPath, body) {
      load();
      const [path, qs] = fullPath.split('?');
      const query = Object.fromEntries(new URLSearchParams(qs || ''));
      let user = null;
      if (path !== '/health' && path !== '/auth/login') {
        const t = localStorage.getItem(TOKEN_KEY) || '';
        user = t.startsWith('demo-') ? db.employees.find(e => e.employee_id === Number(t.slice(5))) : null;
        if (!user) fail(401, 'Требуется вход в систему');
        user = { id: user.employee_id, role: user.role };
        const rule = ROLE_RULES[`${method} ${path.replace(/\/\d+\/status$/, '/status')}`];
        if (rule && !rule.includes(user.role)) fail(403, 'Недостаточно прав для этой операции');
      }
      for (const [m, re, fn] of routes) {
        const match = method === m && path.match(re);
        if (!match) continue;
        const snapshot = method !== 'GET' ? JSON.stringify(db) : null;
        try {
          const result = fn(query, body || {}, match.slice(1), user);
          if (method !== 'GET') save();
          await new Promise(r => setTimeout(r, 60)); // имитация сети
          return JSON.parse(JSON.stringify(result));
        } catch (e) {
          if (snapshot) db = JSON.parse(snapshot); // откат, как ROLLBACK
          throw e;
        }
      }
      fail(404, 'Неизвестный запрос');
    },
    reset() { localStorage.removeItem(STORE_KEY); db = null; load(); },
  };

  // ================= Выбор режима =================
  let impl = null;
  window.API = {
    TOKEN_KEY,
    async init() {
      // На GitHub Pages сервера нет — сразу демо-режим, без лишнего запроса
      if (/\.github\.io$/.test(location.hostname) || location.protocol === 'file:') { impl = DemoApi; return impl.mode; }
      try {
        const res = await fetch('api/health', { cache: 'no-store' });
        const data = await res.json();
        impl = data && data.mode === 'mysql' ? RestApi : DemoApi;
      } catch {
        impl = DemoApi;
      }
      return impl.mode;
    },
    get mode() { return impl ? impl.mode : null; },
    get: p => impl.request('GET', p),
    post: (p, b) => impl.request('POST', p, b),
    patch: (p, b) => impl.request('PATCH', p, b),
    resetDemo: () => DemoApi.reset(),
  };
})();
