#!/usr/bin/env node
/**
 * Pre-bundles lucide-react ESM entry (1,500+ individual icon files) into a single
 * fast, tree-shakeable ESM file during sandbox image build.
 * - Strips the top-level `export { index as icons }` namespace re-export that prevents
 *   Rollup tree-shaking of unused icons.
 * - Annotates every `createLucideIcon(...)` call with PURE so `vite build` only bundles
 *   icons actually imported by the app (cutting ~500KB dead code and build time to ~3s).
 * - Preserves `dist/lucide-react.d.ts` so `tsc --noEmit` retains complete type safety.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const depsRoot = process.env.SANDBOX_DEPS_ROOT || '/opt/sandbox';
const lucideDir = path.join(depsRoot, 'node_modules', 'lucide-react');
const esbuildBin = path.join(depsRoot, 'node_modules', '.bin', 'esbuild');
const pkgJsonPath = path.join(lucideDir, 'package.json');

if (!fs.existsSync(pkgJsonPath)) {
  console.error('[prebundle-lucide] lucide-react package.json not found:', pkgJsonPath);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
const entryRel =
  (typeof pkg.module === 'string' && pkg.module) ||
  (pkg.exports?.['.']?.import?.default ?? pkg.exports?.['.']?.import) ||
  './dist/esm/lucide-react.js';

const entryAbs = path.resolve(lucideDir, entryRel);
const entryDir = path.dirname(entryAbs);
const outRel = './dist/esm/lucide-react.bundle.mjs';
const outAbs = path.resolve(lucideDir, outRel);

if (!fs.existsSync(entryAbs)) {
  console.error('[prebundle-lucide] lucide-react ESM entry not found:', entryAbs);
  process.exit(1);
}

const t0 = Date.now();
const rawEntry = fs.readFileSync(entryAbs, 'utf8');
const cleanEntry = rawEntry.replace(
  /^import \* as index from ['"]\.\/icons\/index\.js['"];\r?\nexport \{ index as icons \};\r?\n?/m,
  '',
);
const tmpEntryAbs = path.join(entryDir, '_atoms_clean_entry.js');
fs.writeFileSync(tmpEntryAbs, cleanEntry, 'utf8');

try {
  execFileSync(
    esbuildBin,
    [
      tmpEntryAbs,
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--target=es2020',
      '--external:react',
      '--legal-comments=none',
      `--outfile=${outAbs}`,
    ],
    { stdio: 'inherit' },
  );
} finally {
  fs.rmSync(tmpEntryAbs, { force: true });
}

// Mark every createLucideIcon(...) factory invocation as PURE so Rollup tree-shakes unused icons
const bundled = fs
  .readFileSync(outAbs, 'utf8')
  .replace(/(?<!@__PURE__ \*\/ )createLucideIcon\(/g, '/* @__PURE__ */ createLucideIcon(');
fs.writeFileSync(outAbs, bundled, 'utf8');

const bundleSizeKb = (Buffer.byteLength(bundled, 'utf8') / 1024).toFixed(1);
const pureCount = (bundled.match(/@__PURE__/g) || []).length;

const rawTypesPath =
  (typeof pkg.types === 'string' && pkg.types) ||
  (typeof pkg.typings === 'string' && pkg.typings) ||
  './dist/lucide-react.d.ts';
const typesPath = rawTypesPath.startsWith('./') ? rawTypesPath : `./${rawTypesPath}`;

pkg.module = outRel;
pkg.sideEffects = false;
pkg.types = typesPath;

if (pkg.exports && typeof pkg.exports === 'object') {
  const existingDot =
    pkg.exports['.'] && typeof pkg.exports['.'] === 'object' ? pkg.exports['.'] : {};
  pkg.exports['.'] = {
    ...existingDot,
    types: typesPath,
    import: outRel,
    default: outRel,
  };
} else {
  pkg.exports = {
    '.': {
      types: typesPath,
      import: outRel,
      default: outRel,
    },
    './package.json': './package.json',
  };
}

fs.writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

const typesAbs = path.resolve(lucideDir, typesPath);
if (!fs.existsSync(outAbs) || !fs.existsSync(typesAbs)) {
  console.error('[prebundle-lucide] Verification failed: bundle or types missing.');
  process.exit(1);
}

console.log(
  `[prebundle-lucide] Pre-bundled tree-shakeable lucide-react -> ${outRel} (${bundleSizeKb} KB, ${pureCount} PURE annotations) in ${Date.now() - t0}ms; types preserved at ${typesPath}`,
);
