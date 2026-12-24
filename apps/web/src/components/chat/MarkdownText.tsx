import type React from 'react';

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded text-[11.5px] font-mono"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function MarkdownText({ content }: { content: string }) {
  const lines = content.split('\n');

  return (
    <div
      className="space-y-1.5 text-[13px] leading-[1.6]"
      style={{ color: 'var(--text-secondary)' }}
    >
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;

        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={idx}
              className="text-[13px] font-semibold pt-1"
              style={{ color: 'var(--text-primary)' }}
            >
              {renderInline(trimmed.slice(4))}
            </h4>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={idx}
              className="text-[13.5px] font-semibold pt-1"
              style={{ color: 'var(--text-primary)' }}
            >
              {renderInline(trimmed.slice(3))}
            </h3>
          );
        }

        const bulletMatch = trimmed.match(/^[-*]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span
                className="w-1.5 h-1.5 rounded-full mt-2 shrink-0"
                style={{ backgroundColor: 'var(--text-muted)' }}
              />
              <span className="flex-1">{renderInline(bulletMatch[1]!)}</span>
            </div>
          );
        }

        const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
        if (orderedMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="font-mono text-[11.5px] font-semibold tabular-nums mt-0.5 shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                {orderedMatch[1]}.
              </span>
              <span className="flex-1">{renderInline(orderedMatch[2]!)}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInline(trimmed)}</p>;
      })}
    </div>
  );
}
