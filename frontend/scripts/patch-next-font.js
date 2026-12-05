/**
 * Patches Next.js Google font loader so font URLs without a trailing extension
 * (e.g. https://fonts.gstatic.com/l/font?kit=...) resolve to woff2 instead of
 * throwing TypeError: Cannot read properties of null (reading '1').
 */
const fs = require('fs');
const path = require('path');

const loaderPath = path.join(
  __dirname,
  '..',
  'node_modules',
  'next',
  'dist',
  'compiled',
  '@next',
  'font',
  'dist',
  'google',
  'loader.js'
);

if (!fs.existsSync(loaderPath)) {
  console.log('[patch-next-font] loader.js not found, skipping.');
  process.exit(0);
}

const original = fs.readFileSync(loaderPath, 'utf8');
const marker = '/* patched-next-font-ext */';

if (original.includes(marker)) {
  console.log('[patch-next-font] Already patched.');
  process.exit(0);
}

const target = 'const ext = /\\.(woff|woff2|eot|ttf|otf)$/.exec(googleFontFileUrl)[1];';
const replacement =
  `${marker} const _extMatch = /\\.(woff|woff2|eot|ttf|otf)(?:$|\\?)/.exec(googleFontFileUrl); ` +
  `const ext = _extMatch ? _extMatch[1] : (fontFileBuffer && fontFileBuffer.slice(0, 4).toString('ascii') === 'wOFF' ? 'woff' : 'woff2');`;

if (!original.includes(target)) {
  console.log('[patch-next-font] Target pattern not found; loader may already support extensionless font URLs.');
  process.exit(0);
}

fs.writeFileSync(loaderPath, original.replace(target, replacement), 'utf8');
console.log('[patch-next-font] Successfully patched Next.js Google font loader.');
