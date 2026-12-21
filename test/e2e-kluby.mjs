// Viac klubov v ukážke: registrácia, oddelené dáta, prepínanie klubu. node test/e2e-kluby.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const url = new URL('../docs/ukazka.html', import.meta.url).href;
await p.goto(url);
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
console.log('úvod:', await p.$eval('.clubname', (e) => e.innerText));
await p.click('#chg'); await w();
console.log('výber klubu:', await p.$$eval('[data-slug]', (x) => x.map((e) => e.innerText).join(', ')));
await p.click('#reg'); await w();
await p.type('[name=name]', 'AK Slávia Test'); await p.type('[name=iban]', 'SK31 1200 0000 1987 4263 7541');
await p.type('[name=code]', '555555'); await p.type('[name=code2]', '555555');
await p.screenshot({ path: '/tmp/shots/k1.png' });
await p.click('#rf .primary'); await w(800);
console.log('po registrácii:', await p.$eval('h1', (e) => e.innerText), '|', await p.$eval('.brand b', (e) => e.innerText));
await p.type('#newg [name=name]', 'Juniori'); await p.type('#newg [name=monthly_fee]', '25'); await p.type('#newg [name=annual_fee]', '250'); await p.type('#newg [name=code]', '121212');
await p.click('#newg .primary'); await w(600);
const tab = async (t) => { for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === t) { await l.click(); await w(); return; } };
await tab('Skupiny');
console.log('skupiny nového klubu:', await p.$$eval('[data-group]', (x) => x.map((e) => e.innerText).join(', ')).catch(() => '?'), '|', await p.$eval('.ghead', (e) => e.innerText.replace(/\n/g, ' ')));
await tab('Atléti');
console.log('atléti nového klubu:', await p.$$eval('.list .name', (x) => x.length));
await tab('Prehľad');
console.log('prehľad:', (await p.$eval('.kpis', (e) => e.innerText)).replace(/\n/g, ' '));
await tab('Nastavenia'); await p.click('a[href="#/ucet"]'); await w();
console.log('odkaz:', await p.$eval('#clink', (e) => e.value.replace(/^.*\?/, '?')));
await p.click('#out'); await w();
console.log('po odhlásení klub:', await p.$eval('.clubname', (e) => e.innerText), '| skupiny:', await p.$$eval('.pick-group button', (x) => x.map((e) => e.innerText.split('\n')[0]).join(', ')));
// tréner nového klubu
await p.click('[data-i="0"]'); await w(); await p.type('#code', '121212'); await p.click('#cf .primary'); await w();
console.log('tréner Juniori:', await p.$eval('.ghead', (e) => e.innerText.replace(/\n/g, ' ')));
await p.click('#out'); await w();
// späť na AC Stavbár
await p.click('#chg'); await w();
for (const x of await p.$$('[data-slug]')) if ((await x.evaluate((e) => e.innerText)).includes('Stavbár')) { await x.click(); await w(); break; }
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
console.log('AC skupiny:', (await p.$$eval('[data-group]', (x) => x.map((e) => e.innerText))).length, '| hlavička:', await p.$eval('.brand b', (e) => e.innerText));
await p.click('#out'); await w();
// odkaz ?klub=
await p.goto(url + '?klub=ak-slavia-test'); await w();
console.log('odkaz otvorí:', await p.$eval('.clubname', (e) => e.innerText));
console.log('CHYBY', errs); await b.close();
