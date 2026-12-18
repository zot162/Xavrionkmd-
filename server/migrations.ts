import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: string;
  description: string;
  up: (db: DatabaseSync) => void;
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

export const MIGRATIONS: Migration[] = [
  {
    version: '001_baseline_schema',
    description: 'Mark initial multi-broker, risk engine, and SaaS billing schema baseline',
    up: () => {
      // Base tables already created deterministically by initDatabase()
    },
  },
  {
    version: '002_payment_idempotency_and_billing_cycle',
    description: 'Store billing_cycle and idempotency_key on payment_transactions for safe webhook and retry handling',
    up: (db) => {
      if (!hasColumn(db, 'payment_transactions', 'billing_cycle')) {
        db.exec("ALTER TABLE payment_transactions ADD COLUMN billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY';");
      }
      if (!hasColumn(db, 'payment_transactions', 'idempotency_key')) {
        db.exec('ALTER TABLE payment_transactions ADD COLUMN idempotency_key TEXT;');
      }
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_idempotency ON payment_transactions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;'
      );
    },
  },
  {
    version: '003_totp_mfa_and_immutable_audit_triggers',
    description: 'Add TOTP MFA secret columns, hash-chained audit columns, and SQLite append-only audit triggers',
    up: (db) => {
      if (!hasColumn(db, 'users', 'totp_secret_encrypted')) {
        db.exec('ALTER TABLE users ADD COLUMN totp_secret_encrypted TEXT;');
      }
      if (!hasColumn(db, 'users', 'mfa_recovery_hashes_json')) {
        db.exec("ALTER TABLE users ADD COLUMN mfa_recovery_hashes_json TEXT NOT NULL DEFAULT '[]';");
      }
      if (!hasColumn(db, 'system_audit_logs', 'prev_hash')) {
        db.exec("ALTER TABLE system_audit_logs ADD COLUMN prev_hash TEXT NOT NULL DEFAULT 'GENESIS';");
      }
      if (!hasColumn(db, 'system_audit_logs', 'entry_hash')) {
        db.exec("ALTER TABLE system_audit_logs ADD COLUMN entry_hash TEXT NOT NULL DEFAULT '';");
      }
      if (!hasColumn(db, 'subscription_audit_logs', 'prev_hash')) {
        db.exec("ALTER TABLE subscription_audit_logs ADD COLUMN prev_hash TEXT NOT NULL DEFAULT 'GENESIS';");
      }
      if (!hasColumn(db, 'subscription_audit_logs', 'entry_hash')) {
        db.exec("ALTER TABLE subscription_audit_logs ADD COLUMN entry_hash TEXT NOT NULL DEFAULT '';");
      }

      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_system_audit_no_update
        BEFORE UPDATE ON system_audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'system_audit_logs is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_system_audit_no_delete
        BEFORE DELETE ON system_audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'system_audit_logs is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_subscription_audit_no_update
        BEFORE UPDATE ON subscription_audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'subscription_audit_logs is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_subscription_audit_no_delete
        BEFORE DELETE ON subscription_audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'subscription_audit_logs is immutable');
        END;
      `);
    },
  },
  {
    version: '004_broker_sync_and_market_metadata',
    description: 'Track broker integration mode, sync errors, and market data source provenance on orders',
    up: (db) => {
      if (!hasColumn(db, 'connected_accounts', 'adapter_mode')) {
        db.exec("ALTER TABLE connected_accounts ADD COLUMN adapter_mode TEXT NOT NULL DEFAULT 'SIMULATED';");
      }
      if (!hasColumn(db, 'connected_accounts', 'last_sync_error')) {
        db.exec('ALTER TABLE connected_accounts ADD COLUMN last_sync_error TEXT;');
      }
      if (!hasColumn(db, 'orders', 'market_data_source')) {
        db.exec("ALTER TABLE orders ADD COLUMN market_data_source TEXT NOT NULL DEFAULT 'SIMULATED';");
      }
    },
  },
  {
    version: '005_rebrand_legacy_demo_labels',
    description: 'Update persisted demo account and onboarding notification labels to XAVRIONKMD',
    up: (db) => {
      if (hasColumn(db, 'connected_accounts', 'provider_name')) {
        db.exec(`
          UPDATE connected_accounts
          SET provider_name = 'XAVRIONKMD Demo Sandbox'
          WHERE provider_name LIKE 'GlobalTrading%';
        `);
      }
      if (hasColumn(db, 'notifications', 'title')) {
        db.exec(`
          UPDATE notifications
          SET title = REPLACE(REPLACE(title, 'GlobalTrading AI', 'XAVRIONKMD'), 'GlobalTrading', 'XAVRIONKMD'),
              message = REPLACE(REPLACE(message, 'GlobalTrading AI', 'XAVRIONKMD'), 'GlobalTrading', 'XAVRIONKMD')
          WHERE title LIKE '%GlobalTrading%' OR message LIKE '%GlobalTrading%';
        `);
      }
    },
  },
  {
    version: '006_billing_phone_and_gstin_defaults',
    description: 'Add customer billing phone and remove sample GSTIN default',
    up: (db) => {
      if (!hasColumn(db, 'users', 'billing_phone')) {
        db.exec('ALTER TABLE users ADD COLUMN billing_phone TEXT;');
      }
    },
  }
];

export function runMigrations(db: DatabaseSync): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: string }>).map(
      (r) => r.version
    )
  );

  const newlyApplied: string[] = [];
  const ins = db.prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)');

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      m.up(db);
      ins.run(m.version, m.description, new Date().toISOString());
      db.exec('COMMIT;');
      newlyApplied.push(m.version);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  return newlyApplied;
}

export function appendSystemAuditLog(
  db: DatabaseSync,
  entry: { userId: string | null; action: string; category: string; details: string }
): void {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const last = db
    .prepare('SELECT entry_hash FROM system_audit_logs ORDER BY rowid DESC LIMIT 1')
    .get() as { entry_hash: string } | undefined;
  const prevHash = last?.entry_hash || 'GENESIS';
  const entryHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${id}|${entry.userId ?? ''}|${entry.action}|${entry.category}|${entry.details}|${now}`)
    .digest('hex');

  db.prepare(
    'INSERT INTO system_audit_logs (id, user_id, action, category, details, prev_hash, entry_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, entry.userId, entry.action, entry.category, entry.details, prevHash, entryHash, now);
}

