import type { SandboxMode } from '@atoms-demo/shared';
import {
  Database,
  FolderPlus,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { trpc } from '../../lib/trpc';

interface CollectionSummary {
  name: string;
  count: number;
}

interface RecordRow {
  id: string;
  collection: string;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface SqliteTableSummary {
  name: string;
  count: number;
}

interface SqliteRowItem {
  rowId: number | null;
  values: Record<string, unknown>;
}

type ActiveTarget = { source: 'sqlite'; name: string } | { source: 'cloud'; name: string } | null;

interface DatabasePaneProps {
  projectId: string;
  sandboxMode?: SandboxMode;
  onRecordsChanged: () => void;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function DatabasePane({
  projectId,
  sandboxMode = 'browser',
  onRecordsChanged,
}: DatabasePaneProps) {
  const isContainerProject = sandboxMode === 'container';

  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [sqliteTables, setSqliteTables] = useState<SqliteTableSummary[]>([]);
  const [sqliteExists, setSqliteExists] = useState(false);

  const [activeTarget, setActiveTarget] = useState<ActiveTarget>(null);

  const [cloudRecords, setCloudRecords] = useState<RecordRow[]>([]);
  const [sqliteColumns, setSqliteColumns] = useState<string[]>([]);
  const [sqliteRows, setSqliteRows] = useState<SqliteRowItem[]>([]);
  const [sqliteHasRowId, setSqliteHasRowId] = useState(false);

  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Create Cloud Record Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [jsonDraft, setJsonDraft] = useState('{\n  "title": "示例记录",\n  "status": "active"\n}');
  const [addError, setAddError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadSummaries = useCallback(async () => {
    setLoading(true);
    try {
      const [cloudRes, sqliteRes] = await Promise.all([
        trpc.appData.summary.query({ projectId }),
        isContainerProject
          ? trpc.appData.sqliteSummary.query({ projectId }).catch(() => ({
              supported: true,
              exists: false,
              dbFile: 'data/app.db',
              tables: [] as SqliteTableSummary[],
              totalRows: 0,
            }))
          : Promise.resolve({
              supported: false,
              exists: false,
              dbFile: 'data/app.db',
              tables: [] as SqliteTableSummary[],
              totalRows: 0,
            }),
      ]);

      setCollections(cloudRes.collections);
      setSqliteTables(sqliteRes.tables);
      setSqliteExists(sqliteRes.exists);

      setActiveTarget((prev) => {
        if (prev?.source === 'sqlite' && sqliteRes.tables.some((t) => t.name === prev.name)) {
          return prev;
        }
        if (prev?.source === 'cloud' && cloudRes.collections.some((c) => c.name === prev.name)) {
          return prev;
        }
        if (sqliteRes.tables.length > 0) {
          return { source: 'sqlite', name: sqliteRes.tables[0]!.name };
        }
        if (cloudRes.collections.length > 0) {
          return { source: 'cloud', name: cloudRes.collections[0]!.name };
        }
        return null;
      });
    } finally {
      setLoading(false);
    }
  }, [projectId, isContainerProject]);

  const loadActiveData = useCallback(
    async (target: ActiveTarget) => {
      if (!target) {
        setCloudRecords([]);
        setSqliteColumns([]);
        setSqliteRows([]);
        return;
      }
      setLoading(true);
      try {
        if (target.source === 'sqlite') {
          const res = await trpc.appData.sqliteTableRows.query({
            projectId,
            table: target.name,
          });
          setSqliteColumns(res.columns);
          setSqliteRows(res.rows);
          setSqliteHasRowId(res.hasRowId);
        } else {
          const rows = await trpc.appData.list.query({ projectId, collection: target.name });
          setCloudRecords(rows);
        }
      } catch {
        setCloudRecords([]);
        setSqliteColumns([]);
        setSqliteRows([]);
      } finally {
        setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    setActiveTarget(null);
    void loadSummaries();
  }, [loadSummaries]);

  useEffect(() => {
    void loadActiveData(activeTarget);
  }, [activeTarget, loadActiveData]);

  // Dynamically derive columns for Atoms Cloud collections
  const cloudColumns = useMemo(() => {
    const keySet = new Set<string>();
    for (const row of cloudRecords) {
      for (const k of Object.keys(row.data)) {
        keySet.add(k);
      }
    }
    return Array.from(keySet);
  }, [cloudRecords]);

  const filteredCloudRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cloudRecords;
    return cloudRecords.filter(
      (r) => r.id.toLowerCase().includes(q) || JSON.stringify(r.data).toLowerCase().includes(q),
    );
  }, [cloudRecords, search]);

  const filteredSqliteRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sqliteRows;
    return sqliteRows.filter((r) => JSON.stringify(r.values).toLowerCase().includes(q));
  }, [sqliteRows, search]);

  async function handleAddRecord(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    const fallbackCol = activeTarget?.source === 'cloud' ? activeTarget.name : '';
    const targetCol = (newCollectionName.trim() || fallbackCol).trim();
    if (!targetCol || !/^[a-zA-Z][a-zA-Z0-9_-]{0,48}$/.test(targetCol)) {
      setAddError('集合名称需以字母开头，仅支持字母、数字、下划线与连字符。');
      return;
    }

    let parsedData: unknown;
    try {
      parsedData = JSON.parse(jsonDraft);
    } catch {
      setAddError('JSON 格式无效，请检查引号与逗号。');
      return;
    }
    if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
      setAddError('记录内容必须是一个 JSON 对象（例如 {"name": "Alice"}）。');
      return;
    }

    setSubmitting(true);
    try {
      await trpc.appData.create.mutate({
        projectId,
        collection: targetCol,
        data: parsedData as Record<string, unknown>,
      });
      setShowAddModal(false);
      setNewCollectionName('');
      await loadSummaries();
      const next: ActiveTarget = { source: 'cloud', name: targetCol };
      setActiveTarget(next);
      await loadActiveData(next);
      onRecordsChanged();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '创建记录失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteCloudRow(id: string) {
    await trpc.appData.remove.mutate({ projectId, id });
    await loadSummaries();
    await loadActiveData(activeTarget);
    onRecordsChanged();
  }

  async function handleDeleteSqliteRow(rowId: number | null) {
    if (!activeTarget || activeTarget.source !== 'sqlite' || !rowId) return;
    await trpc.appData.sqliteDeleteRow.mutate({
      projectId,
      table: activeTarget.name,
      rowId,
    });
    await loadSummaries();
    await loadActiveData(activeTarget);
    onRecordsChanged();
  }

  async function handleClearCollection() {
    if (!activeTarget || activeTarget.source !== 'cloud') return;
    if (!window.confirm(`确定清空集合「${activeTarget.name}」中的全部记录吗？`)) return;
    await trpc.appData.clearCollection.mutate({ projectId, collection: activeTarget.name });
    await loadSummaries();
    await loadActiveData(activeTarget);
    onRecordsChanged();
  }

  const isSqliteActive = activeTarget?.source === 'sqlite';
  const rowCount = isSqliteActive ? filteredSqliteRows.length : filteredCloudRecords.length;

  return (
    <div
      className="h-full flex min-w-0"
      style={{ backgroundColor: 'var(--bg-surface)' }}
      data-testid="database-pane"
    >
      {/* Left Sidebar: Project SQLite + Atoms Cloud Collections */}
      <aside
        className="w-60 shrink-0 border-r flex flex-col min-h-0"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="flex-1 overflow-y-auto divide-y"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Section 1: Dedicated Project SQLite (Container Mode) */}
          {isContainerProject && (
            <div className="pb-2">
              <div
                className="h-10 px-3 border-b flex items-center justify-between shrink-0"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <HardDrive className="w-3.5 h-3.5" style={{ color: 'var(--status-success)' }} />
                  <span>项目 SQLite (app.db)</span>
                </span>
                <span
                  className="rounded px-1.5 py-px font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success)',
                  }}
                >
                  独立库
                </span>
              </div>

              <div className="p-1.5 space-y-0.5" data-testid="sqlite-tables-section">
                {sqliteTables.length === 0 ? (
                  <div
                    className="px-2.5 py-4 text-center text-[11.5px] leading-relaxed"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {sqliteExists
                      ? 'app.db 已创建，暂未建表'
                      : '后端通过 server/db.ts 建表后将在此实时展示'}
                  </div>
                ) : (
                  sqliteTables.map((tbl) => {
                    const active =
                      activeTarget?.source === 'sqlite' && activeTarget.name === tbl.name;
                    return (
                      <button
                        key={tbl.name}
                        type="button"
                        onClick={() => setActiveTarget({ source: 'sqlite', name: tbl.name })}
                        data-testid={`sqlite-table-item-${tbl.name}`}
                        className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[12.5px] transition-colors cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--bg-subtle)' : 'transparent',
                          color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                          fontWeight: active ? 600 : 400,
                        }}
                      >
                        <span className="flex items-center gap-2 min-w-0 font-mono text-[12px]">
                          <Table2
                            className="w-3.5 h-3.5 shrink-0"
                            style={{
                              color: active ? 'var(--status-success)' : 'var(--text-muted)',
                            }}
                          />
                          <span className="truncate">{tbl.name}</span>
                        </span>
                        <span
                          className="rounded-full px-1.5 py-px text-[10.5px] font-mono tabular-nums"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--text-muted)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {tbl.count}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Section 2: Atoms Cloud Collections (app_records) */}
          <div>
            <div
              className="h-10 px-3 border-b flex items-center justify-between shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-muted)' }}
              >
                Atoms Cloud 集合
              </span>
              <button
                type="button"
                onClick={() => {
                  setNewCollectionName('');
                  setAddError(null);
                  setShowAddModal(true);
                }}
                title="新建 Atoms Cloud 集合并插入记录"
                className="p-1 rounded hover:bg-black/5 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-1.5 space-y-0.5" data-testid="cloud-collections-section">
              {collections.length === 0 ? (
                <div
                  className="px-2.5 py-5 text-center text-[11.5px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  暂无云端集合
                </div>
              ) : (
                collections.map((col) => {
                  const active = activeTarget?.source === 'cloud' && activeTarget.name === col.name;
                  return (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() => setActiveTarget({ source: 'cloud', name: col.name })}
                      data-testid={`collection-item-${col.name}`}
                      className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[12.5px] transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--bg-subtle)' : 'transparent',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <span className="flex items-center gap-2 min-w-0 font-mono text-[12px]">
                        <Table2
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: active ? 'var(--focus-ring)' : 'var(--text-muted)' }}
                        />
                        <span className="truncate">{col.name}</span>
                      </span>
                      <span
                        className="rounded-full px-1.5 py-px text-[10.5px] font-mono tabular-nums"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          color: 'var(--text-muted)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        {col.count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Right Data Table View */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div
          className="h-10 shrink-0 border-b px-3.5 flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="font-mono text-[12.5px] font-semibold truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {activeTarget
                ? activeTarget.source === 'sqlite'
                  ? `app.db.${activeTarget.name}`
                  : `atoms_cloud.${activeTarget.name}`
                : isContainerProject
                  ? 'SQLite / Atoms Cloud DB'
                  : 'Atoms Cloud DB'}
            </span>
            {activeTarget && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-mono font-medium"
                style={{
                  backgroundColor: isSqliteActive ? 'var(--status-success-bg)' : 'var(--bg-subtle)',
                  color: isSqliteActive ? 'var(--status-success)' : 'var(--text-secondary)',
                }}
              >
                {isSqliteActive ? 'SQLite' : 'Cloud'}
              </span>
            )}
            {activeTarget && (
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {rowCount} rows
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选记录..."
                className="h-7 w-40 rounded-md border pl-7 pr-2.5 text-[11.5px] focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                void loadSummaries();
                void loadActiveData(activeTarget);
              }}
              title="刷新数据"
              data-testid="database-refresh-btn"
              className="h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {!isSqliteActive && (
              <button
                type="button"
                onClick={() => {
                  setNewCollectionName(activeTarget?.source === 'cloud' ? activeTarget.name : '');
                  setAddError(null);
                  setShowAddModal(true);
                }}
                data-testid="add-record-btn"
                className="h-7 px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新增记录</span>
              </button>
            )}

            {activeTarget?.source === 'cloud' && cloudRecords.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearCollection()}
                title="清空当前集合"
                className="h-7 px-2 rounded-md border text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                style={{
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger)',
                  backgroundColor: 'var(--status-danger-bg)',
                }}
              >
                <Trash2 className="w-3 h-3" />
                <span>清空</span>
              </button>
            )}
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto">
          {!activeTarget || rowCount === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center">
              <div
                className="w-11 h-11 rounded-2xl border flex items-center justify-center mb-3"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                <Database className="w-5 h-5" />
              </div>
              <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {activeTarget
                  ? `${isSqliteActive ? '数据表' : '集合'} ${activeTarget.name} 暂无匹配数据`
                  : '当前项目尚未产生业务数据'}
              </h3>
              <p
                className="mt-1.5 text-[12.5px] max-w-md leading-relaxed"
                style={{ color: 'var(--text-muted)' }}
              >
                {isContainerProject ? (
                  <>
                    后端通过 <code className="font-mono">server/db.ts</code> 写入独立{' '}
                    <code className="font-mono">data/app.db</code> SQLite 的表和记录，以及前端调用{' '}
                    <code className="font-mono">db.create()</code>{' '}
                    的云端集合，都会在此实时可视化展示。
                  </>
                ) : (
                  <>
                    生成的应用调用预置 SDK{' '}
                    <code className="font-mono">db.create(collection, data)</code>{' '}
                    写入的任何业务记录都会实时同步在此展示，你也可以点击右上角「新增记录」手动注入测试数据。
                  </>
                )}
              </p>
            </div>
          ) : isSqliteActive ? (
            <table
              className="w-full border-collapse text-left text-[12px]"
              data-testid="sqlite-data-table"
            >
              <thead>
                <tr
                  className="border-b sticky top-0 z-10"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {sqliteColumns.map((col) => (
                    <th
                      key={col}
                      className="py-2 px-3 font-mono text-[11px] font-medium whitespace-nowrap"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {col}
                    </th>
                  ))}
                  {sqliteHasRowId && <th className="py-2 px-3 w-12" />}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {filteredSqliteRows.map((row, idx) => (
                  <tr key={row.rowId ?? idx} className="transition-colors hover:bg-black/[0.02]">
                    {sqliteColumns.map((col) => {
                      const rawVal = row.values[col];
                      const formatted = formatCellValue(rawVal);
                      const isStatus = col === 'status' && typeof rawVal === 'string';
                      return (
                        <td
                          key={col}
                          className="py-2.5 px-3 max-w-[220px] truncate whitespace-nowrap"
                          style={{ color: 'var(--text-primary)' }}
                          title={formatted}
                        >
                          {isStatus ? (
                            <span
                              className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-mono"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)',
                              }}
                            >
                              {formatted}
                            </span>
                          ) : (
                            formatted
                          )}
                        </td>
                      );
                    })}
                    {sqliteHasRowId && (
                      <td
                        className="py-2.5 px-3 text-right sticky right-0"
                        style={{ backgroundColor: 'var(--bg-surface)' }}
                      >
                        {row.rowId !== null && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteSqliteRow(row.rowId)}
                            title="删除该 SQLite 行"
                            className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                            style={{ color: 'var(--status-danger)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr
                  className="border-b sticky top-0 z-10"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <th
                    className="py-2 px-3 font-mono text-[11px] font-medium whitespace-nowrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    id
                  </th>
                  {cloudColumns.map((col) => (
                    <th
                      key={col}
                      className="py-2 px-3 font-mono text-[11px] font-medium whitespace-nowrap"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {col}
                    </th>
                  ))}
                  <th
                    className="py-2 px-3 font-mono text-[11px] font-medium whitespace-nowrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    createdAt
                  </th>
                  <th className="py-2 px-3 w-12" />
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {filteredCloudRecords.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-black/[0.02]">
                    <td
                      className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {row.id.slice(0, 8)}
                    </td>
                    {cloudColumns.map((col) => {
                      const rawVal = row.data[col];
                      const formatted = formatCellValue(rawVal);
                      const isStatus = col === 'status' && typeof rawVal === 'string';
                      return (
                        <td
                          key={col}
                          className="py-2.5 px-3 max-w-[180px] truncate whitespace-nowrap"
                          style={{ color: 'var(--text-primary)' }}
                          title={formatted}
                        >
                          {isStatus ? (
                            <span
                              className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-mono"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)',
                              }}
                            >
                              {formatted}
                            </span>
                          ) : (
                            formatted
                          )}
                        </td>
                      );
                    })}
                    <td
                      className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {new Date(row.createdAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td
                      className="py-2.5 px-3 text-right sticky right-0"
                      style={{ backgroundColor: 'var(--bg-surface)' }}
                    >
                      <button
                        type="button"
                        onClick={() => void handleDeleteCloudRow(row.id)}
                        title="删除记录"
                        className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                        style={{ color: 'var(--status-danger)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add Record Modal (Atoms Cloud) */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(9, 9, 11, 0.55)', backdropFilter: 'blur(4px)' }}
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={(e) => void handleAddRecord(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-modal)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                新增 Atoms Cloud 记录
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label
                className="block text-[12px] font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Collection 集合名称
              </label>
              <input
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="例如：bookings / tasks / notes"
                className="w-full h-9 rounded-lg border px-3 font-mono text-[12.5px] focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <div>
              <label
                className="block text-[12px] font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                JSON 数据内容
              </label>
              <textarea
                rows={6}
                value={jsonDraft}
                onChange={(e) => setJsonDraft(e.target.value)}
                className="w-full rounded-lg border p-3 font-mono text-[12px] focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            {addError && (
              <div
                className="rounded-lg border px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger)',
                }}
              >
                {addError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium cursor-pointer"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-8 px-3.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>写入集合</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
