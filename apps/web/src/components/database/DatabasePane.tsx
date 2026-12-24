import {
  Database,
  FolderPlus,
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

interface DatabasePaneProps {
  projectId: string;
  onRecordsChanged: () => void;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function DatabasePane({ projectId, onRecordsChanged }: DatabasePaneProps) {
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [activeCollection, setActiveCollection] = useState<string | null>(null);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Create Record Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [jsonDraft, setJsonDraft] = useState('{\n  "title": "示例记录",\n  "status": "active"\n}');
  const [addError, setAddError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await trpc.appData.summary.query({ projectId });
      setCollections(res.collections);
      setActiveCollection((prev) => {
        if (prev && res.collections.some((c) => c.name === prev)) return prev;
        return res.collections[0]?.name ?? null;
      });
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const loadRecords = useCallback(
    async (col: string | null) => {
      if (!col) {
        setRecords([]);
        return;
      }
      setLoading(true);
      try {
        const rows = await trpc.appData.list.query({ projectId, collection: col });
        setRecords(rows);
      } finally {
        setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadRecords(activeCollection);
  }, [activeCollection, loadRecords]);

  // Dynamically derive columns from JSON keys across records
  const columns = useMemo(() => {
    const keySet = new Set<string>();
    for (const row of records) {
      for (const k of Object.keys(row.data)) {
        keySet.add(k);
      }
    }
    return Array.from(keySet);
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) => r.id.toLowerCase().includes(q) || JSON.stringify(r.data).toLowerCase().includes(q),
    );
  }, [records, search]);

  async function handleAddRecord(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    const targetCol = (newCollectionName.trim() || activeCollection || '').trim();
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
      await loadSummary();
      setActiveCollection(targetCol);
      await loadRecords(targetCol);
      onRecordsChanged();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '创建记录失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteRow(id: string) {
    await trpc.appData.remove.mutate({ projectId, id });
    await loadSummary();
    await loadRecords(activeCollection);
    onRecordsChanged();
  }

  async function handleClearCollection() {
    if (!activeCollection) return;
    if (!window.confirm(`确定清空集合「${activeCollection}」中的全部记录吗？`)) return;
    await trpc.appData.clearCollection.mutate({ projectId, collection: activeCollection });
    await loadSummary();
    await loadRecords(activeCollection);
    onRecordsChanged();
  }

  return (
    <div
      className="h-full flex min-w-0"
      style={{ backgroundColor: 'var(--bg-surface)' }}
      data-testid="database-pane"
    >
      {/* Left Collection Sidebar */}
      <aside
        className="w-56 shrink-0 border-r flex flex-col min-h-0"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="h-10 px-3 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            Collections
          </span>
          <button
            onClick={() => {
              setNewCollectionName('');
              setAddError(null);
              setShowAddModal(true);
            }}
            title="新建集合并插入记录"
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {collections.length === 0 ? (
            <div
              className="px-2.5 py-6 text-center text-[12px]"
              style={{ color: 'var(--text-muted)' }}
            >
              暂无数据集合
            </div>
          ) : (
            collections.map((col) => {
              const active = col.name === activeCollection;
              return (
                <button
                  key={col.name}
                  onClick={() => setActiveCollection(col.name)}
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
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="font-mono text-[12.5px] font-semibold truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {activeCollection ? `atoms_cloud.${activeCollection}` : 'Atoms Cloud DB'}
            </span>
            {activeCollection && (
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {filteredRecords.length} rows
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
              onClick={() => {
                void loadSummary();
                void loadRecords(activeCollection);
              }}
              title="刷新数据"
              className="h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              onClick={() => {
                setNewCollectionName(activeCollection || '');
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

            {activeCollection && records.length > 0 && (
              <button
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
          {!activeCollection || filteredRecords.length === 0 ? (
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
                {activeCollection
                  ? `集合 ${activeCollection} 暂无匹配数据`
                  : '当前项目尚未产生云端业务数据'}
              </h3>
              <p
                className="mt-1.5 text-[12.5px] max-w-md leading-relaxed"
                style={{ color: 'var(--text-muted)' }}
              >
                生成的应用调用预置 SDK{' '}
                <code className="font-mono">db.create(collection, data)</code>{' '}
                写入的任何业务记录都会实时同步在此展示，你也可以点击右上角「新增记录」手动注入测试数据。
              </p>
            </div>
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
                  {columns.map((col) => (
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
                {filteredRecords.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-black/[0.02]">
                    <td
                      className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {row.id.slice(0, 8)}
                    </td>
                    {columns.map((col) => {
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
                        onClick={() => void handleDeleteRow(row.id)}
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

      {/* Add Record Modal */}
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
