// Poradie skupín šípkami v Nastaveniach. node test/e2e-poradie.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 400) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w(800);
await p.evaluate(() => { document.querySelector('a[href="#/skupiny-nastavenie"]') || document.body.insertAdjacentHTML('beforeend', '<a id="go" href="#/skupiny-nastavenie">x</a>'); (document.querySelector('a[href="#/skupiny-nastavenie"]')).click(); }); await w();
await p.type('#newg [name=name]', 'Jozef'); await p.type('#newg [name=annual_fee]', '300'); await p.type('#newg [name=code]', '555555'); await p.click('#newg .primary'); await w(800);
const order = () => p.$$eval('.gord b', (x) => x.map((e) => e.innerText.replace(/^\d+\. /, '')).join(', '));
console.log('pred:', await order());
for (let k = 0; k < 2; k++) { const id = await p.$$eval('.gord b', (x) => x.findIndex((e) => e.innerText.includes('Jozef'))); const btns = await p.$$('.mv[data-d="-1"]'); await btns[id].click(); await w(700); }
console.log('po:', await order());
await p.click('#out'); await w();
console.log('prihlásenie:', await p.$$eval('[data-i]', (x) => x.map((e) => e.innerText.split('\n')[0]).join(', ')));
console.log('CHYBY', errs); await b.close();
