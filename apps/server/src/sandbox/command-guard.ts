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
  'vue-tsc',
  'vite',
  'npm',
  'node',
  'tsx',
  'curl',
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

const ALLOWED_NPX_TARGETS = new Set(['tsc', 'vue-tsc', 'vite', 'typescript', 'tsx']);
const ALLOWED_NPM_READ_SUBCOMMANDS = new Set(['run', 'list', 'ls', '-v', '--version']);
const ALLOWED_NPM_INSTALL_SUBCOMMANDS = new Set(['install', 'i', 'add']);
const ALLOWED_NPM_UNINSTALL_SUBCOMMANDS = new Set(['uninstall', 'remove', 'rm', 'un']);
const ALLOWED_NPM_INSTALL_FLAGS = new Set([
  '-S',
  '--save',
  '-D',
  '--save-dev',
  '-E',
  '--save-exact',
  '--no-save',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
]);
const VALID_NPM_SPEC_RE =
  /^(@[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,127}(@[0-9a-zA-Z^~.*_+-]{1,40})?$/;
const MAX_NPM_PACKAGES_PER_CALL = 5;

const BLOCKED_NPM_PACKAGES = new Set([
  'playwright',
  '@playwright/test',
  'puppeteer',
  'puppeteer-core',
  'electron',
  'cypress',
  'chromium',
  'sharp',
  'canvas',
  'sqlite3',
  'better-sqlite3',
  'webpack',
  'next',
  'nuxt',
  '@angular/cli',
  'node-gyp',
  'esbuild',
]);

const ALLOWED_CURL_URL_RE = /^http:\/\/(127\.0\.0\.1|localhost):(3000|5173)(\/[^\s]*)?$/;
const ALLOWED_CURL_FLAGS = new Set([
  '-s',
  '-S',
  '-sS',
  '-i',
  '-I',
  '-f',
  '-fsS',
  '-sf',
  '--silent',
  '--show-error',
  '--fail',
  '-X',
  '--request',
  '-H',
  '--header',
  '-d',
  '--data',
  '--data-raw',
  '-m',
  '--max-time',
  '-w',
]);

export type ParsedCommandResult =
  | { ok: true; argv: string[]; normalized: string; mutatesPackages?: boolean }
  | { ok: false; error: string };

function extractNpmPackageName(spec: string): string {
  if (spec.startsWith('@')) {
    const slashIdx = spec.indexOf('/');
    const atIdx = spec.indexOf('@', slashIdx + 1);
    return atIdx === -1 ? spec : spec.slice(0, atIdx);
  }
  const atIdx = spec.indexOf('@');
  return atIdx === -1 ? spec : spec.slice(0, atIdx);
}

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
 * Validates curl arguments strictly to localhost:3000 / localhost:5173 for local API smoke testing.
 */
function validateCurlCommand(argv: string[], normalized: string): ParsedCommandResult {
  const args = argv.slice(1);
  let urlCount = 0;

  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token.startsWith('-')) {
      if (!ALLOWED_CURL_FLAGS.has(token)) {
        return {
          ok: false,
          error: `安全策略不支持 curl 参数 "${token}"（仅允许 -s/-S/-i/-X/-H/-d/-m）。`,
        };
      }
      if (
        token === '-X' ||
        token === '--request' ||
        token === '-H' ||
        token === '--header' ||
        token === '-d' ||
        token === '--data' ||
        token === '--data-raw' ||
        token === '-m' ||
        token === '--max-time' ||
        token === '-w'
      ) {
        i += 1; // skip flag value
        if (i >= args.length) {
          return { ok: false, error: `curl 参数 "${token}" 缺少值。` };
        }
      }
      continue;
    }

    if (!ALLOWED_CURL_URL_RE.test(token)) {
      return {
        ok: false,
        error: `curl 仅允许请求容器本地接口（http://127.0.0.1:3000/... 或 :5173/...），拒绝访问：${token}`,
      };
    }
    urlCount += 1;
  }

  if (urlCount !== 1) {
    return {
      ok: false,
      error: 'curl 命令必须包含且仅包含一个容器本地 URL（如 http://127.0.0.1:3000/api/health）。',
    };
  }

  // Enforce a safe max-time if caller omitted it
  const hasTimeout = args.some((a) => a === '-m' || a === '--max-time');
  const finalArgv = hasTimeout ? argv : ['curl', '--max-time', '10', ...args];
  return { ok: true, argv: finalArgv, normalized };
}

