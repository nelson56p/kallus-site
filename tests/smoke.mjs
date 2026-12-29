#!/usr/bin/env node
// Kallus smoke test (v158). Headless Chromium checks at 360px, 390px and 1280px.
//   BASE_URL=https://kallus.app node tests/smoke.mjs     test a live / staging deployment
//   node tests/smoke.mjs                                 auto-start a local Cloudflare-Pages-like static server
// Playwright is resolved from the PLAYWRIGHT_MODULE env var, a local install, or the box's shared copy.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadChromium() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core', '/workspace/kallus-audit-dec18/node_modules/playwright-core'].filter(Boolean);
  for (const c of candidates) { try { const m = require(c); if (m.chromium) return m.chromium; } catch { /* next */ } }
  throw new Error('Playwright not found. Install it (npm i -D playwright) or set PLAYWRIGHT_MODULE.');
}
function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (fs.existsSync(p)) return p;
  return undefined; // let Playwright use its bundled browser
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4' };

// Minimal Cloudflare Pages emulation: pretty URLs (/schools -> schools.html), 404.html with status 404,
// _redirects 200 rewrites to the SPA shell, and /api/* answered with 204 so nothing depends on the worker locally.
function startLocalServer() {
  const rewrites = [];
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '_redirects'), 'utf8').split('\n')) {
      const [from, to, code] = line.trim().split(/\s+/);
      if (!from || from.startsWith('#') || code !== '200') continue;
      const re = new RegExp('^' + from.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+').replace(/\*/g, '.*') + '$');
      rewrites.push({ re, to });
    }
  } catch { /* no _redirects */ }
  const safe = (p) => { const f = path.normalize(path.join(ROOT, p)); return f.startsWith(ROOT) ? f : null; };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) { res.writeHead(204); res.end(); return; }
    const send = (file, status) => {
      const ext = path.extname(file) || (file.endsWith('security.txt') ? '.txt' : '');
      res.writeHead(status, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' });
      fs.createReadStream(file).pipe(res);
    };
    if (p === '/') return send(path.join(ROOT, 'index.html'), 200);
    const direct = safe(p);
    if (direct && fs.existsSync(direct) && fs.statSync(direct).isFile()) return send(direct, 200);
    if (direct && fs.existsSync(direct + '.html')) return send(direct + '.html', 200);
    if (p.endsWith('/') && direct && fs.existsSync(path.join(direct, 'index.html'))) return send(path.join(direct, 'index.html'), 200);
    const rw = rewrites.find((r) => r.re.test(p));
    if (rw) return send(path.join(ROOT, rw.to === '/' ? 'index.html' : rw.to.replace(/^\//, '')), 200);
    return send(path.join(ROOT, '404.html'), 404);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const results = [];
const check = (pass, name, detail = '') => { results.push({ pass: !!pass, name }); console.log((pass ? 'PASS' : 'FAIL') + ': ' + name + (detail ? ' — ' + detail : '')); };

const sri384 = (buf) => 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');
const sha256short = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);

let server = null;
let BASE = (process.env.BASE_URL || '').replace(/\/$/, '');
if (!BASE) { server = await startLocalServer(); BASE = 'http://127.0.0.1:' + server.address().port; }
const LOCAL = !!server;
console.log('Smoke target: ' + BASE + (LOCAL ? ' (local Pages-like server)' : ''));

const chromium = loadChromium();
const exe = chromePath();
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : {}), args: ['--no-sandbox'] });

const PAGES = [
  ['/', 200], ['/schools', 200], ['/help', 200], ['/terms.html', 200], ['/privacy.html', 200], ['/support.html', 200], ['/subprocessors.html', 200], ['/ferpa-dpa.html', 200],
  ['/.well-known/security.txt', 200], ['/kallus-trade-school-handout.pdf', 200], ['/kallus-ferpa-dpa-template.pdf', 200], ['/does-not-exist-ci-check', 404],
];
const VIEWPORTS = [[360, 780, true], [390, 844, true], [1280, 860, false]];
const SHELLS = new Set(['/', '/schools', '/help', '/does-not-exist-ci-check']);

