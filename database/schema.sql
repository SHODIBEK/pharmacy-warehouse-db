-- =============================================================
-- База данных системы управления аптечным складом
-- СУБД: MySQL 8.0 (проверено также на MariaDB 10.11)
-- Тема №19, дисциплина «Базы данных»
-- =============================================================

SET NAMES utf8mb4;

DROP DATABASE IF EXISTS pharmacy_warehouse;
CREATE DATABASE pharmacy_warehouse CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE pharmacy_warehouse;

-- ---------- Справочники ----------

CREATE TABLE categories (
  category_id  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(100) NOT NULL UNIQUE,
  description  TEXT NULL
) ENGINE=InnoDB;

CREATE TABLE manufacturers (
  manufacturer_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name            VARCHAR(150) NOT NULL,
  country         VARCHAR(60)  NOT NULL
) ENGINE=InnoDB;

CREATE TABLE storage_zones (
  zone_id    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code       VARCHAR(10) NOT NULL UNIQUE,
  zone_type  ENUM('общая','прохладная','холодильная','сейфовая','карантин') NOT NULL,
  temp_min   DECIMAL(4,1) NOT NULL,
  temp_max   DECIMAL(4,1) NOT NULL,
  CONSTRAINT chk_zone_temp CHECK (temp_min < temp_max)
) ENGINE=InnoDB;

CREATE TABLE medicines (
  medicine_id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  trade_name         VARCHAR(150) NOT NULL,
  inn_name           VARCHAR(150) NOT NULL,
  dosage_form        VARCHAR(50)  NOT NULL,
  dosage             VARCHAR(50)  NULL,
  pack_size          SMALLINT UNSIGNED NOT NULL,
  is_prescription    BOOLEAN NOT NULL DEFAULT FALSE,
  required_zone_type ENUM('общая','прохладная','холодильная','сейфовая') NOT NULL DEFAULT 'общая',
  category_id        INT UNSIGNED NOT NULL,
  manufacturer_id    INT UNSIGNED NOT NULL,
  CONSTRAINT fk_med_category     FOREIGN KEY (category_id)     REFERENCES categories(category_id),
  CONSTRAINT fk_med_manufacturer FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(manufacturer_id),
  CONSTRAINT chk_pack CHECK (pack_size > 0),
  INDEX idx_med_name (trade_name)
) ENGINE=InnoDB;

CREATE TABLE suppliers (
  supplier_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(150) NOT NULL,
  inn         CHAR(9)      NOT NULL UNIQUE,
  license_no  VARCHAR(30)  NOT NULL,
  phone       VARCHAR(20)  NULL,
  address     VARCHAR(255) NULL
) ENGINE=InnoDB;

CREATE TABLE pharmacies (
  pharmacy_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(150) NOT NULL,
  address     VARCHAR(255) NOT NULL,
  phone       VARCHAR(20)  NULL,
  license_no  VARCHAR(30)  NOT NULL
) ENGINE=InnoDB;

CREATE TABLE employees (
  employee_id   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name     VARCHAR(120) NOT NULL,
  position      VARCHAR(60)  NOT NULL,
  login         VARCHAR(40)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('admin','pharmacist','storekeeper') NOT NULL
) ENGINE=InnoDB;

-- ---------- Партии ----------

CREATE TABLE batches (
  batch_id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  medicine_id      INT UNSIGNED NOT NULL,
  series_no        VARCHAR(30)  NOT NULL,
  manufacture_date DATE NOT NULL,
  expiry_date      DATE NOT NULL,
  purchase_price   DECIMAL(12,2) NOT NULL,
  quantity         INT UNSIGNED NOT NULL DEFAULT 0,
  zone_id          INT UNSIGNED NOT NULL,
  status           ENUM('карантин','годна','заблокирована') NOT NULL DEFAULT 'карантин',
  CONSTRAINT fk_batch_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(medicine_id),
  CONSTRAINT fk_batch_zone     FOREIGN KEY (zone_id)     REFERENCES storage_zones(zone_id),
  CONSTRAINT uq_batch_series   UNIQUE (medicine_id, series_no),
  CONSTRAINT chk_batch_dates   CHECK (expiry_date > manufacture_date),
  CONSTRAINT chk_batch_price   CHECK (purchase_price >= 0),
  INDEX idx_batch_expiry (expiry_date)
) ENGINE=InnoDB;

