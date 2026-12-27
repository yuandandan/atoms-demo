import {
  ArrowRight,
  BarChart3,
  Box,
  Briefcase,
  Compass,
  Globe,
  Palette,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import { MiniUiPreview } from './MiniUiPreviews';
import {
  INSPIRATION_CATEGORIES,
  INSPIRATION_TEMPLATES,
  type InspirationCategory,
  type InspirationTemplate,
} from './inspiration-data';

interface InspirationGalleryProps {
  isDark: boolean;
  disabled?: boolean;
  onFillPrompt: (template: InspirationTemplate) => void;
  onDirectBuild: (template: InspirationTemplate) => void;
}

const CATEGORY_ICONS: Record<InspirationCategory, typeof Sparkles> = {
  all: Sparkles,
  booking: Compass,
  dashboard: BarChart3,
  brand: Globe,
  workspace: Briefcase,
  creative: Palette,
};

export function InspirationGallery({
  isDark,
  disabled = false,
  onFillPrompt,
  onDirectBuild,
}: InspirationGalleryProps) {
  const [activeCategory, setActiveCategory] = useState<InspirationCategory>('all');

  const visibleTemplates =
    activeCategory === 'all'
      ? INSPIRATION_TEMPLATES
      : INSPIRATION_TEMPLATES.filter((item) => item.category === activeCategory);

  return (
    <section data-testid="inspiration-gallery" className="w-full max-w-[1040px] mx-auto mt-7">
      {/* Interactive Colorful Category Pills */}
      <div
        role="tablist"
        aria-label="应用灵感分类"
        className="flex flex-wrap items-center justify-center gap-2"
      >
        {INSPIRATION_CATEGORIES.map((cat) => {
          const Icon = CATEGORY_ICONS[cat.id];
          const selected = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-testid={`inspiration-category-${cat.id}`}
              onClick={() => setActiveCategory(cat.id)}
              className="h-8 px-3.5 rounded-full border inline-flex items-center gap-1.5 text-[12px] font-medium transition-all duration-200 cursor-pointer select-none hover:-translate-y-px"
              style={{
                backgroundColor: selected
                  ? isDark
                    ? `${cat.accentHex}24`
                    : `${cat.accentHex}16`
                  : 'var(--lp-card-bg)',
                borderColor: selected ? `${cat.accentHex}70` : 'var(--border-subtle)',
                color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: selected ? `0 0 0 1px ${cat.accentHex}25` : 'var(--shadow-xs)',
              }}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: cat.accentHex }} />
              <span>{cat.label}</span>
            </button>
          );
        })}
      </div>

      {/* Interactive Mini-UI Preview Cards Grid */}
      <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleTemplates.map((tpl) => {
          const accent = isDark ? tpl.accentDark : tpl.accentLight;
          const badgeBg = isDark ? tpl.accentSoftDark : tpl.accentSoftLight;
          return (
            <article
              key={tpl.id}
              data-testid={`inspiration-card-${tpl.id}`}
              className="group relative rounded-2xl border overflow-hidden flex flex-col text-left transition-all duration-250 hover:-translate-y-1"
              style={{
                backgroundColor: 'var(--lp-card-bg)',
                borderColor: 'var(--border-subtle)',
                boxShadow: 'var(--shadow-xs)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = `${accent}66`;
                e.currentTarget.style.boxShadow = `0 12px 32px -8px ${accent}30, var(--lp-card-hover-shadow)`;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--border-subtle)';
                e.currentTarget.style.boxShadow = 'var(--shadow-xs)';
              }}
            >
              {/* Clickable Card Body Area: Fill Prompt */}
              <button
                type="button"
                disabled={disabled}
                onClick={() => !disabled && onFillPrompt(tpl)}
                className="flex-1 flex flex-col text-left cursor-pointer focus:outline-none focus-visible:ring-2 disabled:cursor-not-allowed"
              >
                {/* Miniature Interactive UI Thumbnail */}
                <div className="w-full border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                  <MiniUiPreview kind={tpl.previewKind} isDark={isDark} />
                </div>

                {/* Card Copy */}
                <div className="p-3.5 pb-2 w-full flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                      style={{
                        backgroundColor: badgeBg,
                        color: accent,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: accent }}
                      />
                      {tpl.categoryLabel}
                    </span>
                    <span
                      data-testid={`inspiration-mode-badge-${tpl.id}`}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0"
                      style={{
                        backgroundColor:
                          tpl.recommendedMode === 'container'
                            ? 'var(--status-success-bg)'
                            : 'var(--bg-subtle)',
                        color:
                          tpl.recommendedMode === 'container'
                            ? 'var(--status-success)'
                            : 'var(--text-secondary)',
                      }}
                    >
                      {tpl.recommendedMode === 'container' ? (
                        <Box className="w-2.5 h-2.5" />
                      ) : (
                        <Globe className="w-2.5 h-2.5" />
                      )}
                      <span>{tpl.recommendedMode === 'container' ? '推荐全栈' : '推荐轻量'}</span>
                    </span>
                  </div>

                  <h3
                    className="mt-2 text-[13.5px] font-semibold tracking-tight leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {tpl.title}
                  </h3>
                  <p
                    className="mt-1 text-[12px] leading-relaxed line-clamp-2"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {tpl.subtitle}
                  </p>
                </div>
              </button>

              {/* Micro-Action Footer */}
              <div className="px-3.5 pb-3 pt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => !disabled && onFillPrompt(tpl)}
                  className="text-[11px] transition-colors cursor-pointer hover:text-[var(--text-primary)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  填入参考描述
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  data-testid={`inspiration-build-${tpl.id}`}
                  onClick={() => !disabled && onDirectBuild(tpl)}
                  className="h-7 px-2.5 rounded-lg inline-flex items-center gap-1 text-[11.5px] font-medium transition-all cursor-pointer disabled:opacity-45 hover:brightness-105"
                  style={{
                    backgroundColor: badgeBg,
                    color: accent,
                  }}
                >
                  <span>立即制作</span>
                  <ArrowRight className="w-3 h-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
