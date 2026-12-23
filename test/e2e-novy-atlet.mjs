// Pridanie nového atléta správcom aj trénerom (iba s menom). node test/e2e-novy-atlet.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const w = (t = 400) => new Promise((r) => setTimeout(r, t));
let zle = 0;
for (const [kto, vyber, kod, cesta] of [['správca', '.adm', '000000', 'new'], ['správca – vedenie', '.adm', '000000', 'new-staff'], ['tréner', '[data-i="0"]', '123456', 'new']]) {
  await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
  await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
  await p.click(vyber); await w(); await p.type('#code', kod); await p.click('#cf .primary'); await w(800);
  await p.evaluate((c) => { const a = document.createElement('a'); a.href = `#/clen-edit/${c}`; document.querySelector('#app').append(a); a.click(); }, cesta); await w();
  await p.type('[name=first_name]', 'Skúška'); await p.type('[name=last_name]', 'Nováčik');
  await p.click('#f .primary'); await w(1000);
  const toast = await p.$eval('.toast', (e) => e.innerText).catch(() => '-');
  const ulozene = !(await p.$('#f')) && (await p.$eval('#app', (e) => e.innerText)).includes('Nováčik');
  if (!ulozene) zle++;
  console.log(`${ulozene ? 'OK ' : 'ZLE'} ${kto}: ${toast}`);
}
console.log('CHYBY', errs); await b.close();
process.exit(zle || errs.length ? 1 : 0);
