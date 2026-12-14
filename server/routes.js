const express = require('express');
const bcrypt = require('bcryptjs');
const { pool, tx } = require('./db');
const { sign, requireAuth, allow } = require('./auth');

const MARKUP = 1.15; // наценка склада при отгрузке в аптеку
const r = express.Router();

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const h = fn => (req, res, next) => Promise.resolve(fn(req, res)).then(d => res.json(d)).catch(next);
const int = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Поле «${name}» должно быть положительным целым числом`);
  return n;
};

// ---------- Авторизация ----------

// Если MySQL недоступна — клиент сам переключится в демо-режим
r.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, mode: 'mysql' }); }
  catch (e) { res.json({ ok: false, mode: 'demo', error: e.code || e.message }); }
});

r.post('/auth/login', h(async req => {
  const { login, password } = req.body || {};
  const [[u]] = await pool.query('SELECT * FROM employees WHERE login = ?', [login]);
  if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash))) throw new HttpError(401, 'Неверный логин или пароль');
  return { token: sign(u), user: { id: u.employee_id, name: u.full_name, role: u.role, position: u.position } };
}));

r.use(requireAuth);

// ---------- Справочники ----------

r.get('/meta', h(async () => {
  const [categories] = await pool.query('SELECT * FROM categories ORDER BY name');
  const [manufacturers] = await pool.query('SELECT * FROM manufacturers ORDER BY name');
  const [zones] = await pool.query('SELECT * FROM storage_zones ORDER BY code');
  const [suppliers] = await pool.query('SELECT * FROM suppliers ORDER BY name');
  const [pharmacies] = await pool.query('SELECT * FROM pharmacies ORDER BY name');
  const [employees] = await pool.query('SELECT employee_id, full_name, position, login, role FROM employees ORDER BY employee_id');
  return { categories, manufacturers, zones, suppliers, pharmacies, employees };
}));

r.post('/suppliers', allow('admin'), h(async req => {
  const { name, inn, license_no, phone, address } = req.body;
  if (!name || !/^\d{9}$/.test(inn || '') || !license_no) throw new HttpError(400, 'Укажите название, ИНН из 9 цифр и номер лицензии');
  const [res] = await pool.query('INSERT INTO suppliers (name, inn, license_no, phone, address) VALUES (?,?,?,?,?)', [name, inn, license_no, phone || null, address || null]);
  return { id: res.insertId };
}));

r.post('/pharmacies', allow('admin'), h(async req => {
  const { name, address, phone, license_no } = req.body;
  if (!name || !address || !license_no) throw new HttpError(400, 'Укажите название, адрес и номер лицензии');
  const [res] = await pool.query('INSERT INTO pharmacies (name, address, phone, license_no) VALUES (?,?,?,?)', [name, address, phone || null, license_no]);
  return { id: res.insertId };
}));

// ---------- Препараты ----------

r.get('/medicines', h(async () => {
  const [rows] = await pool.query(`
    SELECT m.*, c.name AS category, mf.name AS manufacturer, mf.country,
           s.available, s.in_quarantine, s.expired, s.nearest_expiry
    FROM medicines m
    JOIN categories c     ON c.category_id = m.category_id
    JOIN manufacturers mf ON mf.manufacturer_id = m.manufacturer_id
    JOIN v_stock s        ON s.medicine_id = m.medicine_id
    ORDER BY m.trade_name`);
  return rows;
}));

r.post('/medicines', allow('admin'), h(async req => {
  const b = req.body;
  if (!b.trade_name || !b.inn_name || !b.dosage_form) throw new HttpError(400, 'Заполните название, МНН и лекарственную форму');
  const [res] = await pool.query(
    `INSERT INTO medicines (trade_name, inn_name, dosage_form, dosage, pack_size, is_prescription, required_zone_type, category_id, manufacturer_id)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [b.trade_name, b.inn_name, b.dosage_form, b.dosage || null, int(b.pack_size, 'Кол-во в упаковке'), b.is_prescription ? 1 : 0,
      b.required_zone_type || 'общая', int(b.category_id, 'Группа'), int(b.manufacturer_id, 'Производитель')]);
  return { id: res.insertId };
}));

