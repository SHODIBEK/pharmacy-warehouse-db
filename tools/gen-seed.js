// Генерирует database/seed.sql из docs/js/seed-data.js
// Запуск: npm run seed:gen
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const S = require('../docs/js/seed-data.js');

const { qty, MARKUP } = S.build();
const q = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const day = n => `DATE_ADD(CURDATE(), INTERVAL ${n} DAY)`;
const dt = (n, h = 10) => `TIMESTAMP(DATE_ADD(CURDATE(), INTERVAL ${n} DAY), '${String(h).padStart(2, '0')}:30:00')`;
const ins = (table, cols, rows) => `INSERT INTO ${table} (${cols.join(', ')}) VALUES\n` + rows.map(r => '  (' + r.join(', ') + ')').join(',\n') + ';\n';
const price = b => S.batches.find(x => x[0] === b)[5];

let out = `-- Тестовые данные для базы pharmacy_warehouse
-- Сгенерировано скриптом tools/gen-seed.js — не редактируйте вручную.
-- Даты считаются от текущей даты, поэтому данные всегда «свежие».
USE pharmacy_warehouse;
SET NAMES utf8mb4;

`;
out += ins('categories', ['category_id', 'name', 'description'], S.categories.map(r => r.map(q)));
out += ins('manufacturers', ['manufacturer_id', 'name', 'country'], S.manufacturers.map(r => r.map(q)));
out += ins('storage_zones', ['zone_id', 'code', 'zone_type', 'temp_min', 'temp_max'], S.zones.map(r => r.map(q)));
out += ins('medicines', ['medicine_id', 'trade_name', 'inn_name', 'dosage_form', 'dosage', 'pack_size', 'is_prescription', 'required_zone_type', 'category_id', 'manufacturer_id'], S.medicines.map(r => r.map(q)));
out += ins('suppliers', ['supplier_id', 'name', 'inn', 'license_no', 'phone', 'address'], S.suppliers.map(r => r.map(q)));
out += ins('pharmacies', ['pharmacy_id', 'name', 'address', 'phone', 'license_no'], S.pharmacies.map(r => r.map(q)));
out += '-- Пароли: admin/admin123, pharmacist/pharm123, storekeeper/store123\n';
out += ins('employees', ['employee_id', 'full_name', 'position', 'login', 'password_hash', 'role'],
  S.employees.map(([id, fio, pos, login, pass, role]) => [id, q(fio), q(pos), q(login), q(bcrypt.hashSync(pass, 10)), q(role)]));
out += ins('batches', ['batch_id', 'medicine_id', 'series_no', 'manufacture_date', 'expiry_date', 'purchase_price', 'quantity', 'zone_id', 'status'],
  S.batches.map(([id, m, s, mf, ex, pr, z, st]) => [id, m, q(s), day(mf), day(ex), pr.toFixed(2), qty[id], z, q(st)]));
out += ins('receipts', ['receipt_id', 'invoice_no', 'receipt_date', 'supplier_id', 'employee_id'],
  S.receipts.map(([id, no, d, sup, emp]) => [id, q(no), dt(d, 9), sup, emp]));
let ri = 0;
out += ins('receipt_items', ['item_id', 'receipt_id', 'batch_id', 'quantity', 'price'],
  S.receipts.flatMap(([id, , , , , lines]) => lines.map(([b, n]) => [++ri, id, b, n, price(b).toFixed(2)])));
out += ins('shipments', ['shipment_id', 'pharmacy_id', 'shipment_date', 'status', 'employee_id'],
  S.shipments.map(([id, ph, d, emp]) => [id, ph, dt(d, 14), q('отгружена'), emp]));
let si = 0;
out += ins('shipment_items', ['item_id', 'shipment_id', 'batch_id', 'quantity', 'price'],
  S.shipments.flatMap(([id, , , , lines]) => lines.map(([b, n]) => [++si, id, b, n, Math.round(price(b) * MARKUP).toFixed(2)])));
out += ins('write_offs', ['write_off_id', 'batch_id', 'quantity', 'reason', 'write_off_date', 'employee_id'],
  S.writeOffs.map(([id, b, n, r, d, emp]) => [id, b, n, q(r), day(d), emp]));

fs.writeFileSync(path.join(__dirname, '..', 'database', 'seed.sql'), out);
console.log('database/seed.sql записан');
