#!/usr/bin/env node
/**
 * audit-check.mjs — strogi tehnički/podatkovni/SEO/pravni audit projekta.
 * Pokretanje: node --experimental-strip-types scripts/audit-check.mjs
 * (nakon `npm run build`)
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const SITE = 'https://netzentgelte-rechner.de';

const report = [];
const log = (status, area, msg) => {
  report.push({ status, area, msg });
  console.log(`[${status}] ${area}: ${msg}`);
};

// ---------- pomoćne ----------
function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const htmlFiles = walk(DIST).filter((f) => f.endsWith('.html'));
const read = (p) => readFileSync(p, 'utf8');
const deepNumbers = function* (v) {
  if (typeof v === 'number') yield v;
  else if (Array.isArray(v)) for (const x of v) yield* deepNumbers(x);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) yield* deepNumbers(x);
};

// =====================================================================
// 1. INTEGRITET PODATAKA
// =====================================================================
console.log('\n=== 1. Integritet podataka ===');
{
  const rawPlz = read(join(ROOT, 'src/data/plz-map.json'));
  const rawTar = read(join(ROOT, 'src/data/vnb-tariffs.json'));
  let ok = true;
  for (const [name, raw] of [['plz-map', rawPlz], ['vnb-tariffs', rawTar]]) {
    if (/NaN|Infinity/.test(raw)) { ok = false; log('FAIL', 'data', `${name}: sadrži NaN/Infinity`); }
    if (raw.includes('�')) { ok = false; log('FAIL', 'data', `${name}: pokvaren UTF-8 (U+FFFD)`); }
    if (!/[äöüÄÖÜß]/.test(raw)) { ok = false; log('FAIL', 'data', `${name}: nema umlauta — sumnjivo`); }
  }
  const plz = JSON.parse(rawPlz);
  const tar = JSON.parse(rawTar);
  let bad = 0;
  for (const t of tar) {
    for (const n of deepNumbers({ m1: t.modul1_eur_brutto, ap: t.arbeitspreis_ct_brutto, gp: t.grundpreis_eur_brutto, m3: t.m3 })) {
      if (n == null || Number.isNaN(n) || !Number.isFinite(n) || n < 0) bad++;
    }
  }
  if (bad) { ok = false; log('FAIL', 'data', `vnb-tariffs: ${bad} nevaljanih/negativnih cijena`); }
  if (plz.some((e) => !e.plz || !e.city || !e.slug)) { ok = false; log('FAIL', 'data', 'plz-map: nedostaju polja'); }
  if (ok) log('PASS', 'data', `JSON parsiran; bez NaN/Infinity/negativa/pokvarenog UTF-8 (${plz.length} PLZ, ${tar.length} VNB)`);

  // 10 najvećih gradova
  const byKey = new Map(tar.map((t) => [t.bdew_code ?? `vnbdigital:${t.vnb_id}`, t]));
  const expected = {
    '10115': /stromnetz berlin/i, '80331': /swm infrastruktur/i, '20095': /hamburger energienetze/i,
    '50667': /rheinnetz|rheinische netz/i, '60311': /nrm netzdienste/i, '70173': /netze bw/i,
    '40213': /netzgesellschaft düsseldorf/i, '04109': /netz leipzig/i, '44135': /dortmunder netz/i,
    '45127': /westnetz/i,
  };
  let cityFail = 0;
  for (const [code, re] of Object.entries(expected)) {
    const e = plz.find((p) => p.plz === code);
    const t = e && byKey.get(e.primary_vnb_bdew);
    if (!t || !re.test(t.name) || t.is_estimated) {
      cityFail++;
      log('FAIL', 'data', `PLZ ${code} (${e?.city}): VNB=${t?.name} est=${t?.is_estimated}`);
    }
  }
  if (!cityFail) log('PASS', 'data', '10 najvećih gradova: točan VNB, is_estimated=false (Köln=RheinNetz GmbH/RNG)');

  const est = tar.filter((t) => t.is_estimated).length;
  log('INFO', 'data', `Omjer stvarnih tarifa: ${tar.length - est}/${tar.length} (${((100 * (tar.length - est)) / tar.length).toFixed(1)}%), estimated: ${est}`);
}

// =====================================================================
// 2. RUBNI SLUČAJEVI MATEMATIKE
// =====================================================================
console.log('\n=== 2. Matematika kalkulatora (rubni slučajevi) ===');
{
  const calc = await import(join(ROOT, 'src/lib/calculator.ts'));
  const tar = JSON.parse(read(join(ROOT, 'src/data/vnb-tariffs.json')));
  const swm = tar.find((t) => t.vnb_id === '7248');
  const noM3 = tar.find((t) => !t.m3 && !t.is_estimated);
  const base = {
    plz: '80331', vnbKey: 'x',
    devices: { wallbox: false, wallbox_km: 12000, waermepumpe: false, waermepumpe_kwh: 4500, speicher: false },
    strompreis_ct: 32, separaterZaehler: false,
    einbaukosten_z2: 250, msb_z2: 50, grundpreis_z2: 110, msb_steuerbox: 50, nt_anteil_prozent: null,
  };
  const allFinite = (r) => [r.modul1, r.modul2, r.modul13].every((m) => [m.y1, m.y5, m.y10].every((v) => Number.isFinite(v)));

  // a) 0 kWh
  const r0 = calc.computeSavings(base, swm);
  const m1exp = swm.modul1_eur_brutto - 50;
  const aOk = allFinite(r0) && Math.abs(r0.modul1.y1 - m1exp) < 1e-9 && r0.modul2.y1 < 0;
  log(aOk ? 'PASS' : 'FAIL', 'calc', `a) 0 kWh: Modul1 y1=${r0.modul1.y1.toFixed(2)} (očekivano ${m1exp.toFixed(2)}), Modul2 y1=${r0.modul2.y1.toFixed(2)} <0, finite=${allFinite(r0)}`);

  // b) 15.000 kWh, separater Zähler
  const hi = { ...base, separaterZaehler: true, devices: { ...base.devices, wallbox: true, wallbox_km: 40000, waermepumpe: true, waermepumpe_kwh: 8000, speicher: true } };
  const rHi = calc.computeSavings(hi, swm);
  const bOk = allFinite(rHi) && rHi.kWhGesamt >= 15000 && rHi.modul2.y10 > rHi.modul1.y10 && rHi.winner === 'modul2';
  log(bOk ? 'PASS' : 'FAIL', 'calc', `b) visoka potrošnja: kWh=${rHi.kWhGesamt}, Modul2 y10=${rHi.modul2.y10.toFixed(0)} > Modul1 y10=${rHi.modul1.y10.toFixed(0)}, winner=${rHi.winner}`);

  // c) VNB bez m3 -> fallback faktori
  const rF = calc.computeSavings(base, noM3);
  const ap = noM3.arbeitspreis_ct_brutto;
  const expectM3 = (base.devices.wallbox ? 2160 : 0) * (0.7 * (ap - 0.4 * ap) - 0.3 * (1.6 * ap - ap)) / 100;
  const cOk = rF.m3Fallback && allFinite(rF) && noM3.m3 === null;
  log(cOk ? 'PASS' : 'FAIL', 'calc', `c) bez m3 kod ${noM3.name}: m3Fallback=${rF.m3Fallback} (UI upozorenje u calc-client), Modul1+3 y1=${rF.modul13.y1.toFixed(2)} (fallback 0.40/1.00/1.60)`);

  // d) sekundarni VNB — PLZ s 2 operatera
  const dual = plzDual(JSON.parse(read(join(ROOT, 'src/data/plz-map.json'))));
  function plzDual(plz) { return plz.find((e) => e.secondary_vnb_bdew); }
  if (dual) {
    const t1 = tar.find((t) => (t.bdew_code ?? `vnbdigital:${t.vnb_id}`) === dual.primary_vnb_bdew);
    const t2 = tar.find((t) => (t.bdew_code ?? `vnbdigital:${t.vnb_id}`) === dual.secondary_vnb_bdew);
    const r1 = calc.computeSavings(base, t1);
    const r2 = calc.computeSavings(base, t2);
    const dOk = t1 && t2 && r1.modul1.y1 !== r2.modul1.y1 && t1.preisblatt_url !== t2.preisblatt_url;
    log(dOk ? 'PASS' : 'FAIL', 'calc', `d) PLZ ${dual.plz} ima 2 VNB (${t1?.name} / ${t2?.name}); iznosi se razlikuju (${r1.modul1.y1.toFixed(2)} vs ${r2.modul1.y1.toFixed(2)}), PDF linkovi različiti; UI switch u calc-client (vnb-select)`);
  } else {
    log('INFO', 'calc', 'd) nijedan PLZ nema sekundarnog VNB u trenutnim podacima (polje postoji, UI switch spreman)');
  }
}

// =====================================================================
// 3. SEO / CANONICAL / JSON-LD / LINKOVI / ROBOTS
// =====================================================================
console.log('\n=== 3. SEO, canonical, JSON-LD, linkovi, robots ===');
{
  const titles = new Set();
  let titleDup = 0, metaMiss = 0, canonBad = 0, ldBad = 0, ldCount = 0;
  const sitemapLocs = new Set();
  for (const sf of walk(DIST).filter((f) => f.endsWith('.xml') && f.includes('sitemap'))) {
    for (const m of read(sf).matchAll(/<loc>([^<]+)<\/loc>/g)) sitemapLocs.add(m[1]);
  }
  for (const f of htmlFiles) {
    const html = read(f);
    const rel = relative(DIST, f).replace(/\\/g, '/');
    const urlPath = '/' + (rel.endsWith('index.html') ? rel.slice(0, -'index.html'.length) : rel.replace(/\.html$/, ''));
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
    if (!title) metaMiss++;
    if (titles.has(title)) titleDup++;
    titles.add(title);
    if (!html.match(/<meta name="description" content="[^"]+"/)) metaMiss++;
    const canon = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    const expectedCanon = SITE + urlPath;
    if (rel !== '404.html' && canon !== expectedCanon) { canonBad++; if (canonBad <= 3) log('FAIL', 'seo', `${urlPath}: canonical=${canon} expected=${expectedCanon}`); }
    // trailing slash konzistentnost sitemap vs canonical
    if (rel !== '404.html' && !sitemapLocs.has(expectedCanon)) { /* sitemap smije manjkati samo kod noindex */ }
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      ldCount++;
      try { JSON.parse(m[1]); } catch { ldBad++; if (ldBad <= 3) log('FAIL', 'seo', `${urlPath}: nevaljan JSON-LD: ${m[1].slice(0, 80)}`); }
    }
  }
  log(titleDup ? 'FAIL' : 'PASS', 'seo', `title jedinstveni: ${titles.size} stranica, duplikata=${titleDup}, bez title/description=${metaMiss}`);
  log(canonBad ? 'FAIL' : 'PASS', 'seo', `canonical točan (SITE + path, trailing slash) na ${htmlFiles.length} stranica, grešaka=${canonBad}`);
  log(ldBad ? 'FAIL' : 'PASS', 'seo', `JSON-LD: ${ldCount} blokova, JSON.parse grešaka=${ldBad}`);

  // Meta description: na svim stranicama ≤ 160 znakova (dekodrano, GSC truncation)
  const decodeEnt = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  let descOver = 0;
  const descOverList = [];
  let maxDesc = 0, sumDesc = 0;
  for (const f of htmlFiles) {
    const m = read(f).match(/<meta name="description" content="([^"]*)"/);
    const len = decodeEnt(m?.[1] ?? '').length;
    sumDesc += len;
    maxDesc = Math.max(maxDesc, len);
    if (len > 160) { descOver++; if (descOverList.length < 5) descOverList.push(`${len} @ ${relative(DIST, f)}`); }
  }
  log(descOver ? 'FAIL' : 'PASS', 'seo', `meta description ≤160 znakova na svim stranicama: prekoračilo=${descOver}/${htmlFiles.length} (max=${maxDesc}, prosjek=${(sumDesc / htmlFiles.length).toFixed(1)}) ${descOverList.join(', ')}`);

  // GTM-Init: gtm.start-Event vorhanden, NACH Consent-Mode-Defaults; noscript-iframe prisutan
  {
    const idx = read(join(DIST, 'index.html'));
    const hasStart = idx.includes("event: 'gtm.js'");
    const hasLoad = idx.includes('gtm.js?id=GTM-WFW7B2LN');
    const hasNoscript = idx.includes('googletagmanager.com/ns.html?id=GTM-WFW7B2LN');
    const consentIdx = idx.indexOf("gtag('consent', 'default'");
    const gtmIdx = idx.indexOf("event: 'gtm.js'");
    const orderOk = consentIdx !== -1 && gtmIdx !== -1 && consentIdx < gtmIdx;
    log(hasStart && hasLoad && hasNoscript && orderOk ? 'PASS' : 'FAIL', 'seo',
      `GTM init ispravan: gtm.start event=${hasStart}, async gtm.js=${hasLoad}, noscript iframe=${hasNoscript}, consent-default prije GTM=${orderOk}`);
    const mobileNavOk = idx.includes('id="mobile-nav"') && idx.includes('aria-expanded');
    log(mobileNavOk ? 'PASS' : 'FAIL', 'mobile', `mobilna navigacija (id="mobile-nav" + aria-expanded) prisutna u dist/index.html: ${mobileNavOk}`);
  }

  // GEO: BreadcrumbList na PLZ i VNB stranicama + hub/guide stranicama.
  // Očekivani broj se dinamički računa iz buildanih stranica (MAX_PLZ_PAGES!), ne hardkodirano.
  let bc = 0;
  const bcPages = new Set();
  for (const f of htmlFiles) {
    let hasBc = false;
    for (const m of read(f).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      try {
        const j = JSON.parse(m[1]);
        const arr = Array.isArray(j) ? j : [j];
        if (arr.some((x) => x['@type'] === 'BreadcrumbList')) { bc++; hasBc = true; }
      } catch {}
    }
    if (hasBc) bcPages.add(f);
  }
  {
    // očekivane stranice s BreadcrumbList: sve PLZ slug stranice + sve VNB slug stranice
    // + top-level stranice (hub/guide/methodik) koje nisu noindex
    const expected = new Set();
    for (const top of ['plz', 'netzbetreiber']) {
      const dir = join(DIST, top);
      if (existsSync(dir)) {
        for (const d of readdirSync(dir, { withFileTypes: true })) {
          if (d.isDirectory() && existsSync(join(dir, d.name, 'index.html'))) expected.add(join(dir, d.name, 'index.html'));
        }
        const hub = join(dir, 'index.html');
        if (existsSync(hub) && !read(hub).includes('noindex')) expected.add(hub);
      }
    }
    for (const d of readdirSync(DIST, { withFileTypes: true })) {
      if (!d.isDirectory() || ['_astro', 'data', 'plz', 'netzbetreiber'].includes(d.name)) continue;
      const idx = join(DIST, d.name, 'index.html');
      if (existsSync(idx) && !read(idx).includes('noindex')) expected.add(idx);
    }
    const missingBc = [...expected].filter((p) => !bcPages.has(p));
    log(missingBc.length === 0 && bc >= expected.size ? 'PASS' : 'FAIL', 'geo',
      `BreadcrumbList JSON-LD: ${bc} blokova na ${bcPages.size} stranica; dinamički očekivano ${expected.size} stranica (PLZ + VNB + hub/guide), bez BreadcrumbList: ${missingBc.length}${missingBc.length ? ' — ' + missingBc.slice(0, 3).map((p) => relative(DIST, p)).join(', ') : ''}`);
  }

  // GEO: llms.txt + AI-botovi u robots.txt + činjenični sažetak na PLZ stranici
  const llms = existsSync(join(DIST, 'llms.txt')) ? read(join(DIST, 'llms.txt')) : '';
  const llmsOk = llms.includes('netzentgelte-rechner.de') && llms.includes('2026/2027') && llms.includes('/plz/{plz}-{stadt}/') && llms.includes('BNetzA') && llms.includes('OpenPLZ');
  log(llmsOk ? 'PASS' : 'FAIL', 'geo', `llms.txt prisutan s opisom, izvorima (BNetzA/vnbdigital/OpenPLZ, Stand 2026/2027) i URL strukturom: ${llmsOk}`);
  const robotsGeo = read(join(DIST, 'robots.txt'));
  const botsOk = ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot'].every((b) => robotsGeo.includes(b));
  log(botsOk ? 'PASS' : 'FAIL', 'geo', `robots.txt dopušta OAI-SearchBot, ChatGPT-User, PerplexityBot: ${botsOk}`);
  const samplePlz = read(join(DIST, 'plz/80331-muenchen/index.html'));
  const factOk = samplePlz.includes('Netzentgelt-Reduzierung') && samplePlz.includes('ct/kWh brutto') && samplePlz.includes('SWM Infrastruktur');
  log(factOk ? 'PASS' : 'FAIL', 'geo', `činjenični sažetak (VNB + Modul-1 € + Arbeitspreis ct/kWh) na PLZ stranicama: ${factOk}`);

  const robots = read(join(DIST, 'robots.txt'));
  const robotsOk = robots.includes('Sitemap: ' + SITE + '/sitemap-index.xml');
  log(robotsOk ? 'PASS' : 'FAIL', 'seo', `robots.txt sitemap URL točan: ${robotsOk}`);

  // interni linkovi -> 404 sken
  let broken = 0;
  const brokenList = [];
  for (const f of htmlFiles) {
    const html = read(f);
    for (const m of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      let href = m[1];
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      href = href.split('#')[0].split('?')[0];
      if (!href || href === '/') { if (!existsSync(join(DIST, 'index.html'))) { broken++; brokenList.push(href + ' @' + f); } continue; }
      const cands = [join(DIST, href), join(DIST, href, 'index.html'), join(DIST, href + '.html'), join(DIST, href.replace(/\/$/, '') + '/index.html')];
      if (!cands.some((c) => existsSync(c))) { broken++; if (brokenList.length < 5) brokenList.push(href + ' @' + relative(DIST, f)); }
    }
  }
  log(broken ? 'FAIL' : 'PASS', 'seo', `interni linkovi: ${broken} slomljenih (404) ${brokenList.length ? '— ' + brokenList.join(', ') : ''}`);

  // sitemap pokriva sve html stranice osim 404 i noindex stranica (npr. /impressum/, estimated VNB)
  const htmlUrls = new Set(
    htmlFiles
      .filter((f) => !f.endsWith('404.html') && !read(f).includes('noindex'))
      .map((f) => {
        const rel = relative(DIST, f).replace(/\\/g, '/');
        return SITE + '/' + (rel.endsWith('index.html') ? rel.slice(0, -'index.html'.length) : rel.replace(/\.html$/, ''));
      }),
  );
  const missingInSitemap = [...htmlUrls].filter((u) => !sitemapLocs.has(u));
  log(missingInSitemap.length ? 'FAIL' : 'PASS', 'seo', `sitemap pokriva ${htmlUrls.size - missingInSitemap.length}/${htmlUrls.size} stranica (noindex stranice izuzete, nedostaje: ${missingInSitemap.length})`);

  // Impressum: noindex + izvan sitemapa + bez sirovih osobnih podataka u HTML izvoru
  const impHtml = read(join(DIST, 'impressum/index.html'));
  const impNoindex = impHtml.includes('noindex, nofollow');
  const impNotInSitemap = !sitemapLocs.has(SITE + '/impressum/');
  const impNoRaw = !impHtml.includes('[VORNAME NACHNAME]') && !impHtml.includes('[KONTAKT_EMAIL]') && !impHtml.includes('[STRASSE HAUSNUMMER]');
  const impHasB64 = /id="impressum-contact"[^>]*data-name="[A-Za-z0-9+/=]+"/.test(impHtml);
  const impNoscript = impHtml.includes('Bitte aktivieren Sie JavaScript');
  const impOk = impNoindex && impNotInSitemap && impNoRaw && impHasB64 && impNoscript;
  log(impOk ? 'PASS' : 'FAIL', 'legal', `impressum: noindex,nofollow=${impNoindex}, izvan sitemapa=${impNotInSitemap}, bez sirovih placeholdera u HTML=${impNoRaw}, Base64 data-*=${impHasB64}, noscript=${impNoscript}`);
}