// ---------- Партии ----------

const BATCH_SELECT = `
  SELECT b.*, m.trade_name, m.dosage, m.required_zone_type, z.code AS zone_code, z.zone_type,
         DATEDIFF(b.expiry_date, CURDATE()) AS days_left
  FROM batches b
  JOIN medicines m     ON m.medicine_id = b.medicine_id
  JOIN storage_zones z ON z.zone_id = b.zone_id`;

r.get('/batches', h(async req => {
  const where = [], args = [];
  if (req.query.status) { where.push('b.status = ?'); args.push(req.query.status); }
  if (req.query.medicine_id) { where.push('b.medicine_id = ?'); args.push(req.query.medicine_id); }
  if (req.query.in_stock === '1') where.push('b.quantity > 0');
  const [rows] = await pool.query(`${BATCH_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.trade_name, b.expiry_date`, args);
  return rows;
}));

// Провизор меняет статус партии. При статусе «годна» партия переносится в зону нужного типа.
r.patch('/batches/:id/status', allow('admin', 'pharmacist'), h(async req => {
  const id = int(req.params.id, 'Партия');
  const { status } = req.body;
  if (!['годна', 'заблокирована', 'карантин'].includes(status)) throw new HttpError(400, 'Неизвестный статус');
  return tx(async c => {
    const [[b]] = await c.query(`${BATCH_SELECT} WHERE b.batch_id = ? FOR UPDATE`, [id]);
    if (!b) throw new HttpError(404, 'Партия не найдена');
    let zoneId = b.zone_id;
    if (status === 'годна') {
      if (b.days_left <= 0) throw new HttpError(400, 'Нельзя допустить партию с истёкшим сроком годности');
      if (req.body.zone_id) zoneId = int(req.body.zone_id, 'Зона');
      else if (b.zone_type !== b.required_zone_type) {
        const [[z]] = await c.query('SELECT zone_id FROM storage_zones WHERE zone_type = ? ORDER BY code LIMIT 1', [b.required_zone_type]);
        if (!z) throw new HttpError(400, `На складе нет зоны типа «${b.required_zone_type}»`);
        zoneId = z.zone_id;
      }
      const [[z]] = await c.query('SELECT zone_type FROM storage_zones WHERE zone_id = ?', [zoneId]);
      if (!z || z.zone_type !== b.required_zone_type) throw new HttpError(400, `Препарат требует зону «${b.required_zone_type}»`);
    }
    await c.query('UPDATE batches SET status = ?, zone_id = ? WHERE batch_id = ?', [status, zoneId, id]);
    return { ok: true };
  });
}));

// ---------- Приход ----------

r.get('/receipts', h(async () => {
  const [rows] = await pool.query(`
    SELECT r.receipt_id, r.invoice_no, r.receipt_date, s.name AS supplier, e.full_name AS employee,
           COUNT(ri.item_id) AS line_count, SUM(ri.quantity * ri.price) AS total
    FROM receipts r
    JOIN suppliers s ON s.supplier_id = r.supplier_id
    JOIN employees e ON e.employee_id = r.employee_id
    JOIN receipt_items ri ON ri.receipt_id = r.receipt_id
    GROUP BY r.receipt_id, r.invoice_no, r.receipt_date, s.name, e.full_name ORDER BY r.receipt_date DESC`);
  return rows;
}));

r.get('/receipts/:id', h(async req => {
  const [items] = await pool.query(`
    SELECT ri.*, b.series_no, b.expiry_date, m.trade_name, m.dosage
    FROM receipt_items ri JOIN batches b ON b.batch_id = ri.batch_id JOIN medicines m ON m.medicine_id = b.medicine_id
    WHERE ri.receipt_id = ?`, [req.params.id]);
  return items;
}));

