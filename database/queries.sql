-- Основные запросы системы управления аптечным складом
-- (те же запросы выполняет сервер в server/routes.js)
USE pharmacy_warehouse;

-- 1. Остатки по препаратам (представление v_stock)
SELECT trade_name, dosage, available, in_quarantine, expired, nearest_expiry
FROM v_stock
ORDER BY trade_name;

-- 2. Партии, срок годности которых истекает в ближайшие 30 дней
SELECT m.trade_name, b.series_no, b.expiry_date,
       DATEDIFF(b.expiry_date, CURDATE()) AS days_left, b.quantity
FROM batches b
JOIN medicines m ON m.medicine_id = b.medicine_id
WHERE b.quantity > 0
  AND b.expiry_date <= CURDATE() + INTERVAL 30 DAY
ORDER BY b.expiry_date;

-- 3. Подбор партий для отгрузки по принципу FEFO (препарат с id = 2)
SELECT batch_id, series_no, expiry_date, quantity
FROM batches
WHERE medicine_id = 2
  AND status = 'годна'
  AND quantity > 0
  AND expiry_date > CURDATE()
ORDER BY expiry_date ASC;

-- 4. Движение серии: куда отгружена серия PR2405 (при отзыве с рынка)
SELECT p.name AS pharmacy, p.phone, s.shipment_date, si.quantity
FROM shipment_items si
JOIN shipments s  ON s.shipment_id = si.shipment_id
JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
JOIN batches b    ON b.batch_id = si.batch_id
WHERE b.series_no = 'PR2405'
ORDER BY s.shipment_date;

-- 5. Сумма отгрузок по аптекам за последние 90 дней
SELECT p.name, COUNT(DISTINCT s.shipment_id) AS shipments,
       SUM(si.quantity) AS units, SUM(si.quantity * si.price) AS total
FROM shipments s
JOIN shipment_items si ON si.shipment_id = s.shipment_id
JOIN pharmacies p      ON p.pharmacy_id = s.pharmacy_id
WHERE s.shipment_date >= CURDATE() - INTERVAL 90 DAY
GROUP BY p.pharmacy_id, p.name
ORDER BY total DESC;

-- 6. Убытки от списаний по причинам
SELECT w.reason, COUNT(*) AS acts, SUM(w.quantity) AS units,
       SUM(w.quantity * b.purchase_price) AS loss
FROM write_offs w
JOIN batches b ON b.batch_id = w.batch_id
GROUP BY w.reason
ORDER BY loss DESC;

-- 7. Стоимость годного запаса по зонам хранения
SELECT z.code, z.zone_type, SUM(b.quantity) AS units,
       SUM(b.quantity * b.purchase_price) AS value
FROM batches b
JOIN storage_zones z ON z.zone_id = b.zone_id
WHERE b.status = 'годна' AND b.expiry_date > CURDATE()
GROUP BY z.zone_id, z.code, z.zone_type
ORDER BY z.code;

-- 8. Отгрузка как транзакция (пример): списать 10 уп. из партии 4 в аптеку 1
START TRANSACTION;
  SELECT quantity FROM batches WHERE batch_id = 4 FOR UPDATE;
  INSERT INTO shipments (pharmacy_id, status, employee_id) VALUES (1, 'отгружена', 3);
  INSERT INTO shipment_items (shipment_id, batch_id, quantity, price)
  VALUES (LAST_INSERT_ID(), 4, 10, 10925);
  UPDATE batches SET quantity = quantity - 10 WHERE batch_id = 4;
ROLLBACK; -- в примере откатываем, чтобы не менять данные