// =====================================================================
// 4. PRAVNI OKVIR / GDPR / AdSense
// =====================================================================
console.log('\n=== 4. Pravni okvir, Consent Mode v2, placeholderi ===');
{
  let footerMiss = 0;
  for (const f of htmlFiles) {
    const html = read(f);
    for (const p of ['/impressum/', '/datenschutz/', '/methodik/']) {
      if (!html.includes(`href="${p}"`)) { footerMiss++; break; }
    }
  }
  log(footerMiss ? 'FAIL' : 'PASS', 'legal', `footer linkovi /impressum/ + /datenschutz/ + /methodik/ (trailing slash) na svim ${htmlFiles.length} stranica (bez=${footerMiss})`);

  const index = read(join(DIST, 'index.html'));
  const consentOk = ["ad_storage: 'denied'", "ad_user_data: 'denied'", "ad_personalization: 'denied'", "analytics_storage: 'denied'", "wait_for_update"].every((s) => index.includes(s));
  log(consentOk ? 'PASS' : 'FAIL', 'gdpr', `Consent Mode v2 default denied (ad_storage/ad_user_data/ad_personalization/analytics_storage) prije klika: ${consentOk}`);
  const bannerOk = index.includes('cookie-banner') && index.includes("localStorage.getItem('nz-consent')");
  log(bannerOk ? 'PASS' : 'FAIL', 'gdpr', `cookie banner + localStorage consent spreman za AdSense: ${bannerOk}`);

  const imp = read(join(ROOT, 'src/pages/impressum.astro')) + read(join(ROOT, 'src/lib/legal-data.ts'));
  const placeholders = [...imp.matchAll(/\[[A-ZÄÖÜ_ ]+\]/g)].map((m) => m[0]);
  log('MANUAL TODO', 'legal', `placeholderi u legal-data.ts / impressum.astro za ručni unos: ${[...new Set(placeholders)].join(', ') || '(nema — popunjeno)'}`);
  const dsHtml = read(join(DIST, 'datenschutz/index.html'));
  const dsOk = !dsHtml.includes('[VORNAME NACHNAME]') && !dsHtml.includes('[KONTAKT_EMAIL]') && dsHtml.includes('data-legal-contact') && dsHtml.includes('noindex, nofollow');
  log(dsOk ? 'PASS' : 'FAIL', 'legal', `datenschutz: Art. 13 DSGVO Verantwortlicher prisutan (Base64, bez sirovog HTML-a), noindex: ${dsOk}`);
}