/**
 * Validates npm commands:
 * - Allows safe read/run subcommands (`npm run build`, `npm run typecheck`, `npm list`).
 * - Allows controlled incremental package installation/uninstallation routed through
 *   `/usr/local/bin/atoms-pkg` (enforcing `--ignore-scripts`, package name regex, and quota).
 */
function validateNpmCommand(argv: string[], normalized: string): ParsedCommandResult {
  const sub = argv[1];
  if (!sub) {
    return { ok: false, error: 'npm 命令缺少子命令（支持 run / install / uninstall / list）。' };
  }

  if (ALLOWED_NPM_READ_SUBCOMMANDS.has(sub)) {
    if (sub === 'run') {
      const scriptName = argv[2];
      if (!scriptName || !/^[a-zA-Z0-9:_-]{1,40}$/.test(scriptName)) {
        return {
          ok: false,
          error: 'npm run 缺少合法脚本名（如 npm run build / npm run typecheck）。',
        };
      }
    }
    return { ok: true, argv, normalized };
  }

  const isInstall = ALLOWED_NPM_INSTALL_SUBCOMMANDS.has(sub);
  const isUninstall = ALLOWED_NPM_UNINSTALL_SUBCOMMANDS.has(sub);
  if (!isInstall && !isUninstall) {
    return {
      ok: false,
      error: `npm 仅允许执行 run / install / uninstall / list 子命令，拒绝：npm ${sub}`,
    };
  }

  const packages: string[] = [];
  for (const token of argv.slice(2)) {
    if (token.startsWith('-')) {
      if (!ALLOWED_NPM_INSTALL_FLAGS.has(token)) {
        return {
          ok: false,
          error: `安全策略禁止 npm 参数 "${token}"（禁止全局安装、自定义 registry 或危险开关）。`,
        };
      }
      continue;
    }

    if (!VALID_NPM_SPEC_RE.test(token)) {
      return {
        ok: false,
        error: `非法的 npm 包名 "${token}"（仅允许标准 npm 包名或版本号，禁止 URL / Git / 本地路径）。`,
      };
    }

    const pkgName = extractNpmPackageName(token);
    if (BLOCKED_NPM_PACKAGES.has(pkgName)) {
      return {
        ok: false,
        error: `包 "${pkgName}" 属于重型原生/浏览器二进制依赖，受容器 512MB 内存限制禁止安装（SQLite 请直接使用内置 node:sqlite）。`,
      };
    }

    packages.push(token);
  }

  if (packages.length === 0) {
    return {
      ok: false,
      error: `npm ${sub} 必须明确指定 1–${MAX_NPM_PACKAGES_PER_CALL} 个第三方包名（如 npm install echarts pinia）。`,
    };
  }

  if (packages.length > MAX_NPM_PACKAGES_PER_CALL) {
    return {
      ok: false,
      error: `单次最多安装/卸载 ${MAX_NPM_PACKAGES_PER_CALL} 个 npm 包，请分批执行。`,
    };
  }

  return {
    ok: true,
    argv: ['node', '/usr/local/bin/atoms-pkg', isInstall ? 'install' : 'uninstall', ...packages],
    normalized,
    mutatesPackages: true,
  };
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
  if (trimmed.length > 500) {
    return { ok: false, error: '命令长度超过 500 字符安全上限。' };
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
      error: `命令 "${bin}" 不在容器安全白名单内（允许：npx tsc / npx vue-tsc / npm run / npm install / node / tsx / curl / ls / cat / grep / head / tail / find / wc）。`,
    };
  }

  if (bin === 'curl') {
    return validateCurlCommand(argv, trimmed);
  }

  if (bin === 'npx') {
    const target = argv.slice(1).find((arg) => !arg.startsWith('-'));
    if (!target || !ALLOWED_NPX_TARGETS.has(target)) {
      return {
        ok: false,
        error: `npx 仅允许调用预装工具（${Array.from(ALLOWED_NPX_TARGETS).join(', ')}），禁止下载任意远端包。`,
      };
    }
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
    return validateNpmCommand(argv, trimmed);
  }

  if (bin === 'node' || bin === 'tsx') {
    const hasEval = argv.some((a) => a === '-e' || a === '--eval' || a === '-p' || a === '--print');
    if (hasEval) {
      return {
        ok: false,
        error: `安全策略禁止使用 ${bin} -e / --eval 执行内联代码（如需测试容器接口请直接使用 curl http://127.0.0.1:3000/api/...）。`,
      };
    }
  }

  return { ok: true, argv, normalized: trimmed };
}
