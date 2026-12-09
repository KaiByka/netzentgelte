#!/usr/bin/env node
/**
 * indexnow-ping.mjs — IndexNow-Ping nach dem Deploy.
 *
 * Liest alle <loc>-URLs aus dist/sitemap-0.xml (bzw. dist/sitemap.xml oder
 * aus allen Sitemaps, die in dist/sitemap-index.xml referenziert sind) und
 * sendet sie gebatcht als POST an https://api.indexnow.org/indexnow.
 *
 * Key: Umgebungsvariable INDEXNOW_KEY oder automatisch aus public/<32-hex>.txt.
 * Dry-Run zum Testen: INDEXNOW_DRY_RUN=1 node scripts/indexnow-ping.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIST = new URL('../dist/', import.meta.url).pathname;
const HOST = 'netzentgelte-rechner.de';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const BATCH = 1000;
const DRY_RUN = process.env.INDEXNOW_DRY_RUN === '1';

function findKey() {
  if (process.env.INDEXNOW_KEY) return process.env.INDEXNOW_KEY;
  for (const dir of [join(DIST), new URL('../public/', import.meta.url).pathname]) {
    if (!existsSync(dir)) continue;
    const hit = readdirSync(dir).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    if (hit) return hit.replace(/\.txt$/, '');
  }
  throw new Error('IndexNow-Key nicht gefunden (INDEXNOW_KEY oder public/<32-hex>.txt)');
}

function collectSitemapFiles() {
  const indexFile = join(DIST, 'sitemap-index.xml');
  if (existsSync(indexFile)) {
    const xml = readFileSync(indexFile, 'utf8');
    const refs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const files = refs
      .map((u) => join(DIST, u.split('/').pop()))
      .filter((f) => existsSync(f));
    if (files.length) return files;
  }
  for (const name of ['sitemap-0.xml', 'sitemap.xml']) {
    const f = join(DIST, name);
    if (existsSync(f)) return [f];
  }
  throw new Error('Kein Sitemap in dist/ gefunden');
}

function extractLocs(file) {
  const xml = readFileSync(file, 'utf8');
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}

async function main() {
  const key = findKey();
  const files = collectSitemapFiles();
  const urls = [...new Set(files.flatMap(extractLocs))];
  console.log(`[indexnow] key=${key} sitemaps=${files.length} urls=${urls.length}`);

  if (DRY_RUN) {
    console.log('[indexnow] DRY RUN — erste 5 URLs:', urls.slice(0, 5));
    return;
  }

  for (let i = 0; i < urls.length; i += BATCH) {
    const batch = urls.slice(i, i + BATCH);
    const payload = {
      host: HOST,
      key,
      keyLocation: `https://${HOST}/${key}.txt`,
      urlList: batch,
    };
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
    });
    // 200 = angenommen, 202 = Schlüsselprüfung ausstehend — beides OK.
    console.log(`[indexnow] batch ${i / BATCH + 1}: HTTP ${res.status} (${batch.length} URLs)`);
    if (res.status >= 400) {
      console.warn(`[indexnow] Warnung: HTTP ${res.status} — ${await res.text().catch(() => '')}`);
    }
  }
  console.log('[indexnow] fertig.');
}

main().catch((e) => {
  console.error('[indexnow] Fehler:', e.message);
  process.exit(0); // Deploy nicht fehlschlagen lassen
});
