import plzMap from '../data/plz-map.json';
import tariffs from '../data/vnb-tariffs.json';
import topSlugs from '../data/top-plz-slugs.json';
import stats from '../data/stats.json';
import type { PlzEntry, VnbTariff } from './types';

export const plzEntries = plzMap as PlzEntry[];
export const vnbTariffs = tariffs as unknown as VnbTariff[];
export const topPlzSlugs = topSlugs as string[];
export const statsData = stats as {
  data_stand: string;
  plz_count: number;
  vnb_count: number;
  vnb_estimated_count: number;
  bundesdurchschnitt_modul1_eur_brutto: number;
  bundesdurchschnitt_arbeitspreis_ct_brutto: number;
  estimated_modul1_eur_brutto: number;
  estimated_arbeitspreis_ct_brutto: number;
};

export const plzBySlug = new Map(plzEntries.map((e) => [e.slug, e]));

export function vnbKeyOf(t: VnbTariff): string {
  return t.bdew_code ?? `vnbdigital:${t.vnb_id}`;
}

export const vnbByKey = new Map(vnbTariffs.map((t) => [vnbKeyOf(t), t]));
export const vnbBySlug = new Map(vnbTariffs.map((t) => [t.slug, t]));

/** Echte Netzbetreiber mit veröffentlichtem Preisblatt (keine Richtwert-Schätzungen) */
export const realVnbTariffs = vnbTariffs.filter((t) => !t.is_estimated);

/**
 * Legacy-Slugs aus früheren Rankings/Links, die als kanonische Stadt-Seiten
 * stets bevorzugt werden (jeweils 1 Seite pro Stadt — keine doppelten PLZ-Seiten).
 */
const LEGACY_CITY_SLUGS = [
  '10115-berlin',
  '20095-hamburg',
  '80331-muenchen',
  '50667-koeln',
  '04103-leipzig',
  '01067-dresden',
  '30159-hannover',
];

export function maxPlzPages(): number {
  // Default 100: genau 1 kanonische Seite pro Großstadt (statt bis zu 27 doppelten
  // PLZ-Seiten je Stadt). Alle 8.159 PLZ sind weiterhin live im Rechner abrufbar.
  const v = Number(process.env.MAX_PLZ_PAGES ?? 100);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 100;
}

/**
 * Deduplizierte Liste kanonischer Stadt-PLZ-Slugs (maximal 1 Seite pro Stadt,
 * nur Städte mit echtem Netzbetreiber-Preisblatt). Verhindert Near-Duplicate-Seiten.
 */
export const builtPlzSlugList: string[] = (() => {
  const max = maxPlzPages();
  const seenCities = new Set<string>();
  const out: string[] = [];
  for (const slug of [...LEGACY_CITY_SLUGS, ...topPlzSlugs]) {
    if (out.length >= max) break;
    const entry = plzBySlug.get(slug);
    if (!entry) continue;
    const vnb = entry.primary_vnb_bdew ? vnbByKey.get(entry.primary_vnb_bdew) ?? null : null;
    if (!vnb || vnb.is_estimated) continue;
    const cityKey = entry.city.toLowerCase();
    if (seenCities.has(cityKey)) continue;
    seenCities.add(cityKey);
    out.push(slug);
  }
  return out;
})();

/** Slugovi PLZ stranica koje će stvarno biti izbuildane (za interne linkove) */
export const builtPlzSlugs = new Set(builtPlzSlugList);

/** Top-N Städte nach kanonischer Stadt-Liste (ein Eintrag pro Stadt) */
export function topCities(n: number): { entry: PlzEntry; vnb: VnbTariff | null }[] {
  const out: { entry: PlzEntry; vnb: VnbTariff | null }[] = [];
  for (const slug of builtPlzSlugList) {
    const entry = plzBySlug.get(slug);
    if (!entry) continue;
    const vnb = entry.primary_vnb_bdew ? vnbByKey.get(entry.primary_vnb_bdew) ?? null : null;
    out.push({ entry, vnb });
    if (out.length >= n) break;
  }
  return out;
}

/** Top-N Netzbetreiber (nach Anzahl abgedeckter Top-PLZ, dann Modul-1-Höhe; nur echte Preisblätter) */
export function topVnbs(n: number): VnbTariff[] {
  const count = new Map<string, number>();
  for (const slug of topPlzSlugs) {
    const entry = plzBySlug.get(slug);
    if (entry?.primary_vnb_bdew) count.set(entry.primary_vnb_bdew, (count.get(entry.primary_vnb_bdew) ?? 0) + 1);
  }
  return [...realVnbTariffs]
    .sort((a, b) => (count.get(vnbKeyOf(b)) ?? 0) - (count.get(vnbKeyOf(a)) ?? 0) || b.modul1_eur_brutto - a.modul1_eur_brutto)
    .slice(0, n);
}
