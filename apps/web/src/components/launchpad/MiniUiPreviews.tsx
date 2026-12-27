import { Check, ClipboardList, MapPin, Sparkles, Timer } from 'lucide-react';
import type { MiniPreviewKind } from './inspiration-data';

interface MiniUiPreviewProps {
  kind: MiniPreviewKind;
  isDark: boolean;
}

/**
 * Bespoke, lightweight, theme-aware mini-UI visual thumbnails for Launchpad inspiration cards.
 * Each miniature responds smoothly to parent `.group` hover with crisp micro-motion.
 */
export function MiniUiPreview({ kind, isDark }: MiniUiPreviewProps) {
  const cardBg = isDark ? 'rgba(24, 24, 30, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  const cardBorder = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';
  const mutedLine = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.1)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.04)';

  if (kind === 'tickets') {
    return (
      <div
        className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(120,53,15,0.34) 0%, rgba(28,25,23,0.9) 62%, rgba(217,119,6,0.16) 100%)'
            : 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 52%, #ffedd5 100%)',
        }}
      >
        <div
          className="w-full max-w-[248px] rounded-xl border p-2.5 shadow-sm transition-transform duration-300 group-hover:-translate-y-0.5"
          style={{ backgroundColor: cardBg, borderColor: cardBorder }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <ClipboardList className="w-3 h-3 transition-transform duration-300 group-hover:scale-110" />
              </div>
              <div>
                <div
                  className="text-[9.5px] font-semibold leading-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  TrackFlow 工单台
                </div>
                <div className="text-[8px]" style={{ color: 'var(--text-muted)' }}>
                  12 条处理中 · 3 条紧急
                </div>
              </div>
            </div>
            <span className="rounded-full px-1.5 py-0.5 text-[8px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
              P0
            </span>
          </div>

          <div className="mt-2 space-y-1.5">
            {[
              { id: '#108', title: '支付回调偶发超时', status: '处理中', color: '#d97706' },
              { id: '#107', title: '导出报表支持筛选', status: '已解决', color: '#10b981' },
            ].map((ticket) => (
              <div
                key={ticket.id}
                className="flex items-center justify-between gap-1.5 rounded-md px-1.5 py-1"
                style={{ backgroundColor: subtleBg }}
              >
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: ticket.color }}
                  />
                  <span
                    className="font-mono text-[7.5px] shrink-0"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {ticket.id}
                  </span>
                  <span
                    className="text-[8px] font-medium truncate"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {ticket.title}
                  </span>
                </div>
                <span className="text-[7.5px] font-medium shrink-0" style={{ color: ticket.color }}>
                  {ticket.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'dashboard') {
    const bars = [42, 68, 52, 86, 64, 92, 74];
    return (
      <div
        className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(6,78,59,0.34) 0%, rgba(17,24,28,0.92) 58%, rgba(16,185,129,0.16) 100%)'
            : 'linear-gradient(135deg, #ecfdf5 0%, #d1fae5 55%, #e0f2fe 100%)',
        }}
      >
        <div
          className="w-full max-w-[248px] rounded-xl border p-2.5 shadow-sm transition-transform duration-300 group-hover:-translate-y-0.5"
          style={{ backgroundColor: cardBg, borderColor: cardBorder }}
        >
          <div className="flex items-center justify-between">
            <div>
              <div
                className="text-[8px] uppercase tracking-wider"
                style={{ color: 'var(--text-muted)' }}
              >
                本月预算结余
              </div>
              <div
                className="text-[12.5px] font-mono font-bold tabular-nums leading-tight mt-0.5"
                style={{ color: 'var(--text-primary)' }}
              >
                ¥ 6,420
              </div>
            </div>
            <span className="rounded-md px-1.5 py-0.5 text-[8px] font-mono font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              +14.2%
            </span>
          </div>

          <div className="mt-2.5 flex items-end gap-1.5 h-10 px-0.5">
            {bars.map((h, i) => (
              <div key={h} className="flex-1 h-full flex items-end">
                <div
                  className="w-full rounded-t-[3px] transition-all duration-300 group-hover:brightness-110"
                  style={{
                    height: `${h}%`,
                    background:
                      i === 5
                        ? 'linear-gradient(to top, #059669, #34d399)'
                        : isDark
                          ? 'rgba(52, 211, 153, 0.28)'
                          : 'rgba(16, 185, 129, 0.26)',
                    transitionDelay: `${i * 25}ms`,
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'landing') {
    return (
      <div
        className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(49,46,129,0.42) 0%, rgba(19,19,28,0.92) 60%, rgba(56,189,248,0.18) 100%)'
            : 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 50%, #e0f2fe 100%)',
        }}
      >
        <div
          className="w-full max-w-[248px] rounded-xl border p-2.5 shadow-sm transition-transform duration-300 group-hover:-translate-y-0.5"
          style={{ backgroundColor: cardBg, borderColor: cardBorder }}
        >
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[7.5px] font-medium bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
              <Sparkles className="w-2.5 h-2.5" />
              <span>PulseGrid v2.0</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400/75" />
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400/75" />
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/75" />
            </div>
          </div>

          <div className="mt-2 space-y-1">
            <div className="h-2.5 w-36 rounded-full bg-gradient-to-r from-indigo-500 via-sky-500 to-cyan-400" />
            <div className="h-1.5 w-24 rounded-full" style={{ backgroundColor: mutedLine }} />
          </div>

          <div className="mt-2.5 grid grid-cols-3 gap-1.5">
            {['Edge', 'KV DB', 'CI/CD'].map((label, idx) => (
              <div
                key={label}
                className="rounded-md px-1.5 py-1.5 text-center text-[8px] font-mono font-medium transition-transform duration-300 group-hover:-translate-y-0.5"
                style={{
                  backgroundColor: subtleBg,
                  color: 'var(--text-secondary)',
                  transitionDelay: `${idx * 40}ms`,
                }}
              >
                {label}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'pomodoro') {
    const r = 18;
    const c = 2 * Math.PI * r;
    return (
      <div
        className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(136,19,55,0.34) 0%, rgba(24,20,24,0.92) 60%, rgba(251,113,133,0.16) 100%)'
            : 'linear-gradient(135deg, #fff1f2 0%, #ffe4e6 55%, #fef2f2 100%)',
        }}
      >
        <div
          className="w-full max-w-[248px] rounded-xl border p-2.5 shadow-sm flex items-center gap-3 transition-transform duration-300 group-hover:-translate-y-0.5"
          style={{ backgroundColor: cardBg, borderColor: cardBorder }}
        >
          <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
            <svg width="48" height="48" viewBox="0 0 48 48" className="-rotate-90">
              <circle cx="24" cy="24" r={r} fill="none" stroke={mutedLine} strokeWidth="3.5" />
              <circle
                cx="24"
                cy="24"
                r={r}
                fill="none"
                stroke="#f43f5e"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={c * 0.28}
                className="transition-all duration-500 group-hover:[stroke-dashoffset:16]"
              />
            </svg>
            <span
              className="absolute font-mono text-[9px] font-bold tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              24:18
            </span>
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center gap-1 text-[8px] font-medium text-rose-500">
              <Timer className="w-2.5 h-2.5" />
              <span>深度专注中</span>
            </div>
            {[
              { label: '完成设计稿评审', done: true },
              { label: '联调云端数据表', done: false },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: item.done ? '#f43f5e' : subtleBg,
                    color: '#fff',
                  }}
                >
                  {item.done && <Check className="w-2 h-2" />}
                </span>
                <span
                  className={`text-[8.5px] truncate ${item.done ? 'line-through opacity-60' : ''}`}
                  style={{ color: 'var(--text-primary)' }}
                >
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'portfolio') {
    return (
      <div
        className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(76,29,149,0.38) 0%, rgba(20,18,28,0.92) 60%, rgba(192,132,252,0.16) 100%)'
            : 'linear-gradient(135deg, #f5f3ff 0%, #ede9fe 55%, #fae8ff 100%)',
        }}
      >
        <div className="w-full max-w-[248px] grid grid-cols-3 gap-2 items-end">
          <div
            className="h-[88px] rounded-xl p-2 flex flex-col justify-between shadow-sm transition-transform duration-300 group-hover:-translate-y-1"
            style={{
              background: 'linear-gradient(160deg, #6366f1 0%, #a855f7 100%)',
            }}
          >
            <span className="text-[7px] font-mono text-white/80">01</span>
            <div className="text-[8px] font-medium text-white">建筑光影</div>
          </div>

          <div
            className="h-[98px] rounded-xl p-2 flex flex-col justify-between shadow-md transition-transform duration-300 group-hover:-translate-y-1.5"
            style={{
              background: 'linear-gradient(160deg, #ec4899 0%, #f97316 100%)',
              transitionDelay: '40ms',
            }}
          >
            <span className="text-[7px] font-mono text-white/85">35mm</span>
            <div className="text-[8px] font-medium text-white">人像胶片</div>
          </div>

          <div
            className="h-[82px] rounded-xl p-2 flex flex-col justify-between shadow-sm transition-transform duration-300 group-hover:-translate-y-1"
            style={{
              background: 'linear-gradient(160deg, #0ea5e9 0%, #14b8a6 100%)',
              transitionDelay: '80ms',
            }}
          >
            <span className="text-[7px] font-mono text-white/80">03</span>
            <div className="text-[8px] font-medium text-white">极简静物</div>
          </div>
        </div>
      </div>
    );
  }

  // trip planner
  return (
    <div
      className="relative h-[126px] w-full overflow-hidden p-3 flex items-center justify-center"
      style={{
        background: isDark
          ? 'linear-gradient(135deg, rgba(12,74,110,0.4) 0%, rgba(17,22,28,0.92) 60%, rgba(56,189,248,0.18) 100%)'
          : 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 55%, #ecfeff 100%)',
      }}
    >
      <div
        className="w-full max-w-[248px] rounded-xl border p-2.5 shadow-sm transition-transform duration-300 group-hover:-translate-y-0.5"
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div className="flex items-center justify-between">
          <div
            className="inline-flex items-center gap-1 text-[9px] font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            <MapPin className="w-2.5 h-2.5 text-sky-500" />
            <span>京都 · 3 日慢旅</span>
          </div>
          <span className="rounded-full px-1.5 py-0.5 text-[7.5px] font-mono bg-sky-500/15 text-sky-600 dark:text-sky-400">
            Day 1
          </span>
        </div>

        <div className="mt-2.5 relative pl-3.5 space-y-1.5">
          <div className="absolute left-1 top-1 bottom-1 w-px bg-sky-500/35" />
          {[
            { time: '09:30', place: '岚山竹林散步' },
            { time: '14:00', place: '鸭川沿岸手冲咖啡' },
          ].map((stop, idx) => (
            <div key={stop.place} className="relative flex items-center justify-between gap-2">
              <span
                className="absolute -left-[11.5px] w-2 h-2 rounded-full ring-2 transition-transform duration-300 group-hover:scale-125"
                style={{
                  backgroundColor: idx === 0 ? '#0284c7' : '#38bdf8',
                  boxShadow: isDark ? '0 0 0 2px #18181e' : '0 0 0 2px #ffffff',
                }}
              />
              <span
                className="text-[8.5px] font-medium truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {stop.place}
              </span>
              <span
                className="font-mono text-[8px] shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                {stop.time}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
