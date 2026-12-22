// Preteky: tréner aj správca zakladá pretek, pridať sa dajú iba atléti v rozsahu ročníkov. node test/e2e-preteky.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 400) => new Promise((r) => setTimeout(r, t));
const tab = async (name) => { for (const t of await p.$$('.atabs a')) if ((await t.evaluate((e) => e.innerText)) === name) { await t.click(); break; } await w(); };
const toast = () => p.$eval('.toast', (e) => e.innerText).catch(() => '-');
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
// trénerka Lucia (ročníky 2013–2014)
await p.click('[data-i="2"]'); await w(); await p.type('#code', '123456'); await p.click('#cf .primary'); await w(800);
console.log('záložky trénera:', await p.$$eval('.atabs a', (x) => x.map((e) => e.innerText).join(', ')));
await tab('Preteky');
console.log('zoznam:', (await p.$eval('main', (e) => e.innerText)).replace(/\n+/g, ' | ').slice(0, 200));
await p.click('.list a'); await w();
console.log('ponuka:', await p.$$eval('#addf li', (x) => x.map((e) => e.innerText.trim()).join(', ')));
console.log('upraviť (nezaložila)?', !!(await p.$('a[href*="pretek-edit"]')));
await p.click('#addf input[type=checkbox]'); await w(100);
console.log('tlačidlo:', await p.$eval('#addb', (e) => e.innerText));
await p.click('#addb'); await w(800);
console.log('po pridaní:', await toast(), '|', await p.$eval('h3', (e) => e.innerText));
await p.screenshot({ path: '/tmp/shots/pretek-trener.png', fullPage: true });
// ročník mimo rozsahu cez API (obídenie obrazovky)
await w(5300);
// nový pretek trénerky
await tab('Preteky'); await p.click('a[href="#/pretek-edit/new"]'); await w();
await p.type('[name=name]', 'Mini atletika'); await p.type('[name=year_from]', '2016'); await p.type('[name=year_to]', '2018');
await p.click('#rf .primary'); await w(800);
console.log('nový pretek:', await toast(), '|', (await p.$eval('main', (e) => e.innerText)).replace(/\n+/g, ' | ').slice(0, 260));
console.log('upraviť vlastný?', !!(await p.$('a[href*="pretek-edit"]')));
await w(5300); await p.click('#out'); await w();
// správca
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w(800);
await tab('Preteky');
console.log('správca zoznam:', (await p.$$eval('.list .name', (x) => x.map((e) => e.innerText).join(', '))));
await p.click('.list a'); await w();
console.log('správca prihlásení:', await p.$$eval('.picks li b', (x) => x.map((e) => e.innerText).join(', ')));
console.log('správca ponuka:', await p.$$eval('#addf li', (x) => x.map((e) => e.innerText.trim()).join(', ')));
console.log('disciplíny Jakub:', await p.$$eval('[data-disc]', (x) => x.map((e) => e.value).join(' / ')));
const inp = await p.$('[data-disc]'); await inp.click({ clickCount: 3 }); await inp.type('100 m, guľa'); await p.keyboard.press('Enter'); await w(600);
console.log('uložené:', await toast());
await w(5300); await tab('Preteky'); await p.click('.list a'); await w();
console.log('po návrate:', await p.$$eval('[data-disc]', (x) => x.map((e) => e.value).join(' / ')));
const cdp = await p.createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/dl' });
await p.click('#rexp'); await w(1500);
console.log('export:', await toast());
await p.screenshot({ path: '/tmp/shots/pretek-spravca.png', fullPage: true });
console.log('CHYBY', errs); await b.close();