r.post('/receipts', allow('admin', 'storekeeper'), h(async req => {
  const { supplier_id, invoice_no, items } = req.body;
  if (!invoice_no) throw new HttpError(400, 'Укажите номер накладной');
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Добавьте хотя бы одну строку');
  return tx(async c => {
    const [[q]] = await c.query("SELECT zone_id FROM storage_zones WHERE zone_type = 'карантин' ORDER BY code LIMIT 1");
    if (!q) throw new HttpError(400, 'На складе нет зоны карантина');
    const [rec] = await c.query('INSERT INTO receipts (invoice_no, supplier_id, employee_id) VALUES (?,?,?)',
      [invoice_no, int(supplier_id, 'Поставщик'), req.user.id]);
    for (const it of items) {
      const qty = int(it.quantity, 'Количество');
      const price = Number(it.price);
      if (!(price >= 0)) throw new HttpError(400, 'Неверная цена');
      if (!it.series_no || !it.manufacture_date || !it.expiry_date) throw new HttpError(400, 'Укажите серию и даты для каждой строки');
      if (it.expiry_date <= it.manufacture_date) throw new HttpError(400, `Серия ${it.series_no}: срок годности раньше даты производства`);
      const [[exist]] = await c.query('SELECT batch_id FROM batches WHERE medicine_id = ? AND series_no = ? FOR UPDATE', [it.medicine_id, it.series_no]);
      let batchId;
      if (exist) {
        batchId = exist.batch_id;
        await c.query('UPDATE batches SET quantity = quantity + ? WHERE batch_id = ?', [qty, batchId]);
      } else {
        const [b] = await c.query(
          `INSERT INTO batches (medicine_id, series_no, manufacture_date, expiry_date, purchase_price, quantity, zone_id, status)
           VALUES (?,?,?,?,?,?,?,'карантин')`,
          [int(it.medicine_id, 'Препарат'), it.series_no, it.manufacture_date, it.expiry_date, price, qty, q.zone_id]);
        batchId = b.insertId;
      }
      await c.query('INSERT INTO receipt_items (receipt_id, batch_id, quantity, price) VALUES (?,?,?,?)', [rec.insertId, batchId, qty, price]);
    }
    return { id: rec.insertId };
  });
}));

// ---------- Отгрузка (подбор партий по FEFO) ----------

async function allocateFEFO(c, items, lock) {
  const plan = [];
  for (const it of items) {
    const medId = int(it.medicine_id, 'Препарат');
    let need = int(it.quantity, 'Количество');
    const [batches] = await c.query(`
      SELECT b.batch_id, b.series_no, b.expiry_date, b.quantity, b.purchase_price, m.trade_name
      FROM batches b JOIN medicines m ON m.medicine_id = b.medicine_id
      WHERE b.medicine_id = ? AND b.status = 'годна' AND b.quantity > 0 AND b.expiry_date > CURDATE()
      ORDER BY b.expiry_date ASC ${lock ? 'FOR UPDATE' : ''}`, [medId]);
    const available = batches.reduce((s, b) => s + b.quantity, 0);
    if (available < need) {
      const [[m]] = await c.query('SELECT trade_name FROM medicines WHERE medicine_id = ?', [medId]);
      throw new HttpError(400, `Недостаточно «${m ? m.trade_name : medId}»: нужно ${need}, доступно ${available}`);
    }
    for (const b of batches) {
      if (!need) break;
      const take = Math.min(need, b.quantity);
      plan.push({ batch_id: b.batch_id, trade_name: b.trade_name, series_no: b.series_no, expiry_date: b.expiry_date,
        quantity: take, price: Math.round(b.purchase_price * MARKUP) });
      need -= take;
    }
  }
  return plan;
}

r.post('/shipments/preview', h(async req => {
  const conn = await pool.getConnection();
  try { return await allocateFEFO(conn, req.body.items || [], false); } finally { conn.release(); }
}));