// Expected SRI from the deployed app.js / licensing-rules.js themselves.
async function fetchBuf(p) {
  const r = await fetch(BASE + p, { redirect: 'follow' });
  return { status: r.status, type: r.headers.get('content-type') || '', buf: Buffer.from(await r.arrayBuffer()), text: null };
}

try {
  const appjs = await fetchBuf('/app.js');
  const lic = await fetchBuf('/licensing-rules.js');
  check(appjs.status === 200, 'app.js served (200)', String(appjs.status));
  const wantJs = sri384(appjs.buf), wantLic = sri384(lic.buf), wantJsV = sha256short(appjs.buf);
  const release = (/const KALLUS_RELEASE = '(v\d+)'/.exec(appjs.buf.toString('utf8')) || [])[1] || null;
  const sw = await fetchBuf('/sw.js');
  const swRel = (/kallus-live-(v\d+)/.exec(sw.buf.toString('utf8')) || [])[1] || null;
  check(!!release && release === swRel, 'release constant in app.js matches sw.js cache name', release + ' vs ' + swRel);
  check(sw.buf.toString('utf8').includes("'./app.js?v=" + wantJsV + "'"), 'sw.js precaches the current app.js hash', wantJsV);

  const sec = await fetchBuf('/.well-known/security.txt');
  const secText = sec.buf.toString('utf8');
  check(sec.status === 200 && /^text\/plain/.test(sec.type), 'security.txt is 200 text/plain', sec.status + ' ' + sec.type);
  check(/charset=utf-8/i.test(sec.type), 'security.txt declares charset=utf-8', sec.type);
  check(/^Contact: mailto:support@kallus\.app$/m.test(secText) && /^Canonical: https:\/\/kallus\.app\/\.well-known\/security\.txt$/m.test(secText) && /^Expires: \d{4}-\d{2}-\d{2}T/m.test(secText) && Date.parse((/^Expires: (.+)$/m.exec(secText) || [])[1]) > Date.now(), 'security.txt has RFC 9116 Contact, Canonical and a future Expires');

  for (const [w, h, mobile] of VIEWPORTS) {
    for (const [p, wantStatus] of PAGES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const t = m.text();
        // The deliberate 404 page check logs the document's own 404 status; that is expected, not an app error.
        if (wantStatus === 404 && /status of 404/.test(t) && (m.location()?.url || '').includes(p)) return;
        errs.push('console: ' + t);
      });
      page.on('requestfailed', (r) => { const u = r.url(); if (u.startsWith(BASE) && !/telemetry/.test(u)) errs.push('requestfailed: ' + u + ' ' + (r.failure()?.errorText || '')); });
      const label = w + 'px ' + p;
      try {
        const resp = await page.goto(BASE + p, { waitUntil: p.endsWith('.pdf') ? 'load' : 'networkidle', timeout: 45000 });
        check(resp && resp.status() === wantStatus, label + ' status ' + wantStatus, resp ? String(resp.status()) : 'no response');
        if (p === '/.well-known/security.txt' || p.endsWith('.pdf')) { await ctx.close(); continue; }
        await page.waitForTimeout(600);
        const info = await page.evaluate(() => {
          const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
          return {
            sri: [...document.querySelectorAll('script[src*="app.js"],link[href*="app.js"]')].map((e) => ({ ref: e.getAttribute('src') || e.getAttribute('href'), integrity: e.getAttribute('integrity') })),
            lic: [...document.querySelectorAll('script[src*="licensing-rules.js"]')].map((e) => e.getAttribute('integrity')),
            dup: [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))],
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
            textLen: (document.body && document.body.innerText || '').trim().length,
            title: document.title,
          };
        });
        if (SHELLS.has(p)) {
          check(info.sri.length >= 1 && info.sri.every((s) => s.integrity === wantJs && s.ref.includes('?v=' + wantJsV)), label + ' app.js SRI + hash match deployed app.js', JSON.stringify(info.sri));
          if (SHELLS.has(p)) check(info.lic.length >= 1 && info.lic.every((s) => s === wantLic), label + ' licensing-rules.js SRI matches');
          check(info.textLen > 40, label + ' rendered visible content (not blank)', 'chars=' + info.textLen);
        }
        check(info.dup.length === 0, label + ' zero duplicate DOM IDs', info.dup.join(','));
        check(!info.overflow, label + ' zero horizontal overflow');
        check(errs.length === 0, label + ' zero console / page errors', errs.slice(0, 4).join(' | '));
      } catch (e) {
        check(false, label + ' loaded', String(e.message || e).slice(0, 200));
      }
      await ctx.close();
    }

    // Demo mode: Me -> Account & Security intact
    {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
      const label = w + 'px /?demo=1#/me';
      try {
        await page.goto(BASE + '/?demo=1#/me', { waitUntil: 'networkidle', timeout: 45000 });
        await page.waitForSelector('.as-card', { timeout: 15000 }).catch(() => {});
        const info = await page.evaluate(() => {
          const c = document.querySelector('.as-card');
          const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
          return { card: !!c, rows: c ? c.querySelectorAll('.as-row').length : 0, text: c ? c.innerText : '', dup: [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))], overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
        });
        check(info.card && info.rows === 4 && /Account & Security/.test(info.text), label + ' Account & Security card with 4 rows', 'rows=' + info.rows);
        check(info.dup.length === 0, label + ' zero duplicate DOM IDs', info.dup.join(','));
        check(!info.overflow, label + ' zero horizontal overflow');
        check(errs.length === 0, label + ' zero console / page errors', errs.slice(0, 4).join(' | '));
      } catch (e) {
        check(false, label + ' loaded', String(e.message || e).slice(0, 200));
      }
      await ctx.close();
    }
    // v158: Profile overflow + avatar lightbox
    for (const [route, kind] of [['/?demo=1#/u/u_jess', 'photo'], ['/?demo=1#/u/u_cody', 'monogram'], ['/?demo=1#/u/u_ray', 'member'], ['/?demo=1#/passport', 'passport']]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
      const label = w + 'px ' + route;
      try {
        await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 45000 });
        await page.waitForSelector('.kl-tcard', { timeout: 15000 });
        await page.waitForTimeout(500);
        const info = await page.evaluate(() => {
          const card = document.querySelector('.kl-tcard');
          const cr = card.getBoundingClientRect();
          const stats = [...document.querySelectorAll('.kl-tstats > *')].map((e) => {
            const r = e.getBoundingClientRect();
            return { t: (e.innerText || '').replace(/\s+/g, ' ').trim(), left: r.left, right: r.right };
          });
          const acts = [...document.querySelectorAll('.kl-pp-acts > *')].map((e) => {
            const r = e.getBoundingClientRect();
            return { t: (e.innerText || '').trim(), left: r.left, right: r.right };
          });
          const back = document.querySelector('.top .iconbtn');
          return {
            sw: document.documentElement.scrollWidth,
            iw: window.innerWidth,
            cardLeft: cr.left,
            cardRight: cr.right,
            stats,
            acts,
            backLeft: back ? back.getBoundingClientRect().left : null,
            zoom: document.querySelectorAll('[data-avatar-zoom]').length,
            medTag: document.querySelector('.kl-pp-hero .kl-med')?.tagName || '',
          };
        });
        const statsFit = info.stats.length >= 3 && info.stats.every((s) => s.left >= -1 && s.right <= info.iw + 1);
        const actsFit = info.acts.every((s) => s.left >= -1 && s.right <= info.iw + 1);
        const labels = info.stats.map((s) => s.t).join(' | ');
        check(info.sw <= info.iw + 1, label + ' zero horizontal overflow', 'sw=' + info.sw + ' iw=' + info.iw);
        check(info.cardLeft >= 0 && info.cardRight <= info.iw + 1, label + ' titanium card fully inside viewport', 'card=' + Math.round(info.cardLeft) + '-' + Math.round(info.cardRight));
        check(statsFit, label + ' all stat columns fit inside viewport', labels);
        check(actsFit, label + ' profile action buttons fit inside viewport', info.acts.map((a) => a.t + '@' + Math.round(a.right)).join(', '));
        if (info.backLeft != null) check(info.backLeft >= 0, label + ' back button not clipped on the left', 'left=' + info.backLeft);
        if (kind === 'photo') check(info.zoom >= 1 && info.medTag === 'BUTTON', label + ' uploaded profile photo is an enlarge button');
        if (kind === 'monogram' || kind === 'passport') check(info.zoom === 0 && info.medTag === 'DIV', label + ' monogram avatar is not an enlarge button', 'zoom=' + info.zoom + ' tag=' + info.medTag);
        check(errs.length === 0, label + ' zero console / page errors', errs.slice(0, 3).join(' | '));

        if (kind === 'photo' && (w === 360 || w === 390)) {
          await page.locator('[data-avatar-zoom]').first().click();
          await page.waitForSelector('.lb-avatar', { timeout: 5000 });
          await page.waitForTimeout(250);
          const lb = await page.evaluate(() => {
            const b = document.querySelector('.lb-avatar');
            const img = b && b.querySelector('img');
            const x = b && b.querySelector('.lb-x');
            const xr = x && x.getBoundingClientRect();
            return { open: !!b, nw: img ? img.naturalWidth : 0, cap: b ? (b.querySelector('.lb-av-cap')?.innerText || '') : '', xw: xr ? xr.width : 0, xh: xr ? xr.height : 0, locked: document.body.style.overflow === 'hidden' };
          });
          check(lb.open && lb.nw > 0, label + ' tapping uploaded profile photo opens lightbox with loaded image', 'nw=' + lb.nw);
          check(/Jess Whitaker/.test(lb.cap) && /@jesswhit/.test(lb.cap), label + ' lightbox caption shows name and handle', lb.cap.replace(/\n/g, ' '));
          check(lb.xw >= 44 && lb.xh >= 44, label + ' lightbox close button is at least 44px', lb.xw + 'x' + lb.xh);
          check(lb.locked, label + ' lightbox locks body scroll');
          await page.keyboard.press('Escape');
          await page.waitForTimeout(150);
          check(await page.locator('.lb-avatar').count() === 0, label + ' Escape closes avatar lightbox');
          check(await page.evaluate(() => document.body.style.overflow !== 'hidden'), label + ' body scroll lock restored after Escape');

          await page.locator('[data-avatar-zoom]').first().click();
          await page.waitForSelector('.lb-avatar');
          await page.locator('.lb-avatar .lb-x').click();
          await page.waitForTimeout(150);
          check(await page.locator('.lb-avatar').count() === 0, label + ' close button closes avatar lightbox');

          await page.locator('[data-avatar-zoom]').first().click();
          await page.waitForSelector('.lb-avatar');
          await page.mouse.click(6, 6);
          await page.waitForTimeout(150);
          check(await page.locator('.lb-avatar').count() === 0, label + ' backdrop tap closes avatar lightbox');
        }
        if ((kind === 'monogram' || kind === 'passport') && (w === 360 || w === 390)) {
          await page.locator('.kl-pp-hero .kl-med').first().click();
          await page.waitForTimeout(200);
          check(await page.locator('.lb-avatar').count() === 0, label + ' tapping monogram avatar does not open a lightbox');
        }
      } catch (e) {
        check(false, label + ' profile checks ran', String(e.message || e).slice(0, 220));
      }
      await ctx.close();
    }
  }

} finally {
  await browser.close();
  if (server) server.close();
}

const failed = results.filter((r) => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' smoke checks passed on ' + BASE);
process.exit(failed.length ? 1 : 0);
