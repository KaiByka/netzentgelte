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

/** Top-N Städte nach top-plz-slugs (ein Eintrag pro Stadt, erste PLZ je Stadt) */
export function topCities(n: number): { entry: PlzEntry; vnb: VnbTariff | null }[] {
  const seen = new Set<string>();
  const out: { entry: PlzEntry; vnb: VnbTariff | null }[] = [];
  for (const slug of topPlzSlugs) {
    const entry = plzBySlug.get(slug);
    if (!entry) continue;
    const cityKey = entry.city.toLowerCase();
    if (seen.has(cityKey)) continue;
    seen.add(cityKey);
    const vnb = entry.primary_vnb_bdew ? vnbByKey.get(entry.primary_vnb_bdew) ?? null : null;
    out.push({ entry, vnb });
    if (out.length >= n) break;
  }
  return out;
}

/** Top-N Netzbetreiber (nach Anzahl abgedeckter Top-PLZ, dann Modul-1-Höhe) */
export function topVnbs(n: number): VnbTariff[] {
  const count = new Map<string, number>();
  for (const slug of topPlzSlugs) {
    const entry = plzBySlug.get(slug);
    if (entry?.primary_vnb_bdew) count.set(entry.primary_vnb_bdew, (count.get(entry.primary_vnb_bdew) ?? 0) + 1);
  }
  return [...vnbTariffs]
    .sort((a, b) => (count.get(vnbKeyOf(b)) ?? 0) - (count.get(vnbKeyOf(a)) ?? 0) || b.modul1_eur_brutto - a.modul1_eur_brutto)
    .slice(0, n);
}

export function maxPlzPages(): number {
  // Default 1500: top-plz-slugs.json enthält 1.858 priorisierte Slugs; 82 % der
  // GSC-PLZ-Abfragen lagen außerhalb der Top 500. Override via MAX_PLZ_PAGES.
  const v = Number(process.env.MAX_PLZ_PAGES ?? 1500);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 1500;
}

/** Slugovi PLZ stranica koje će stvarno biti izbuildane (za interne linkove) */
export const builtPlzSlugs = new Set(topPlzSlugs.slice(0, maxPlzPages()));