// =====================================================================
// 5. TRAILING SLASH, NOINDEX-U-SITEMAPU, ORPHAN STRANICE, TOP-PLZ, OG-IMAGE
// =====================================================================
console.log('\n=== 5. Trailing slash, sitemap-higijena, orphani, top-PLZ, OG ===');
{
  const pageUrlOf = (f) => {
    const rel = relative(DIST, f).replace(/\\/g, '/');
    return SITE + '/' + (rel.endsWith('index.html') ? rel.slice(0, -'index.html'.length) : rel.replace(/\.html$/, ''));
  };

  // 5a) 0 internih linkova bez trailing slasha (osim "/", "#...", statičkih asseta)
  let noSlash = 0;
  const noSlashList = [];
  for (const f of htmlFiles) {
    const html = read(f);
    for (const m of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      const href = m[1];
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      const path = href.split('#')[0].split('?')[0];
      if (!path || path === '/') continue;
      const lastSeg = path.split('/').pop();
      if (lastSeg.includes('.')) continue; // asset (.txt/.pdf/.png/.json/.xml...)
      if (!path.endsWith('/')) {
        noSlash++;
        if (noSlashList.length < 8) noSlashList.push(`${path} @ ${relative(DIST, f)}`);
      }
    }
  }
  log(noSlash ? 'FAIL' : 'PASS', 'seo', `interni <a href> bez trailingflasha: ${noSlash} ${noSlashList.length ? '— ' + noSlashList.join(', ') : ''}`);

  // 5b) 0 noindex stranica u sitemap-*.xml
  const sitemapLocs2 = new Set();
  for (const sf of walk(DIST).filter((f) => f.endsWith('.xml') && f.includes('sitemap'))) {
    for (const m of read(sf).matchAll(/<loc>([^<]+)<\/loc>/g)) sitemapLocs2.add(m[1]);
  }
  let noindexInSitemap = 0;
  for (const f of htmlFiles) {
    const html = read(f);
    if (!html.includes('noindex')) continue;
    const url = pageUrlOf(f);
    if (sitemapLocs2.has(url)) { noindexInSitemap++; log('FAIL', 'seo', `noindex stranica u sitemapu: ${url}`); }
  }
  log(noindexInSitemap ? 'FAIL' : 'PASS', 'seo', `noindex stranica u sitemapu: ${noindexInSitemap}`);

  // 5c) 0 orphan stranica: svaka indeksabilna stranica (osim / i 404) treba ≥1 dolazni interni link
  const inbound = new Map();
  for (const f of htmlFiles) {
    const html = read(f);
    for (const m of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      const href = m[1];
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      const path = href.split('#')[0].split('?')[0];
      if (!path) continue;
      const target = path === '/' ? SITE + '/' : SITE + (path.endsWith('/') ? path : path + '/');
      inbound.set(target, (inbound.get(target) ?? 0) + 1);
    }
  }
  let orphans = 0;
  const orphanList = [];
  for (const f of htmlFiles) {
    const rel = relative(DIST, f).replace(/\\/g, '/');
    if (rel === '404.html') continue;
    const html = read(f);
    if (html.includes('noindex')) continue;
    const url = pageUrlOf(f);
    if (url === SITE + '/') continue;
    if (!(inbound.get(url) > 0)) {
      orphans++;
      if (orphanList.length < 8) orphanList.push(url);
    }
  }
  log(orphans ? 'FAIL' : 'PASS', 'seo', `orphan stranice (bez ijednog dolaznog linka): ${orphans} ${orphanList.length ? '— ' + orphanList.join(', ') : ''}`);

  // 5d) top-plz-slugs.json: prvih 500 stavki ≥150 jedinstvenih gradova + 7 legacy GSC slugova
  const topSlugs = JSON.parse(read(join(ROOT, 'src/data/top-plz-slugs.json')));
  const first500 = topSlugs.slice(0, 500);
  const uniqCities = new Set(first500.map((s) => s.replace(/^\d{5}-/, '')));
  const legacy = ['10115-berlin', '20095-hamburg', '80331-muenchen', '50667-koeln', '04103-leipzig', '01067-dresden', '30159-hannover'];
  const legacyMissing = legacy.filter((s) => !first500.includes(s));
  log(uniqCities.size >= 150 && legacyMissing.length === 0 ? 'PASS' : 'FAIL', 'data',
    `top-plz-slugs prvih 500: ${uniqCities.size} jedinstvenih gradova (zahtjev ≥150), legacy slugova nedostaje: ${legacyMissing.length ? legacyMissing.join(',') : '0'}`);

  // 5e) og-image.png postoji (public + dist) i ima 1200x630
  const ogPub = join(ROOT, 'public/og-image.png');
  const ogDist = join(DIST, 'og-image.png');
  let ogOk = existsSync(ogPub) && existsSync(ogDist);
  if (ogOk) {
    const buf = readFileSync(ogDist);
    // PNG IHDR: širina/visina na offset 16/20 (big-endian)
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    ogOk = w === 1200 && h === 630;
    if (!ogOk) log('FAIL', 'seo', `og-image.png dimenzije ${w}x${h}, očekivano 1200x630`);
  }
  log(ogOk ? 'PASS' : 'FAIL', 'seo', `og-image.png postoji (public/ + dist/) i ima 1200x630: ${ogOk}`);

  // 5f) nema praznih <ul></ul> (npr. "Größte PLZ-Gebiete" bez stavki)
  let emptyUl = 0;
  const emptyUlList = [];
  for (const f of htmlFiles) {
    const html = read(f);
    for (const _m of html.matchAll(/<ul[^>]*>\s*<\/ul>/g)) {
      emptyUl++;
      if (emptyUlList.length < 5) emptyUlList.push(relative(DIST, f));
    }
  }
  log(emptyUl ? 'FAIL' : 'PASS', 'seo', `praznih <ul></ul> u dist/: ${emptyUl} ${emptyUlList.length ? '— ' + emptyUlList.join(', ') : ''}`);

  // 5g) statistika duljine <title> (CTR cilj: kratki, ≤65 znakova; HTML-entiteti dekodirano)
  const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  let maxT = 0, sumT = 0;
  const longTitles = [];
  for (const f of htmlFiles) {
    const t = decode(read(f).match(/<title>([^<]*)<\/title>/)?.[1] ?? '');
    sumT += t.length;
    maxT = Math.max(maxT, t.length);
    if (t.length > 65 && !f.endsWith('404.html')) longTitles.push(`${t.length} znakova @ ${relative(DIST, f)}`);
  }
  log('INFO', 'seo', `title duljina: max=${maxT}, prosjek=${(sumT / htmlFiles.length).toFixed(1)}, >65 znakova: ${longTitles.length}${longTitles.length ? ' — ' + longTitles.slice(0, 3).join(' | ') : ''}`);

  // 5h) AdSense-Higijena: 0 duplih gradova u dist/plz/ (maks. 1 kanonska stranica po gradu)
  const builtPlzDirs = readdirSync(join(DIST, 'plz'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const citySeen = new Set();
  let dupCities = 0;
  for (const slug of builtPlzDirs) {
    const citySlug = slug.replace(/^\d{5}-/, '');
    if (citySeen.has(citySlug)) dupCities++;
    citySeen.add(citySlug);
  }
  log(dupCities ? 'FAIL' : 'PASS', 'seo', `PLZ kanonske grad-stranice: ${builtPlzDirs.length} gradova, duplih gradova=${dupCities}`);
}

// =====================================================================
// 6. MOBILNI UX / SIGURNOST / VELIČINA
// =====================================================================
console.log('\n=== 5. XSS, veličina builda, CNAME ===');
{
  const client = read(join(ROOT, 'src/lib/calc-client.ts'));
  // XSS: korisnički upit (q / plzInput.value) ne smije ići u innerHTML neescapiran
  const suggestBlock = client.match(/suggest\.innerHTML = hits[\s\S]*?\.join\(''\);/)[0];
  const usesEscape = /escapeHtml\(e\.(city|district|federalState)\)/.test(suggestBlock);
  const rawQueryInHtml = /innerHTML[^;]*\$\{q\}/.test(client) || /innerHTML[^;]*plzInput\.value/.test(client);
  log(usesEscape && !rawQueryInHtml ? 'PASS' : 'FAIL', 'security', `XSS: autocomplete koristi escapeHtml za podatke, korisnički query nije u innerHTML (escape=${usesEscape}, rawQuery=${rawQueryInHtml})`);

  let size = 0;
  for (const f of walk(DIST)) size += statSync(f).size;
  const mb = size / 1024 / 1024;
  log(mb < 1024 ? 'PASS' : 'FAIL', 'build', `dist veličina: ${mb.toFixed(1)} MB (< 1024 MB GitHub Pages limit)`);

  const cname = read(join(DIST, 'CNAME')).trim();
  log(cname === 'netzentgelte-rechner.de' ? 'PASS' : 'FAIL', 'build', `dist/CNAME = "${cname}"`);

  const idx = read(join(DIST, 'index.html'));
  const mobileOk = idx.includes('id="sticky-bar"') && idx.includes('id="cards-mobile"') && idx.includes('pattern="[0-9]*"') && idx.includes('id="tarifbalken-labels"');
  log(mobileOk ? 'PASS' : 'FAIL', 'mobile', `sticky-bar + mobilne kartice + pattern + satne oznake prisutni u HTML`);
}

// =====================================================================
console.log('\n================ SAŽETAK ================');
const counts = { PASS: 0, FAIL: 0, 'MANUAL TODO': 0, FIXED: 0, INFO: 0 };
for (const r of report) counts[r.status]++;
for (const r of report) console.log(`[${r.status}] (${r.area}) ${r.msg}`);
console.log('--------------------------------------');
console.log(`PASS: ${counts.PASS} | FAIL: ${counts.FAIL} | MANUAL TODO: ${counts['MANUAL TODO']} | INFO: ${counts.INFO}`);
process.exit(counts.FAIL ? 1 : 0);
