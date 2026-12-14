const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'pharmacy_warehouse',
  charset: 'utf8mb4',
  connectionLimit: 10,
  dateStrings: true,          // даты отдаём строками 'YYYY-MM-DD', без сдвига часового пояса
  decimalNumbers: true,       // DECIMAL -> number
  // MySQL 8 по умолчанию использует caching_sha2_password: при входе без TLS
  // пароль передать нельзя. Включаем шифрование; сертификат MySQL самоподписанный,
  // поэтому его не проверяем (DB_SSL=off — отключить TLS).
  ssl: process.env.DB_SSL === 'off' ? undefined : { rejectUnauthorized: false },
});

// Выполнить функцию внутри транзакции. При ошибке — ROLLBACK.
async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { pool, tx };
