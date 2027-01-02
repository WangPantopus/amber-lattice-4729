#!/usr/bin/env node
// ============================================================
// BRAND ASSET VERIFICATION — verifies that the Pantopus C / Curl
// waving-octopus brand mark, tokens, and original Logo Kit assets stay
// aligned across web, iOS, and Android.
//
// Original lossless assets from the Pantopus C Logo Kit live in:
//   docs/brand/pantopus-c/                (canonical archive, all 5 colorways)
//   frontend/apps/web/public/             (White on Red favicon, touch & PWA icons)
//   frontend/apps/ios/.../Assets.xcassets (White on Red AppIcon, adaptive Launch & marks)
//   frontend/apps/android/.../res/        (White on Red launcher, adaptive Launch & marks)
//
//   node scripts/build-icons.mjs --list   # verify every mirror & print targets
//   node scripts/build-icons.mjs          # verify every target exists on disk
// ============================================================

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..');
const appsRoot = join(webRoot, '..');

const BRAND_RED = '#F0323B';
const BRAND_BLUE = '#1555FF';
const OCTOPUS_HEAD = 'M23.5 64C12.5 29 33 1 61.5 1C91 1 109 30 95.5 58';

const TARGETS = [
  { label: 'ico', file: join(webRoot, 'public/favicon.ico') },
  { label: 'svg', file: join(webRoot, 'public/favicon.svg') },
  { label: '192', file: join(webRoot, 'public/icon-192.png') },
  { label: '512', file: join(webRoot, 'public/icon-512.png') },
  { label: '180', file: join(webRoot, 'public/apple-touch-icon.png') },
  { label: '1024', file: join(appsRoot, 'ios/Pantopus/Resources/Assets.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png') },
  { label: 'svg', file: join(appsRoot, 'ios/Pantopus/Resources/Assets.xcassets/PantopusLaunch.imageset/PantopusLaunch.svg') },
  { label: 'xml', file: join(appsRoot, 'android/app/src/main/res/drawable/ic_launcher_background.xml') },
  { label: 'xml', file: join(appsRoot, 'android/app/src/main/res/drawable/ic_notification.xml') },
  ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].map((density) => ({
    label: density,
    file: join(appsRoot, `android/app/src/main/res/mipmap-${density}/ic_launcher_foreground.png`),
  })),
];

const MIRRORS = [
  {
    file: join(webRoot, 'src/components/brand/PantopusMark.tsx'),
    needles: [OCTOPUS_HEAD, BRAND_RED, BRAND_BLUE, 'viewBox="0 0 1024 1024"'],
  },
  {
    file: join(webRoot, 'src/app/api/og/_mark.ts'),
    needles: [OCTOPUS_HEAD, BRAND_RED],
  },
  {
    file: join(webRoot, 'src/app/globals.css'),
    needles: [`--color-brand-red: ${BRAND_RED}`, `--color-brand-blue: ${BRAND_BLUE}`, `--color-brand-mark: ${BRAND_RED}`],
  },
  {
    file: join(webRoot, 'public/favicon.svg'),
    needles: [OCTOPUS_HEAD, BRAND_RED],
  },
  {
    file: join(webRoot, 'public/manifest.webmanifest'),
    needles: [`"theme_color": "${BRAND_RED}"`, `"background_color": "${BRAND_RED}"`],
  },
  {
    file: join(appsRoot, 'ios/Pantopus/Core/Design/Components/PantopusMark.swift'),
    needles: ['PantopusMark', 'PantopusTile', 'PantopusLogo'],
  },
  {
    file: join(appsRoot, 'android/app/src/main/java/app/pantopus/android/ui/theme/PantopusMark.kt'),
    needles: ['pantopus_mark', 'pantopus_tile', 'pantopus_horizontal'],
  },
];

function assertMirrorsAgree() {
  const drift = [];
  for (const { file, needles } of MIRRORS) {
    if (!existsSync(file)) {
      drift.push(`missing mirror file: ${relative(appsRoot, file)}`);
      continue;
    }
    const src = readFileSync(file, 'utf8');
    for (const needle of needles) {
      if (!src.includes(needle)) drift.push(`${relative(appsRoot, file)} no longer contains \`${needle}\``);
    }
  }
  for (const { file } of TARGETS) {
    if (!existsSync(file) || statSync(file).size === 0) {
      drift.push(`missing or empty icon asset: ${relative(appsRoot, file)}`);
    }
  }
  if (drift.length > 0) {
    console.error('\nBRAND ICON CHECK FAILED — brand assets or source mirrors drifted:\n');
    for (const d of drift) console.error(`  ${d}`);
    console.error('\nKeep web, iOS, and Android aligned with docs/brand/pantopus-c/.\n');
    process.exit(1);
  }
}

const argv = process.argv.slice(2);
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
const listOnly = argv.includes('--list');

assertMirrorsAgree();

const selected = TARGETS.filter((t) => !only || t.file.includes(only));
if (selected.length === 0) {
  console.error(`No target matches --only ${only}. Run with --list to see them.`);
  process.exit(1);
}

for (const t of selected) {
  const sizeLabel = listOnly ? t.label : `${statSync(t.file).size} B`;
  console.log(`${sizeLabel.padStart(8)}  ${relative(appsRoot, t.file)}`);
}
