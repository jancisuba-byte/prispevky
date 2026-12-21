// Zostavenie: npm run build -> priečinok docs/ (GitHub Pages ho zverejní)
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
rmSync('docs', { recursive: true, force: true });
mkdirSync('docs');
cpSync('public', 'docs', { recursive: true });
// názvy súborov s hashom: po každej zmene má prehliadač nový súbor a nepoužije starý z cache
const res = await build({ entryPoints: ['src/main.js'], bundle: true, splitting: true, format: 'esm', outdir: 'docs', entryNames: '[name]-[hash]', minify: true, target: 'es2020', legalComments: 'none', metafile: true, loader: { '.svg': 'base64' } });
const mainFile = Object.keys(res.metafile.outputs).find((f) => /docs\/main-[^/]+\.js$/.test(f)).split('/').pop();
const version = mainFile.replace(/^main-|\.js$/g, '');
writeFileSync('docs/index.html', readFileSync('docs/index.html', 'utf8').replace('src="main.js"', `src="${mainFile}"`).replace('href="style.css"', `href="style.css?v=${version}"`));
writeFileSync('docs/sw.js', readFileSync('docs/sw.js', 'utf8').replace("prispevky-v2", `prispevky-${version}`));
// Ukážka v jednom súbore (bez databázy)
const r = await build({ entryPoints: ['src/main-demo.js'], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020', legalComments: 'none', loader: { '.svg': 'base64' } });
const css = readFileSync('public/style.css', 'utf8');
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
writeFileSync('docs/ukazka.html', `<!DOCTYPE html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Členské príspevky – ukážka</title><meta name="claude:search" content="Ukážka mobilnej aplikácie na členské príspevky atletického klubu. Tréner v tabuľke detí a mesiacov zaškrtáva pri deťoch 40 € alebo 30 € za mesiac. Dáta sú vymyslené."><style>${css}</style></head><body><div id="app"></div><script>${js}</script></body></html>`);
console.log('docs/ hotové');
