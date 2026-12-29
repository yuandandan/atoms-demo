#!/usr/bin/env node
/**
 * Safe incremental npm package installer for Atoms sandbox containers.
 * - Pre-installed base packages live in parent `/opt/sandbox/node_modules` and are skipped.
 * - Project-specific packages install into `/opt/sandbox/workspace/node_modules` with `--ignore-scripts`.
 * - Enforces package name validation, heavy-package blocklist, and per-project disk quota.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SANDBOX_ROOT = process.env.SANDBOX_DEPS_ROOT || '/opt/sandbox';
const WORKSPACE_DIR = process.env.SANDBOX_WORKSPACE_DIR || '/opt/sandbox/workspace';
const MAX_PACKAGES_PER_CALL = 5;
const MAX_NODE_MODULES_BYTES = 180 * 1024 * 1024; // 180 MB per project

const VALID_SPEC_RE =
  /^(@[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,127}(@[0-9a-zA-Z^~.*_+-]{1,40})?$/;

const BLOCKED_PACKAGES = new Set([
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

function extractPackageName(spec) {
  if (spec.startsWith('@')) {
    const slashIdx = spec.indexOf('/');
    const atIdx = spec.indexOf('@', slashIdx + 1);
    return atIdx === -1 ? spec : spec.slice(0, atIdx);
  }
  const atIdx = spec.indexOf('@');
  return atIdx === -1 ? spec : spec.slice(0, atIdx);
}

function loadPreinstalledNames() {
  const pkgPath = path.join(SANDBOX_ROOT, 'package.json');
  const names = new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    for (const k of Object.keys(parsed.dependencies || {})) names.add(k);
    for (const k of Object.keys(parsed.devDependencies || {})) names.add(k);
  } catch {
    // ignore
  }
  return names;
}

function computeDirSizeBytes(dir, limitBytes) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
          if (total > limitBytes) return total;
        } catch {
          // ignore
        }
      }
    }
  }
  return total;
}

function main() {
  const [action, ...rawSpecs] = process.argv.slice(2);
  if (action !== 'install' && action !== 'uninstall') {
    console.error('[atoms-pkg] Usage: atoms-pkg <install|uninstall> <pkg...>');
    process.exit(2);
  }

  const specs = rawSpecs.map((s) => s.trim()).filter(Boolean);
  if (specs.length === 0) {
    console.error('[atoms-pkg] Please specify at least one package name.');
    process.exit(2);
  }
  if (specs.length > MAX_PACKAGES_PER_CALL) {
    console.error(`[atoms-pkg] Maximum ${MAX_PACKAGES_PER_CALL} packages per command.`);
    process.exit(2);
  }

  for (const spec of specs) {
    if (!VALID_SPEC_RE.test(spec)) {
      console.error(`[atoms-pkg] Invalid package specifier rejected: "${spec}"`);
      process.exit(2);
    }
    const pkgName = extractPackageName(spec);
    if (BLOCKED_PACKAGES.has(pkgName)) {
      console.error(
        `[atoms-pkg] Package "${pkgName}" is blocked in sandbox (heavy native/browser binary).`,
      );
      process.exit(2);
    }
  }

  const preinstalled = loadPreinstalledNames();
  const skipped = [];
  const filtered = [];
  for (const spec of specs) {
    const name = extractPackageName(spec);
    if (preinstalled.has(name)) {
      skipped.push(name);
    } else {
      filtered.push(spec);
    }
  }

  if (skipped.length > 0) {
    console.log(`[atoms-pkg] Pre-installed in base sandbox (skipped): ${skipped.join(', ')}`);
  }

  if (filtered.length === 0) {
    console.log('[atoms-pkg] All requested packages are already pre-installed.');
    process.exit(0);
  }

  // Clean up legacy node_modules symlink if present
  const localNodeModules = path.join(WORKSPACE_DIR, 'node_modules');
  try {
    const st = fs.lstatSync(localNodeModules);
    if (st.isSymbolicLink()) {
      fs.unlinkSync(localNodeModules);
    }
  } catch {
    // does not exist yet
  }

  if (action === 'install') {
    if (fs.existsSync(localNodeModules)) {
      const currentBytes = computeDirSizeBytes(localNodeModules, MAX_NODE_MODULES_BYTES);
      if (currentBytes >= MAX_NODE_MODULES_BYTES) {
        console.error(
          `[atoms-pkg] Project node_modules exceeds quota (${Math.round(MAX_NODE_MODULES_BYTES / 1024 / 1024)}MB). Remove unused packages first.`,
        );
        process.exit(1);
      }
    }

    const npmArgs = [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      '--omit=optional',
      ...filtered,
    ];
    execFileSync('npm', npmArgs, {
      cwd: WORKSPACE_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        npm_config_cache: '/tmp/.npm',
      },
    });

    if (fs.existsSync(localNodeModules)) {
      const afterBytes = computeDirSizeBytes(localNodeModules, MAX_NODE_MODULES_BYTES);
      if (afterBytes > MAX_NODE_MODULES_BYTES) {
        console.error(
          `[atoms-pkg] Installed packages exceeded ${Math.round(MAX_NODE_MODULES_BYTES / 1024 / 1024)}MB quota; rolling back...`,
        );
        try {
          execFileSync(
            'npm',
            [
              'uninstall',
              '--ignore-scripts',
              '--no-audit',
              '--no-fund',
              '--no-package-lock',
              ...filtered.map(extractPackageName),
            ],
            {
              cwd: WORKSPACE_DIR,
              stdio: 'pipe',
              env: { ...process.env, npm_config_cache: '/tmp/.npm' },
            },
          );
        } catch {
          // ignore cleanup failure
        }
        process.exit(1);
      }
      console.log(
        `[atoms-pkg] Installed ${filtered.join(', ')} (project node_modules: ${(afterBytes / 1024 / 1024).toFixed(1)} MB)`,
      );
    }
    return;
  }

  // uninstall
  execFileSync(
    'npm',
    [
      'uninstall',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      ...filtered.map(extractPackageName),
    ],
    {
      cwd: WORKSPACE_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        npm_config_cache: '/tmp/.npm',
      },
    },
  );
  console.log(`[atoms-pkg] Uninstalled ${filtered.join(', ')}`);
}

main();
