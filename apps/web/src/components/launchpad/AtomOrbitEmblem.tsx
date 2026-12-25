import { useState } from 'react';

interface AtomOrbitEmblemProps {
  size?: 'md' | 'lg';
  active?: boolean;
  interactive?: boolean;
}

/**
 * Original interactive orbital prism emblem for Atoms Studio Launchpad & Live Building Canvas.
 * Smooth CSS-driven 3D-tilted orbits; hover accelerates orbit & amplifies aura; click emits a crisp ripple.
 */
export function AtomOrbitEmblem({
  size = 'lg',
  active = false,
  interactive = true,
}: AtomOrbitEmblemProps) {
  const [pulseCount, setPulseCount] = useState(0);
  const [hovered, setHovered] = useState(false);

  const dims = size === 'lg' ? 68 : 56;

  return (
    <div className="relative inline-flex items-center justify-center select-none">
      {/* Soft luminous ambient halo behind emblem */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full transition-all duration-500"
        style={{
          width: dims * 1.55,
          height: dims * 1.55,
          background:
            'radial-gradient(circle, rgba(59,130,246,0.28) 0%, rgba(14,165,233,0.14) 42%, rgba(16,185,129,0) 72%)',
          transform: hovered || active ? 'scale(1.18)' : 'scale(1)',
          opacity: hovered || active ? 1 : 0.72,
          filter: 'blur(10px)',
        }}
      />

      {/* Click ripple wave */}
      {pulseCount > 0 && (
        <span
          key={pulseCount}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full atom-pulse-wave"
          style={{
            width: dims,
            height: dims,
            border: '1.5px solid var(--focus-ring)',
          }}
        />
      )}

      <button
        type="button"
        data-testid="atom-orbit-emblem"
        disabled={!interactive}
        onMouseEnter={() => interactive && setHovered(true)}
        onMouseLeave={() => interactive && setHovered(false)}
        onClick={() => {
          if (!interactive) return;
          setPulseCount((c) => c + 1);
        }}
        title={interactive ? 'Atoms Studio · 点击释放脉冲' : undefined}
        className={`relative rounded-full flex items-center justify-center transition-transform duration-300 focus:outline-none focus-visible:ring-2 ${
          interactive ? 'cursor-pointer active:scale-95 hover:scale-105' : 'cursor-default'
        }`}
        style={{ width: dims, height: dims }}
      >
        <svg
          width={dims}
          height={dims}
          viewBox="0 0 80 80"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="overflow-visible"
        >
          <defs>
            <linearGradient
              id="atomOrbitGradA"
              x1="8"
              y1="16"
              x2="72"
              y2="64"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="50%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
            <linearGradient
              id="atomOrbitGradB"
              x1="70"
              y1="14"
              x2="10"
              y2="66"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#818cf8" />
              <stop offset="55%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
            <linearGradient
              id="atomCoreGrad"
              x1="26"
              y1="24"
              x2="54"
              y2="56"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="52%" stopColor="#0ea5e9" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
            <radialGradient id="atomCoreShine" cx="0.35" cy="0.3" r="0.7">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="45%" stopColor="#bae6fd" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Outer subtle compass ring */}
          <circle
            cx="40"
            cy="40"
            r="34"
            stroke="var(--border-strong)"
            strokeWidth="0.75"
            strokeDasharray="2.5 4.5"
            opacity="0.55"
          />

          {/* Orbit 1 (clockwise) */}
          <g
            className={hovered || active ? 'atom-orbit-spin-fast' : 'atom-orbit-spin-slow'}
            style={{ transformOrigin: '40px 40px' }}
          >
            <ellipse
              cx="40"
              cy="40"
              rx="31"
              ry="12.5"
              transform="rotate(-28 40 40)"
              stroke="url(#atomOrbitGradA)"
              strokeWidth="1.5"
              strokeOpacity="0.82"
            />
            {/* Glowing electron node 1 */}
            <circle cx="67.2" cy="25.5" r="3.2" fill="#38bdf8" />
            <circle cx="67.2" cy="25.5" r="6" fill="#38bdf8" fillOpacity="0.24" />
          </g>

          {/* Orbit 2 (counter-clockwise) */}
          <g
            className={hovered || active ? 'atom-orbit-spin-rev-fast' : 'atom-orbit-spin-rev-slow'}
            style={{ transformOrigin: '40px 40px' }}
          >
            <ellipse
              cx="40"
              cy="40"
              rx="31"
              ry="12.5"
              transform="rotate(32 40 40)"
              stroke="url(#atomOrbitGradB)"
              strokeWidth="1.4"
              strokeOpacity="0.78"
            />
            {/* Glowing electron node 2 */}
            <circle cx="13.8" cy="23.5" r="2.9" fill="#818cf8" />
            <circle cx="13.8" cy="23.5" r="5.5" fill="#818cf8" fillOpacity="0.22" />
          </g>

          {/* Orbit 3 (steep meridian) */}
          <g
            className={hovered || active ? 'atom-orbit-spin-mid-fast' : 'atom-orbit-spin-mid'}
            style={{ transformOrigin: '40px 40px' }}
          >
            <ellipse
              cx="40"
              cy="40"
              rx="28"
              ry="11"
              transform="rotate(90 40 40)"
              stroke="url(#atomOrbitGradA)"
              strokeWidth="1.2"
              strokeOpacity="0.52"
            />
            <circle cx="40" cy="68" r="2.6" fill="#34d399" />
            <circle cx="40" cy="68" r="5" fill="#34d399" fillOpacity="0.25" />
          </g>

          {/* Center faceted prism nucleus */}
          <g className="transition-transform duration-300">
            <rect
              x="28"
              y="28"
              width="24"
              height="24"
              rx="7.5"
              transform="rotate(45 40 40)"
              fill="url(#atomCoreGrad)"
            />
            <rect
              x="28"
              y="28"
              width="24"
              height="24"
              rx="7.5"
              transform="rotate(45 40 40)"
              fill="url(#atomCoreShine)"
            />
            {/* Inner precision 'A' / spark mark */}
            <path
              d="M40 32.5L45.2 44.8H42.5L41.4 42H38.6L37.5 44.8H34.8L40 32.5ZM39.3 39.8H40.7L40 37.6L39.3 39.8Z"
              fill="#ffffff"
            />
          </g>
        </svg>
      </button>
    </div>
  );
}
