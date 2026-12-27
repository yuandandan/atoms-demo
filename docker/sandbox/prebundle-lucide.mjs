#!/usr/bin/env node
/**
 * Pre-bundles lucide-react ESM entry (1,500+ individual icon files) into a single
 * fast ESM file during sandbox image build.
 * Preserves dist/lucide-react.d.ts so `tsc --noEmit` retains complete type safety,
 * while eliminating the esbuild multi-thousand-file scan spike that caused OOM (137).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const depsRoot = '/opt/sandbox-deps';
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
const outRel = './dist/esm/lucide-react.bundle.mjs';
const outAbs = path.resolve(lucideDir, outRel);

if (!fs.existsSync(entryAbs)) {
  console.error('[prebundle-lucide] lucide-react ESM entry not found:', entryAbs);
  process.exit(1);
}

const t0 = Date.now();
execFileSync(
  esbuildBin,
  [
    entryAbs,
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--target=es2020',
    '--external:react',
    '--minify-syntax',
    '--tree-shaking=true',
    `--outfile=${outAbs}`,
  ],
  { stdio: 'inherit' },
);

const bundleSizeKb = (fs.statSync(outAbs).size / 1024).toFixed(1);

// Point main ESM entry & exports["."] to the single pre-bundled file while keeping types intact
const typesPath =
  (typeof pkg.types === 'string' && pkg.types) ||
  (typeof pkg.typings === 'string' && pkg.typings) ||
  './dist/lucide-react.d.ts';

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

// Verify the pre-bundled file exists and types file is preserved
const typesAbs = path.resolve(lucideDir, typesPath);
if (!fs.existsSync(outAbs) || !fs.existsSync(typesAbs)) {
  console.error('[prebundle-lucide] Verification failed: bundle or types missing.');
  process.exit(1);
}

console.log(
  `[prebundle-lucide] Pre-bundled lucide-react -> ${outRel} (${bundleSizeKb} KB) in ${Date.now() - t0}ms; types preserved at ${typesPath}`,
);
