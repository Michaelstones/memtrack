import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql, { type Pool } from "mysql2/promise";

const globalForDb = globalThis as unknown as {
  __memtrackPool?: Pool;
  __memtrackDb?: MySql2Database;
  __memtrackSchemaReady?: Promise<void>;
};

export function isMysqlConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;

  if (!globalForDb.__memtrackPool) {
    const sslSetting = process.env.DB_SSL?.trim().toLowerCase();
    const sslCa = process.env.DB_SSL_CA?.replace(/\\n/g, "\n").trim();
    const serverPublicKey = process.env.DB_SERVER_PUBLIC_KEY?.replace(
      /\\n/g,
      "\n"
    ).trim();
    const needsSsl =
      sslSetting === "true" ||
      (sslSetting !== "false" &&
        (Boolean(sslCa) ||
          url.includes("ssl=") ||
          url.includes("psdb.cloud") ||
          url.includes("aivencloud.com") ||
          url.includes("tidbcloud.com")));

    globalForDb.__memtrackPool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: 10,
      ...(needsSsl
        ? {
            ssl: {
              rejectUnauthorized:
                process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false",
              ...(sslCa ? { ca: sslCa } : {}),
            },
          }
        : {}),
      ...(serverPublicKey ? { serverPublicKey } : {}),
    });
  }

  return globalForDb.__memtrackPool;
}

export function getDb(): MySql2Database | null {
  const pool = getPool();
  if (!pool) return null;

  if (!globalForDb.__memtrackDb) {
    globalForDb.__memtrackDb = drizzle(pool);
  }
  return globalForDb.__memtrackDb;
}

/**
 * Ensures the meme_tokens table exists when connecting to a fresh MySQL database.
 */
export async function ensureMysqlSchema(): Promise<void> {
  const pool = getPool();
  if (!pool) return;

  if (!globalForDb.__memtrackSchemaReady) {
    globalForDb.__memtrackSchemaReady = pool
      .query(`
        CREATE TABLE IF NOT EXISTS meme_tokens (
          id VARCHAR(36) PRIMARY KEY,
          address VARCHAR(64) NOT NULL UNIQUE,
          name VARCHAR(120) NOT NULL,
          symbol VARCHAR(32) NOT NULL,
          price_usd DOUBLE NOT NULL DEFAULT 0,
          market_cap DOUBLE NOT NULL DEFAULT 0,
          fdv DOUBLE NOT NULL DEFAULT 0,
          liquidity_usd DOUBLE NOT NULL DEFAULT 0,
          volume_24h DOUBLE NOT NULL DEFAULT 0,
          price_change_5m DOUBLE NULL,
          price_change_1h DOUBLE NULL,
          dex_id VARCHAR(48) NOT NULL DEFAULT 'unknown',
          pair_address VARCHAR(64) NOT NULL DEFAULT '',
          dexscreener_url VARCHAR(2048) NOT NULL DEFAULT '',
          image_url VARCHAR(2048) NULL,
          pair_created_at BIGINT NOT NULL DEFAULT 0,
          risk_level VARCHAR(16) NOT NULL DEFAULT 'unknown',
          risk_score INT NULL,
          risk_flags JSON NOT NULL,
          source VARCHAR(16) NOT NULL DEFAULT 'sync',
          alerts_sent INT NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `)
      .then(() =>
        pool.query(`
          CREATE TABLE IF NOT EXISTS telegram_subscribers (
            chat_id VARCHAR(32) PRIMARY KEY,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `)
      )
      .then(() =>
        Promise.all([
          pool.query(`
            CREATE TABLE IF NOT EXISTS telegram_premium_subscriptions (
              chat_id VARCHAR(32) PRIMARY KEY,
              expires_at BIGINT NOT NULL,
              charge_id VARCHAR(128) NOT NULL,
              is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
              updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
          `),
          pool.query(`
            CREATE TABLE IF NOT EXISTS telegram_star_payments (
              charge_id VARCHAR(128) PRIMARY KEY,
              chat_id VARCHAR(32) NOT NULL,
              amount INT NOT NULL,
              invoice_payload VARCHAR(128) NOT NULL,
              subscription_expires_at BIGINT NOT NULL,
              created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
          `),
          pool.query(`
            CREATE TABLE IF NOT EXISTS telegram_alert_preferences (
              chat_id VARCHAR(32) PRIMARY KEY,
              profile VARCHAR(16) NOT NULL DEFAULT 'balanced',
              updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
          `),
          pool.query(`
            CREATE TABLE IF NOT EXISTS telegram_wallet_monitors (
              chat_id VARCHAR(32) NOT NULL,
              wallet_address VARCHAR(64) NOT NULL,
              created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (chat_id, wallet_address)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
          `),
          pool.query(`
            CREATE TABLE IF NOT EXISTS telegram_wallet_launch_deliveries (
              chat_id VARCHAR(32) NOT NULL,
              signature VARCHAR(128) NOT NULL,
              mint_address VARCHAR(64) NOT NULL,
              created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (chat_id, signature, mint_address)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
          `),
        ])
      )
      .then(() => undefined)
      .catch((err) => {
        globalForDb.__memtrackSchemaReady = undefined;
        throw err;
      });
  }

  await globalForDb.__memtrackSchemaReady;
}
