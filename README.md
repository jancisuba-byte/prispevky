# Členské príspevky – AC Stavbár Nitra

Mobilná webová aplikácia (PWA) na evidenciu členských príspevkov. Dá sa „nainštalovať“ na plochu telefónu cez prehliadač (Pridať na plochu).

## Čo vie (1. verzia)
- 9 skupín. Gabika, Sofia, Lucia, Maroš: 40 €/mesiac alebo 400 €/rok. Silvia, Zuzana, Janko T., Atléti, Vedenie/tréneri: iba ročne 300 €.
- **Skupina ako tabuľka**: deti pod sebou, mesiace vedľa seba (na mobile 4 mesiace naraz, posúva sa do strán, na počítači celý rok). Tréner pri každom mesiaci zaškrtne **40 €** (chodil normálne) alebo **30 €** (chýbal aspoň 3/4 mesiaca). Pod tým vidí, či je mesiac zaplatený.
- **Prihlásenie**: na úvodnej obrazovke sa vyberie skupina a zadá jej vlastný kód (aspoň 6 číslic). Tréner tak vidí iba svoju skupinu. Tlačidlo Odhlásiť vráti výber skupín. Tréner môže pridať nové dieťa do svojej skupiny (upraviť a ukončiť ho môže iba správca). Pri mene je štvorček „celý rok“: tréner ním označí, že dieťa má zaplatené na celý kalendárny rok (ročná suma skupiny). Ostatné úhrady zapisuje správca.
- Správca sa prihlási vlastným kódom a vidí celý klub (záložky Skupiny, Prehľad, Deti, Nastavenia). Kódy skupín mení v Nastaveniach. Pri dieťati označí zaplatené mesiace (na účet alebo hotovosť), maže chybné zápisy, pridáva deti, mení sumy a prideľuje trénerom skupiny.
- Prehľad klubu: dlhy podľa skupín, zoznam dlžníkov, export úhrad do CSV pre hospodárku.
- História zmien (kto a kedy zaškrtol mesiac, zapísal úhradu, zmenil dieťa).

Pravidlá: kalendárny rok, mesačne sa platí aj júl a august, 30 € iba pri mesačnej platbe, nové dieťa počas roka platí mesačne od mesiaca vstupu, bez súrodeneckej zľavy. Nezaškrtnutý mesiac sa počíta ako 40 €. Dieťa, ktoré odíde, dostane dátum „Ukončil členstvo“ a ďalšie mesiace sa mu neúčtujú.

## Ukážka bez databázy
`docs/ukazka.html` sa dá otvoriť priamo v prehliadači. Dáta sú vymyslené a ukladajú sa iba v tom prehliadači.

## Nasadenie (zadarmo)
Potrebné sú dva bezplatné účty: **Supabase** (databáza a prihlasovanie, región EÚ – Frankfurt) a hosting statických stránok (napr. **GitHub Pages**, Cloudflare Pages alebo Netlify).

1. **Supabase**: na supabase.com založte projekt, región *Central EU (Frankfurt)*. Free plán stačí (500 MB). Pozor: projekt bez aktivity 7 dní sa uspí, dá sa jedným klikom zobudiť; pri bežnom používaní trénermi sa to nestane.
2. V Supabase: **SQL Editor → New query**, vložte celý súbor `supabase/schema.sql` a dajte **Run**. Vytvoria sa tabuľky, práva a 8 skupín.
3. **Authentication → Sign In / Providers**: vypnite „Allow new users to sign up“ (účty zakladá iba správca).
4. **Authentication → Users → Add user → Create new user** (zaškrtnúť *Auto Confirm User*) vytvorte 10 účtov. Heslo = počiatočný kód, aspoň 6 číslic:
   - `spravca@prispevky.acstavbar.sk` (správca klubu)
   - `gabika@`, `sofia@`, `lucia@`, `maros@`, `silvia@`, `zuzana@`, `janko@`, `atleti@`, `vedenie@prispevky.acstavbar.sk` (skupiny)
   Účty sa samy prepoja so skupinami. Ďalšie zmeny kódov robí správca v aplikácii. (E-mailové adresy nemusia existovať, slúžia len ako meno účtu.)
5. V **Project Settings → API** skopírujte *Project URL* a *anon public key* do `src/config.js` (SUPABASE_URL, SUPABASE_ANON_KEY). Anon kľúč je verejný, dáta chránia práva v databáze.
6. Zostavenie: `npm install` a `npm run build` vytvorí priečinok `docs/`. Po nahraní na GitHub ho zverejní GitHub Pages (Settings → Pages → Deploy from a branch → main, /docs).
7. Správca sa prihlási a v záložke **Deti** zadá deti (alebo hromadný import cez Supabase Table Editor → Import CSV do tabuľky `members`).

## Údržba
- Sumy príspevkov: v aplikácii **Nastavenia → Skupiny a výška príspevkov**. Kódy: **Nastavenia → Kódy skupín**. Suma pri chorobe a IBAN: `src/config.js`, potom `npm run build`.
- Testy výpočtov: `npm test`. Test ukážky v prehliadači: `node test/e2e-login.mjs`.
- Záloha: Supabase → Database → Backups, alebo CSV export tabuliek.

## Súbory
- `src/fees.js` – výpočet príspevkov (pravidlá klubu)
- `src/app.js` – obrazovky
- `src/data-supabase.js`, `src/data-demo.js` – databáza / ukážka
- `supabase/schema.sql` – databáza a práva