r.get('/shipments', h(async () => {
  const [rows] = await pool.query(`
    SELECT s.shipment_id, s.shipment_date, s.status, p.name AS pharmacy, e.full_name AS employee,
           COUNT(si.item_id) AS line_count, SUM(si.quantity * si.price) AS total
    FROM shipments s
    JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
    JOIN employees e  ON e.employee_id = s.employee_id
    JOIN shipment_items si ON si.shipment_id = s.shipment_id
    GROUP BY s.shipment_id, s.shipment_date, s.status, p.name, e.full_name ORDER BY s.shipment_date DESC`);
  return rows;
}));

r.get('/shipments/:id', h(async req => {
  const [items] = await pool.query(`
    SELECT si.*, b.series_no, b.expiry_date, m.trade_name, m.dosage
    FROM shipment_items si JOIN batches b ON b.batch_id = si.batch_id JOIN medicines m ON m.medicine_id = b.medicine_id
    WHERE si.shipment_id = ?`, [req.params.id]);
  return items;
}));

r.post('/shipments', allow('admin', 'storekeeper'), h(async req => {
  const { pharmacy_id, items } = req.body;
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Добавьте хотя бы одну строку');
  return tx(async c => {
    const plan = await allocateFEFO(c, items, true);
    const [s] = await c.query("INSERT INTO shipments (pharmacy_id, status, employee_id) VALUES (?, 'отгружена', ?)",
      [int(pharmacy_id, 'Аптека'), req.user.id]);
    for (const p of plan) {
      await c.query('INSERT INTO shipment_items (shipment_id, batch_id, quantity, price) VALUES (?,?,?,?)', [s.insertId, p.batch_id, p.quantity, p.price]);
      await c.query('UPDATE batches SET quantity = quantity - ? WHERE batch_id = ?', [p.quantity, p.batch_id]);
    }
    return { id: s.insertId, plan };
  });
}));

// ---------- Списание ----------

r.get('/write-offs', h(async () => {
  const [rows] = await pool.query(`
    SELECT w.*, b.series_no, b.purchase_price, m.trade_name, m.dosage, e.full_name AS employee,
           w.quantity * b.purchase_price AS loss
    FROM write_offs w
    JOIN batches b   ON b.batch_id = w.batch_id
    JOIN medicines m ON m.medicine_id = b.medicine_id
    JOIN employees e ON e.employee_id = w.employee_id
    ORDER BY w.write_off_date DESC, w.write_off_id DESC`);
  return rows;
}));

r.post('/write-offs', allow('admin', 'pharmacist'), h(async req => {
  const batchId = int(req.body.batch_id, 'Партия');
  const qty = int(req.body.quantity, 'Количество');
  const reason = req.body.reason;
  if (!['истёк срок', 'брак', 'бой', 'изъятие'].includes(reason)) throw new HttpError(400, 'Укажите причину списания');
  return tx(async c => {
    const [[b]] = await c.query('SELECT quantity FROM batches WHERE batch_id = ? FOR UPDATE', [batchId]);
    if (!b) throw new HttpError(404, 'Партия не найдена');
    if (b.quantity < qty) throw new HttpError(400, `В партии только ${b.quantity} уп.`);
    await c.query('INSERT INTO write_offs (batch_id, quantity, reason, write_off_date, employee_id) VALUES (?,?,?,CURDATE(),?)', [batchId, qty, reason, req.user.id]);
    await c.query('UPDATE batches SET quantity = quantity - ? WHERE batch_id = ?', [qty, batchId]);
    return { ok: true };
  });
}));

// ---------- Отчёты ----------

