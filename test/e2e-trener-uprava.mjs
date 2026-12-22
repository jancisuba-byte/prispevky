// Tréner upraví a doplní údaje atléta svojej skupiny. node test/e2e-trener-uprava.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 400) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
await p.click('[data-i="0"]'); await w(); await p.type('#code', '123456'); await p.click('#cf .primary'); await w(800);
console.log('rok pri mene:', await p.$eval('.grid tbody th.nm', (e) => e.innerText.replace(/\n/g, ' | ')));
await p.click('.grid tbody th.nm a'); await w();
console.log('tlačidlo:', await p.$eval('a.btn[href*="clen-edit"]', (e) => e.innerText).catch(() => 'CHÝBA'));
await p.click('a.btn[href*="clen-edit"]'); await w();
console.log('pole ukončenie pre trénera:', !!(await p.$('[name=left_on]')), '| RČ prázdne:', await p.$eval('[name=birth_number]', (e) => e.value === ''));
await p.$eval('[name=phone]', (e) => (e.value = '')); await p.type('[name=phone]', '0905 111 222');
await p.type('[name=address_city]', 'Nitra');
await p.type('[name=birth_number]', '200603/1005');
await p.click('#f .primary'); await w(1200); console.log('toast:', await p.$eval('.toast', (e) => e.innerText).catch(() => '-'), '| h:', await p.$eval('#app', (e) => e.innerText.slice(0, 120).replace(/\n+/g, ' / ')));
console.log('po uložení:', (await p.$eval('section.card', (e) => e.innerText)).replace(/\n+/g, ' | ').slice(0, 220));
console.log('RČ vidno trénerovi?', (await p.$eval('section.card', (e) => e.innerText)).includes('Rodné'));
await p.click('#out'); await w(); await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w(800);
for (const t of await p.$$('.atabs a')) if ((await t.evaluate((e) => e.innerText)) === 'Atléti') { await t.click(); break; }
await w(); await p.type('#q', 'Kráľ'); await w(); await p.click('.list a'); await w();
console.log('správca vidí:', (await p.$eval('section.card', (e) => e.innerText)).replace(/\n+/g, ' | ').slice(0, 160));
console.log('CHYBY', errs); await b.close();
