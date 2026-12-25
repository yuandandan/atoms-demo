import { Check, Copy } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="inline px-1.5 py-[1px] rounded-[5px] text-[12px] font-mono break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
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
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 break-all [overflow-wrap:anywhere]"
          style={{ color: 'var(--focus-ring)' }}
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className="my-2 rounded-xl border overflow-hidden max-w-full min-w-0"
      style={{
        backgroundColor: 'var(--bg-code)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="px-3 py-1.5 flex items-center justify-between border-b text-[11px]"
        style={{
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
      >
        <span className="font-mono uppercase tracking-wider">{lang || 'code'}</span>
        <button
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 hover:opacity-80 transition-opacity cursor-pointer"
          style={{ color: copied ? 'var(--status-success)' : 'var(--text-muted)' }}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre
        className="p-3 text-[12px] leading-[1.6] font-mono overflow-x-auto max-w-full m-0"
        style={{ color: 'var(--text-primary)' }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface ParsedBlock {
  type: 'code' | 'lines';
  lang?: string;
  content: string;
}

function splitMarkdownBlocks(content: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null = regex.exec(content);

  while (match !== null) {
    if (match.index > lastIdx) {
      blocks.push({ type: 'lines', content: content.slice(lastIdx, match.index) });
    }
    blocks.push({
      type: 'code',
      lang: match[1] || '',
      content: match[2]!.replace(/\n$/, ''),
    });
    lastIdx = regex.lastIndex;
    match = regex.exec(content);
  }

  if (lastIdx < content.length) {
    blocks.push({ type: 'lines', content: content.slice(lastIdx) });
  }

  return blocks;
}

export function MarkdownText({
  content,
  compact = false,
}: {
  content: string;
  compact?: boolean;
}) {
  const blocks = splitMarkdownBlocks(content);

  return (
    <div
      className={`min-w-0 max-w-full overflow-x-hidden break-words [overflow-wrap:anywhere] ${
        compact
          ? 'space-y-1.5 text-[12.5px] leading-[1.65]'
          : 'space-y-2 text-[13.5px] leading-[1.72]'
      }`}
      style={{ color: 'var(--text-secondary)' }}
    >
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return <CodeBlock key={bIdx} lang={block.lang || ''} code={block.content} />;
        }

        const lines = block.content.split('\n');
        return (
          <div key={bIdx} className="space-y-1.5 min-w-0 max-w-full">
            {lines.map((line, idx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={idx} className="h-1" />;

              if (trimmed.startsWith('### ')) {
                return (
                  <h4
                    key={idx}
                    className="text-[13.5px] font-semibold pt-2 first:pt-0 tracking-tight min-w-0"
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
                    className="text-[14.5px] font-semibold pt-2.5 first:pt-0 tracking-tight min-w-0"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h2
                    key={idx}
                    className="text-[15.5px] font-semibold pt-2.5 first:pt-0 tracking-tight min-w-0"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {renderInline(trimmed.slice(2))}
                  </h2>
                );
              }

              if (trimmed.startsWith('> ')) {
                return (
                  <blockquote
                    key={idx}
                    className="pl-3 py-0.5 border-l-2 min-w-0"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {renderInline(trimmed.slice(2))}
                  </blockquote>
                );
              }

              const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
              if (bulletMatch) {
                return (
                  <div key={idx} className="flex items-start gap-2.5 pl-1 min-w-0 max-w-full">
                    <span
                      className="w-[5px] h-[5px] rounded-full mt-[9px] shrink-0"
                      style={{ backgroundColor: 'var(--text-muted)' }}
                    />
                    <span className="flex-1 min-w-0 break-words [overflow-wrap:anywhere]">
                      {renderInline(bulletMatch[1]!)}
                    </span>
                  </div>
                );
              }

              const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (orderedMatch) {
                return (
                  <div key={idx} className="flex items-start gap-2 pl-0.5 min-w-0 max-w-full">
                    <span
                      className="font-mono text-[12px] font-semibold tabular-nums mt-[2px] shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {orderedMatch[1]}.
                    </span>
                    <span className="flex-1 min-w-0 break-words [overflow-wrap:anywhere]">
                      {renderInline(orderedMatch[2]!)}
                    </span>
                  </div>
                );
              }

              return (
                <p key={idx} className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                  {renderInline(trimmed)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
