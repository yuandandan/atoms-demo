const FORBIDDEN_METACHARS = /[;&|`$<>\\\r\n]/;

const FORBIDDEN_SUBSTRINGS = [
  '../',
  '/etc/',
  '/proc/',
  '/sys/',
  '/root',
  '/var/run',
  'docker.sock',
];

const ALLOWED_BINARIES = new Set([
  'npx',
  'tsc',
  'vite',
  'npm',
  'node',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'find',
  'wc',
  'pwd',
  'echo',
]);

const ALLOWED_NPX_TARGETS = new Set(['tsc', 'vite', 'typescript']);
const ALLOWED_NPM_SUBCOMMANDS = new Set(['run', 'list', 'ls', '-v', '--version']);

export type ParsedCommandResult =
  | { ok: true; argv: string[]; normalized: string }
  | { ok: false; error: string };

/**
 * Splits a shell-free command string into argv tokens supporting single/double quotes.
 */
function tokenizeCommand(raw: string): string[] | null {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }

  if (quote) return null; // Unterminated quote
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Strictly validates and parses container exec commands against an allowlist.
 * Commands are executed directly as argv without a shell, preventing injection.
 */
export function validateSandboxCommand(rawCommand: string): ParsedCommandResult {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return { ok: false, error: '命令不能为空。' };
  }
  if (trimmed.length > 300) {
    return { ok: false, error: '命令长度超过 300 字符安全上限。' };
  }
  if (FORBIDDEN_METACHARS.test(trimmed)) {
    return {
      ok: false,
      error: '安全策略禁止使用管道、重定向或命令拼接符号（; && || | ` $ > <）。请执行单条命令。',
    };
  }
  for (const bad of FORBIDDEN_SUBSTRINGS) {
    if (trimmed.includes(bad)) {
      return { ok: false, error: `安全策略禁止访问受限路径或敏感资源：${bad}` };
    }
  }

  const argv = tokenizeCommand(trimmed);
  if (!argv || argv.length === 0) {
    return { ok: false, error: '命令解析失败，请检查引号是否闭合。' };
  }

  const bin = argv[0]!;
  if (!ALLOWED_BINARIES.has(bin)) {
    return {
      ok: false,
      error: `命令 "${bin}" 不在容器安全白名单内（允许：npx tsc / npm run / node / ls / cat / grep / head / tail / find / wc）。`,
    };
  }

  if (bin === 'npx') {
    // Allow optional flags like --no-install before tool name
    const target = argv.slice(1).find((arg) => !arg.startsWith('-'));
    if (!target || !ALLOWED_NPX_TARGETS.has(target)) {
      return {
        ok: false,
        error: `npx 仅允许调用预装工具（${Array.from(ALLOWED_NPX_TARGETS).join(', ')}），禁止下载任意远端包。`,
      };
    }
    // Rewrite `npx tsc ...` to direct pre-installed binary to avoid any network/npm cache overhead
    const targetIndex = argv.indexOf(target);
    const restArgs = argv.slice(targetIndex + 1);
    const directBin = target === 'typescript' ? 'tsc' : target;
    return {
      ok: true,
      argv: [directBin, ...restArgs],
      normalized: trimmed,
    };
  }

  if (bin === 'npm') {
    const sub = argv[1];
    if (!sub || !ALLOWED_NPM_SUBCOMMANDS.has(sub)) {
      return {
        ok: false,
        error: `npm 仅允许执行安全子命令（${Array.from(ALLOWED_NPM_SUBCOMMANDS).join(', ')}），禁止在线安装依赖。`,
      };
    }
  }

  if (bin === 'node') {
    const hasEval = argv.some((a) => a === '-e' || a === '--eval' || a === '-p' || a === '--print');
    if (hasEval) {
      return { ok: false, error: '安全策略禁止使用 node -e / --eval 执行内联代码。' };
    }
  }

  return { ok: true, argv, normalized: trimmed };
}