r.get('/dashboard', h(async () => {
  const [[t]] = await pool.query(`
    SELECT (SELECT COUNT(*) FROM medicines) AS medicines,
           (SELECT COUNT(*) FROM batches WHERE quantity > 0) AS batches,
           (SELECT COALESCE(SUM(quantity),0) FROM batches WHERE status = 'годна' AND expiry_date > CURDATE()) AS units,
           (SELECT COALESCE(SUM(quantity * purchase_price),0) FROM batches WHERE status = 'годна' AND expiry_date > CURDATE()) AS stock_value,
           (SELECT COUNT(*) FROM batches WHERE status = 'карантин' AND quantity > 0) AS quarantine,
           (SELECT COUNT(*) FROM batches WHERE quantity > 0 AND expiry_date <= CURDATE()) AS expired,
           (SELECT COUNT(*) FROM batches WHERE quantity > 0 AND expiry_date > CURDATE() AND expiry_date <= CURDATE() + INTERVAL 30 DAY) AS expiring`);
  const [byPharmacy] = await pool.query(`
    SELECT p.name, SUM(si.quantity * si.price) AS total
    FROM shipments s JOIN shipment_items si ON si.shipment_id = s.shipment_id JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
    WHERE s.shipment_date >= CURDATE() - INTERVAL 90 DAY
    GROUP BY p.pharmacy_id, p.name ORDER BY total DESC`);
  return { totals: t, byPharmacy };
}));

r.get('/reports/expiring', h(async req => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 3650);
  const [rows] = await pool.query(`
    ${BATCH_SELECT}
    WHERE b.quantity > 0 AND b.expiry_date <= CURDATE() + INTERVAL ? DAY
    ORDER BY b.expiry_date`, [days]);
  return rows;
}));

r.get('/reports/series', h(async req => {
  const series = String(req.query.series || '').trim();
  const [batches] = await pool.query(`${BATCH_SELECT} WHERE b.series_no = ?`, [series]);
  if (!batches.length) return { batch: null, receipts: [], shipments: [], writeOffs: [] };
  const id = batches[0].batch_id;
  const [receipts] = await pool.query(`
    SELECT r.receipt_date AS date, r.invoice_no, s.name AS supplier, ri.quantity
    FROM receipt_items ri JOIN receipts r ON r.receipt_id = ri.receipt_id JOIN suppliers s ON s.supplier_id = r.supplier_id
    WHERE ri.batch_id = ? ORDER BY r.receipt_date`, [id]);
  const [shipments] = await pool.query(`
    SELECT s.shipment_date AS date, s.shipment_id, p.name AS pharmacy, p.phone, si.quantity
    FROM shipment_items si JOIN shipments s ON s.shipment_id = si.shipment_id JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
    WHERE si.batch_id = ? ORDER BY s.shipment_date`, [id]);
  const [writeOffs] = await pool.query('SELECT write_off_date AS date, reason, quantity FROM write_offs WHERE batch_id = ? ORDER BY write_off_date', [id]);
  return { batch: batches[0], receipts, shipments, writeOffs };
}));

r.get('/reports/by-pharmacy', h(async req => {
  const from = req.query.from || '2000-01-01', to = req.query.to || '2999-12-31';
  const [rows] = await pool.query(`
    SELECT p.name, COUNT(DISTINCT s.shipment_id) AS shipments, SUM(si.quantity) AS units, SUM(si.quantity * si.price) AS total
    FROM shipments s JOIN shipment_items si ON si.shipment_id = s.shipment_id JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
    WHERE DATE(s.shipment_date) BETWEEN ? AND ?
    GROUP BY p.pharmacy_id, p.name ORDER BY total DESC`, [from, to]);
  return rows;
}));

r.get('/reports/write-offs', h(async req => {
  const from = req.query.from || '2000-01-01', to = req.query.to || '2999-12-31';
  const [rows] = await pool.query(`
    SELECT w.reason, COUNT(*) AS acts, SUM(w.quantity) AS units, SUM(w.quantity * b.purchase_price) AS loss
    FROM write_offs w JOIN batches b ON b.batch_id = w.batch_id
    WHERE w.write_off_date BETWEEN ? AND ?
    GROUP BY w.reason ORDER BY loss DESC`, [from, to]);
  return rows;
}));

// ---------- Обработка ошибок ----------

r.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'Такая запись уже существует' });
  if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ error: 'Ссылка на несуществующую запись' });
  console.error(err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

module.exports = r;
