// Snímka úvodnej stránky: node test/e2e-uvod.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href);
await p.evaluate(() => localStorage.clear()); await p.reload(); await new Promise((r) => setTimeout(r, 500));
await p.screenshot({ path: '/tmp/shots/uvod.png', fullPage: true });
await p.setViewport({ width: 1280, height: 800 }); await new Promise((r) => setTimeout(r, 300));
await p.screenshot({ path: '/tmp/shots/uvod-pc.png' });
console.log('CHYBY', errs); await b.close();
