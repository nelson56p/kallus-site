#!/usr/bin/env node
// Regenerates kallus-ferpa-dpa-template.pdf from ferpa-dpa.html using Headless Chrome.
// Usage: node scripts/build-ferpa-dpa-pdf.mjs [siteDir] [outPdf]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/workspace/kallus-audit-dec18/node_modules/playwright-core');

const siteDir = path.resolve(process.argv[2] || '.');
const outPdf = path.resolve(process.argv[3] || path.join(siteDir, 'kallus-ferpa-dpa-template.pdf'));
const fallbackSite = '/workspace/kallus-appstore/site';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\//, '');
  let fp = path.join(siteDir, rel);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    fp = path.join(fallbackSite, rel);
  }
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fp).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1200 } });
  await page.goto(`${base}/ferpa-dpa.html`, { waitUntil: 'networkidle' });
  await page.pdf({
    path: outPdf,
    format: 'Letter',
    printBackground: true,
    margin: { top: '0.55in', right: '0.55in', bottom: '0.6in', left: '0.55in' },
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: '<div style="width:100%;font-size:8px;color:#6b7280;text-align:center;font-family:Inter,system-ui,sans-serif;">Kallus LLC (MT Filing C1704345) · Student Data Privacy Agreement (FERPA / SDPC NDPA-Aligned Template v2.0 — Pending Attorney Review) · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
  });
  console.log('Generated PDF:', outPdf, fs.statSync(outPdf).size, 'bytes');
} finally {
  await browser.close();
  server.close();
}
