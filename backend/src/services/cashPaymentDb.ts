import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { envConfig } from '../config/env.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');
const DEFAULT_DB_DIR = path.resolve(process.cwd(), '.data');
const DEFAULT_DB_FILE = path.join(DEFAULT_DB_DIR, 'brithak_bandhu_cash.sqlite');

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function applyMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    return;
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const checkStmt = db.prepare('SELECT 1 FROM schema_migrations WHERE filename = ?');
  const insertStmt = db.prepare(
    'INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)',
  );

  for (const filename of files) {
    const existing = checkStmt.get(filename);
    if (existing) continue;

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf-8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      insertStmt.run(filename, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

export function openCashPaymentDb(explicitPath?: string): DatabaseSync {
  const targetPath = explicitPath || envConfig.cashDbPath || DEFAULT_DB_FILE;
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close errors during re-init
    }
    dbInstance = null;
  }

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  applyMigrations(db);

  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function getCashPaymentDb(): DatabaseSync {
  return openCashPaymentDb();
}

export function closeCashPaymentDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
}