-- ---------- Документы ----------

CREATE TABLE receipts (
  receipt_id   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_no   VARCHAR(30) NOT NULL,
  receipt_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  supplier_id  INT UNSIGNED NOT NULL,
  employee_id  INT UNSIGNED NOT NULL,
  CONSTRAINT fk_rec_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(supplier_id),
  CONSTRAINT fk_rec_employee FOREIGN KEY (employee_id) REFERENCES employees(employee_id)
) ENGINE=InnoDB;

CREATE TABLE receipt_items (
  item_id    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  receipt_id INT UNSIGNED NOT NULL,
  batch_id   INT UNSIGNED NOT NULL,
  quantity   INT UNSIGNED NOT NULL,
  price      DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_ri_receipt FOREIGN KEY (receipt_id) REFERENCES receipts(receipt_id) ON DELETE CASCADE,
  CONSTRAINT fk_ri_batch   FOREIGN KEY (batch_id)   REFERENCES batches(batch_id),
  CONSTRAINT chk_ri_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE shipments (
  shipment_id   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  pharmacy_id   INT UNSIGNED NOT NULL,
  shipment_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status        ENUM('новая','собрана','отгружена','отменена') NOT NULL DEFAULT 'новая',
  employee_id   INT UNSIGNED NOT NULL,
  CONSTRAINT fk_sh_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(pharmacy_id),
  CONSTRAINT fk_sh_employee FOREIGN KEY (employee_id) REFERENCES employees(employee_id)
) ENGINE=InnoDB;

CREATE TABLE shipment_items (
  item_id     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shipment_id INT UNSIGNED NOT NULL,
  batch_id    INT UNSIGNED NOT NULL,
  quantity    INT UNSIGNED NOT NULL,
  price       DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_si_shipment FOREIGN KEY (shipment_id) REFERENCES shipments(shipment_id) ON DELETE CASCADE,
  CONSTRAINT fk_si_batch    FOREIGN KEY (batch_id)    REFERENCES batches(batch_id),
  CONSTRAINT chk_si_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE write_offs (
  write_off_id   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id       INT UNSIGNED NOT NULL,
  quantity       INT UNSIGNED NOT NULL,
  reason         ENUM('истёк срок','брак','бой','изъятие') NOT NULL,
  write_off_date DATE NOT NULL,
  employee_id    INT UNSIGNED NOT NULL,
  CONSTRAINT fk_wo_batch    FOREIGN KEY (batch_id)    REFERENCES batches(batch_id),
  CONSTRAINT fk_wo_employee FOREIGN KEY (employee_id) REFERENCES employees(employee_id),
  CONSTRAINT chk_wo_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

-- ---------- Представление: остатки по препаратам ----------

CREATE VIEW v_stock AS
SELECT m.medicine_id,
       m.trade_name,
       m.dosage,
       m.dosage_form,
       c.name AS category,
       COALESCE(SUM(CASE WHEN b.status = 'годна' AND b.expiry_date > CURDATE() THEN b.quantity END), 0) AS available,
       COALESCE(SUM(CASE WHEN b.status = 'карантин' THEN b.quantity END), 0) AS in_quarantine,
       COALESCE(SUM(CASE WHEN b.expiry_date <= CURDATE() THEN b.quantity END), 0) AS expired,
       MIN(CASE WHEN b.quantity > 0 AND b.status = 'годна' AND b.expiry_date > CURDATE() THEN b.expiry_date END) AS nearest_expiry
FROM medicines m
JOIN categories c ON c.category_id = m.category_id
LEFT JOIN batches b ON b.medicine_id = m.medicine_id
GROUP BY m.medicine_id, m.trade_name, m.dosage, m.dosage_form, c.name;