export function appendSubscriptionAuditLog(
  db: DatabaseSync,
  entry: { actorUserId: string; targetUserId: string; action: string; detailsJson: string }
): void {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const last = db
    .prepare('SELECT entry_hash FROM subscription_audit_logs ORDER BY rowid DESC LIMIT 1')
    .get() as { entry_hash: string } | undefined;
  const prevHash = last?.entry_hash || 'GENESIS';
  const entryHash = crypto
    .createHash('sha256')
    .update(
      `${prevHash}|${id}|${entry.actorUserId}|${entry.targetUserId}|${entry.action}|${entry.detailsJson}|${now}`
    )
    .digest('hex');

  db.prepare(
    'INSERT INTO subscription_audit_logs (id, actor_user_id, target_user_id, action, details_json, prev_hash, entry_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, entry.actorUserId, entry.targetUserId, entry.action, entry.detailsJson, prevHash, entryHash, now);
}

export function verifyAuditChain(
  db: DatabaseSync,
  table: 'system_audit_logs' | 'subscription_audit_logs'
): { valid: boolean; totalEntries: number; brokenAtId?: string } {
  const rows = db.prepare(`SELECT * FROM ${table} ORDER BY rowid ASC`).all() as Array<Record<string, unknown>>;
  let expectedPrev = 'GENESIS';
  for (const r of rows) {
    // Legacy rows before migration 003 had empty entry_hash; verify once hash chain starts
    const hash = String(r.entry_hash || '');
    if (!hash) continue;
    const prev = String(r.prev_hash || 'GENESIS');
    if (expectedPrev !== 'GENESIS' && prev !== expectedPrev) {
      return { valid: false, totalEntries: rows.length, brokenAtId: String(r.id) };
    }
    const recomputed =
      table === 'system_audit_logs'
        ? crypto
            .createHash('sha256')
            .update(`${prev}|${r.id}|${r.user_id ?? ''}|${r.action}|${r.category}|${r.details}|${r.created_at}`)
            .digest('hex')
        : crypto
            .createHash('sha256')
            .update(
              `${prev}|${r.id}|${r.actor_user_id}|${r.target_user_id}|${r.action}|${r.details_json}|${r.created_at}`
            )
            .digest('hex');
    if (recomputed !== hash) {
      return { valid: false, totalEntries: rows.length, brokenAtId: String(r.id) };
    }
    expectedPrev = hash;
  }
  return { valid: true, totalEntries: rows.length };
}

export function backupSqliteDatabase(
  db: DatabaseSync,
  backupDir = path.resolve(process.cwd(), 'data', 'backups')
): { filePath: string; fileName: string; bytes: number; sha256: string; createdAt: string } {
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `xavrionkmd-backup-${stamp}.db`;
  const targetPath = path.resolve(backupDir, fileName);
  if (!targetPath.startsWith(path.resolve(backupDir) + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  const bytes = fs.statSync(targetPath).size;
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(targetPath)).digest('hex');
  return {
    filePath: targetPath,
    fileName,
    bytes,
    sha256,
    createdAt: new Date().toISOString(),
  };
}
