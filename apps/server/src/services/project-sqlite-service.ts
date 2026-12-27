import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assertValidProjectId, getSandboxWorkspaceDir } from '../sandbox/workspace-sync.js';

const SAFE_TABLE_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

interface SqliteStatementLike {
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
  run: (...params: unknown[]) => { changes: number | bigint };
}

interface SqliteDbLike {
  prepare: (sql: string) => SqliteStatementLike;
  exec: (sql: string) => void;
  close: () => void;
}

interface NodeSqliteModule {
  DatabaseSync: new (
    filename: string,
    options?: { readOnly?: boolean; open?: boolean },
  ) => SqliteDbLike;
}

let cachedSqliteModule: NodeSqliteModule | null | undefined;

function loadNodeSqlite(): NodeSqliteModule | null {
  if (cachedSqliteModule !== undefined) return cachedSqliteModule;
  try {
    const req = createRequire(import.meta.url);
    cachedSqliteModule = req('node:sqlite') as NodeSqliteModule;
  } catch {
    cachedSqliteModule = null;
  }
  return cachedSqliteModule;
}

function getProjectDbFilePath(projectId: string): string {
  const safeId = assertValidProjectId(projectId);
  return path.join(getSandboxWorkspaceDir(safeId), 'data', 'app.db');
}

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') {
    const num = Number(val);
    return Number.isSafeInteger(num) ? num : val.toString();
  }
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return `<BLOB ${val.byteLength}B>`;
  }
  return val;
}

function listUserTables(db: SqliteDbLike): string[] {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC",
    )
    .all() as Array<{ name?: unknown }>;
  return rows
    .map((r) => (typeof r.name === 'string' ? r.name : ''))
    .filter((name) => SAFE_TABLE_RE.test(name));
}

export interface ProjectSqliteTableSummary {
  name: string;
  count: number;
}

export interface ProjectSqliteSummary {
  supported: boolean;
  exists: boolean;
  dbFile: string;
  tables: ProjectSqliteTableSummary[];
  totalRows: number;
}

export interface ProjectSqliteRow {
  rowId: number | null;
  values: Record<string, unknown>;
}

export interface ProjectSqliteTableRows {
  table: string;
  columns: string[];
  hasRowId: boolean;
  rows: ProjectSqliteRow[];
}

export function getProjectSqliteSummary(projectId: string): ProjectSqliteSummary {
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    return { supported: false, exists: false, dbFile: 'data/app.db', tables: [], totalRows: 0 };
  }

  const dbPath = getProjectDbFilePath(projectId);
  if (!fs.existsSync(dbPath)) {
    return { supported: true, exists: false, dbFile: 'data/app.db', tables: [], totalRows: 0 };
  }

  let db: SqliteDbLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const tableNames = listUserTables(db);
    const tables: ProjectSqliteTableSummary[] = [];
    let totalRows = 0;

    for (const name of tableNames) {
      const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM "${name}"`).get() as
        | { cnt?: number | bigint }
        | undefined;
      const count = Number(countRow?.cnt ?? 0);
      tables.push({ name, count });
      totalRows += count;
    }

    return { supported: true, exists: true, dbFile: 'data/app.db', tables, totalRows };
  } catch {
    return { supported: true, exists: true, dbFile: 'data/app.db', tables: [], totalRows: 0 };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

export function listProjectSqliteRows(
  projectId: string,
  tableName: string,
  limit = 200,
): ProjectSqliteTableRows {
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    throw new Error('Current Node runtime does not support node:sqlite.');
  }
  if (!SAFE_TABLE_RE.test(tableName)) {
    throw new Error(`Invalid SQLite table name: "${tableName}"`);
  }

  const dbPath = getProjectDbFilePath(projectId);
  if (!fs.existsSync(dbPath)) {
    return { table: tableName, columns: [], hasRowId: false, rows: [] };
  }

  const safeLimit = Math.max(1, Math.min(500, limit));
  let db: SqliteDbLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const allowedTables = listUserTables(db);
    if (!allowedTables.includes(tableName)) {
      throw new Error(`SQLite table not found: "${tableName}"`);
    }

    const pragmaRows = db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{
      name?: string;
    }>;
    const columns = pragmaRows
      .map((r) => (typeof r.name === 'string' ? r.name : ''))
      .filter(Boolean);

    let hasRowId = true;
    let rawRows: Array<Record<string, unknown>> = [];
    try {
      rawRows = db
        .prepare(
          `SELECT rowid AS __atoms_rowid__, * FROM "${tableName}" ORDER BY rowid DESC LIMIT ?`,
        )
        .all(safeLimit) as Array<Record<string, unknown>>;
    } catch {
      hasRowId = false;
      rawRows = db.prepare(`SELECT * FROM "${tableName}" LIMIT ?`).all(safeLimit) as Array<
        Record<string, unknown>
      >;
    }

    const rows: ProjectSqliteRow[] = rawRows.map((raw) => {
      const rowIdVal = hasRowId ? raw.__atoms_rowid__ : null;
      const rowId = rowIdVal !== null && rowIdVal !== undefined ? Number(rowIdVal) : null;
      const values: Record<string, unknown> = {};
      for (const col of columns) {
        values[col] = serializeValue(raw[col]);
      }
      return {
        rowId: Number.isFinite(rowId) ? rowId : null,
        values,
      };
    });

    return { table: tableName, columns, hasRowId, rows };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function deleteProjectSqliteRow(
  projectId: string,
  tableName: string,
  rowId: number,
): { deleted: number } {
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    throw new Error('Current Node runtime does not support node:sqlite.');
  }
  if (!SAFE_TABLE_RE.test(tableName)) {
    throw new Error(`Invalid SQLite table name: "${tableName}"`);
  }
  if (!Number.isInteger(rowId) || rowId < 1) {
    throw new Error('Invalid SQLite rowId.');
  }

  const dbPath = getProjectDbFilePath(projectId);
  if (!fs.existsSync(dbPath)) {
    return { deleted: 0 };
  }

  let db: SqliteDbLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath);
    const allowedTables = listUserTables(db);
    if (!allowedTables.includes(tableName)) {
      throw new Error(`SQLite table not found: "${tableName}"`);
    }
    const res = db.prepare(`DELETE FROM "${tableName}" WHERE rowid = ?`).run(rowId);
    return { deleted: Number(res.changes ?? 0) };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}
