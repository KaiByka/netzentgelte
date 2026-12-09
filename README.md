# Netzentgelte-Rechner.de — § 14a EnWG Rechner (statisch, SSG)

Ultra-brzi statički web projekt za njemačko tržište: potrošački kalkulator i baza podataka za
usporedbu uštede na mrežarini (Netzentgelte) prema **§ 14a EnWG** — **Modul 1 vs. Modul 2 vs.
Modul 1+3** — po njemačkom poštanskom broju (PLZ). Sav sadržaj na njemačkom (Sie-form).

**Stack:** Astro (SSG) + TypeScript + Tailwind CSS v4 · bez teških UI biblioteka · font
`Plus Jakarta Sans` · spreman za besplatni hosting na **Cloudflare Pages**.

## 1. Podatkovni pipeline (Python)

```bash
pip3 install -r scripts/requirements.txt

# Brzi testni prolaz (prvih 50 PLZ):
python3 scripts/build-vnb-data.py --sample

# Puni izvoz (svih ~8.200 PLZ, ~750 VNB; keširano u scripts/.cache/,
# ponovni pokret ne dira API-je ponovno):
python3 scripts/build-vnb-data.py
```

Skripta povlači:
- **OpenPLZ API** — sve PLZ + gradovi za 16 saveznih pokrajina (paginacija `page`/`pageSize=50`),
- **Par14a-Database** (`github.com/the78mole/Par14a-Database`) — `vnb.csv`, `preisblatt.csv`,
  `m3_zeitfenster.csv` (netto → brutto ×1,19),
- opcionalno **vnbdigital-API** za PLZ→VNB mapping (paket `vnbdigital-client`, API key u
  `VNBDIGITAL_API_KEY`); bez keya: kurirana mapa gradova + ort-match + Bundesland-fallback.

Izlaz (u `src/data/` i preslikano u `public/data/` za runtime fetch):
`plz-map.json`, `vnb-tariffs.json`, `top-plz-slugs.json`, `stats.json`.
VNB bez aktualnog Preisblatta dobiva Richtwert (Modul 1: 145,00 €/Jahr, Arbeitspreis: 8,50 ct/kWh,
`is_estimated: true`, u UI: „Richtwert (Bundesdurchschnitt)“). Svaki zapis nosi
`"data_stand": "2026/2027"`.

## 2. Lokalni razvoj i produkcijski build

```bash
npm install
npm run dev        # lokalni dev server (http://localhost:4321)
npm run build      # statički build u dist/
npm run preview    # lokalni pregled builda
```

Broj generiranih PLZ stranica: env varijabla **`MAX_PLZ_PAGES`** (zadano `500`).
Za svih ~8.200 PLZ: `MAX_PLZ_PAGES=10000 npm run build`.

## 3. Deploy na Cloudflare Pages

1. U Cloudflare Dashboardu: **Pages → Create a project → Connect to Git** i pushaj ovaj repo.
2. Build settings:
   - Framework preset: **Astro**
   - Build command: `npm run build` (po želji s `MAX_PLZ_PAGES=10000` kao env varijabla)
   - Build output directory: `dist`
3. Prije prvog builda na Pagesu pokreni podatkovni pipeline lokalno i **commitaj `src/data/*.json`**
   (ili dodaj korak `pip install -r scripts/requirements.txt && python3 scripts/build-vnb-data.py`
   u build command — keširano, drugi buildovi ne udaraju ponovno na API-je).
4. Custom domain: `netzentgelte-rechner.de` (DNS → Cloudflare). HTTPS je automatski.
5. Nakon puštanja u produkciju: u `src/layouts/BaseLayout.astro` (Consent Mode v2) i
   `src/components/AdSlot.astro` (`data-slot`) umetni Google AdSense kod.

## Struktura

```
├── scripts/build-vnb-data.py     # podatkovni pipeline (OpenPLZ + Par14a + vnbdigital)
├── src/data/*.json               # generirani podaci (build-time) + public/data/ (runtime)
├── src/lib/calculator.ts         # točna §14a matematika (Modul 1/2/1+3, 1/5/10 godina)
├── src/lib/calc-client.ts        # interaktivni kalkulator (vanilla TS island, bez reloada)
├── src/components/Calculator.astro
├── src/pages/index.astro         # početna stranica + kalkulator above the fold
├── src/pages/plz/[slug].astro    # top 500 PLZ stranica (MAX_PLZ_PAGES)
├── src/pages/netzbetreiber/[slug].astro
├── src/pages/impressum.astro     # § 5 DDG (placeholderi)
├── src/pages/datenschutz.astro   # DSGVO + AdSense Consent Mode v2 + cookie banner
├── src/pages/methodik.astro      # formule + izvori (BNetzA, vnbdigital, OpenPLZ)
└── public/robots.txt             # sitemap je automatski (@astrojs/sitemap)
```

Osobni podaci u Impressumu definirani su centralno u `IMPRESSUM_DATA` na vrhu
`src/pages/impressum.astro` (već popunjeno stvarnim podacima) i u HTML izlaze samo
Base64-kodirani (zaštita od scrapera); dekodiranje se događa klijentseitig putem `textContent`.
