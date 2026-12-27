#!/usr/bin/env node
// Kallus shell builder (v157).
// Computes content hashes (?v=<sha256 first 10 hex>) for app.js, app.css and licensing-rules.js plus the
// SHA-384 SRI for app.js and licensing-rules.js, writes them into index.html and sw.js precache, then
// deterministically regenerates help.html, schools.html and 404.html from index.html while keeping each
// page's own <title>, description, Open Graph / Twitter tags (including og:image:alt) and canonical link.
//
//   node scripts/build-shells.mjs          write mode
//   node scripts/build-shells.mjs --check  verify only; exit 1 with the exact mismatch if anything is stale
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sha256short = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 10);
const sri384 = (f) => 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(path.join(ROOT, f))).digest('base64');

const H = {
  js: sha256short('app.js'),
  css: sha256short('app.css'),
  lic: sha256short('licensing-rules.js'),
  jsSri: sri384('app.js'),
  licSri: sri384('licensing-rules.js'),
};

// Per-page metadata that must survive regeneration. Captured from the page's CURRENT content.
const META = [
  ['title', /<title>[^<]*<\/title>/],
  ['description', /<meta name="description" content="[^"]*">/],
  ['og:title', /<meta property="og:title" content="[^"]*">/],
  ['og:description', /<meta property="og:description" content="[^"]*">/],
  ['og:url', /<meta property="og:url" content="[^"]*">/],
  ['canonical', /<link rel="canonical" href="[^"]*">/],
  ['og:image', /<meta property="og:image" content="[^"]*">/],
  ['og:image:alt', /<meta property="og:image:alt" content="[^"]*">/],
  ['twitter:title', /<meta name="twitter:title" content="[^"]*">/],
  ['twitter:description', /<meta name="twitter:description" content="[^"]*">/],
  ['twitter:image', /<meta name="twitter:image" content="[^"]*">/],
];
const DERIVED = ['help.html', 'schools.html', '404.html'];

function stampIndex(html) {
  let out = html;
  const rep = (re, to, label) => {
    if (!re.test(out)) throw new Error('index.html: could not find ' + label);
    out = out.replace(re, to);
  };
  rep(/href="\/app\.css\?v=[0-9a-f]+"/g, 'href="/app.css?v=' + H.css + '"', 'app.css link');
  rep(/src="\/licensing-rules\.js\?v=[0-9a-f]+" integrity="sha384-[^"]+"/g, 'src="/licensing-rules.js?v=' + H.lic + '" integrity="' + H.licSri + '"', 'licensing-rules.js script');
  const jsRe = /(href|src)="\/app\.js\?v=[0-9a-f]+" integrity="sha384-[^"]+"/g;
  const n = (out.match(jsRe) || []).length;
  if (n < 1) throw new Error('index.html: could not find app.js references');
  out = out.replace(jsRe, (_m, attr) => attr + '="/app.js?v=' + H.js + '" integrity="' + H.jsSri + '"');
  return out;
}

function stampSw(sw) {
  let out = sw;
  for (const [file, v] of [['licensing-rules.js', H.lic], ['app.js', H.js], ['app.css', H.css]]) {
    const re = new RegExp("'\\./" + file.replace('.', '\\.') + "\\?v=[0-9a-f]+'", 'g');
    if (!re.test(out)) throw new Error('sw.js: could not find precache entry for ' + file);
    out = out.replace(re, "'./" + file + '?v=' + v + "'");
  }
  return out;
}

function derive(indexHtml, currentDerived, name) {
  let out = indexHtml;
  for (const [label, re] of META) {
    const want = currentDerived.match(re);
    if (!want) {
      // 404.html intentionally mirrors index.html; only require tags that exist in index.
      if (!re.test(indexHtml)) continue;
      throw new Error(name + ': missing ' + label);
    }
    if (!re.test(out)) throw new Error('index.html: missing ' + label);
    out = out.replace(re, want[0]);
  }
  return out;
}

const problems = [];
const writes = [];
const indexNow = read('index.html');
const indexNext = stampIndex(indexNow);
if (indexNext !== indexNow) problems.push('index.html: asset hashes / SRI are stale (expected app.js?v=' + H.js + ' ' + H.jsSri + ', app.css?v=' + H.css + ', licensing-rules.js?v=' + H.lic + ')');
writes.push(['index.html', indexNext]);

const swNow = read('sw.js');
const swNext = stampSw(swNow);
if (swNext !== swNow) problems.push('sw.js: precache ?v= hashes are stale');
writes.push(['sw.js', swNext]);

for (const name of DERIVED) {
  const cur = fs.existsSync(path.join(ROOT, name)) ? read(name) : indexNext;
  const next = derive(indexNext, cur, name);
  if (next !== cur) {
    // Explain: is it asset drift or metadata drift?
    const metaDiff = META.filter(([, re]) => (cur.match(re) || [''])[0] !== (next.match(re) || [''])[0]).map(([l]) => l);
    problems.push(name + ': does not match index.html shell' + (metaDiff.length ? ' (metadata differs: ' + metaDiff.join(', ') + ')' : ' (stale asset hashes / SRI or body drift)'));
  }
  writes.push([name, next]);
}

if (CHECK) {
  if (problems.length) {
    console.error('build-shells --check FAILED:');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  console.log('build-shells --check OK: index.html, help.html, schools.html, 404.html and sw.js match app.js?v=' + H.js + ', app.css?v=' + H.css + ', licensing-rules.js?v=' + H.lic);
  process.exit(0);
}
for (const [f, c] of writes) fs.writeFileSync(path.join(ROOT, f), c);
console.log('build-shells: wrote shells. app.js?v=' + H.js + ' ' + H.jsSri + ' | app.css?v=' + H.css + ' | licensing-rules.js?v=' + H.lic);
