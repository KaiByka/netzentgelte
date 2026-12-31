import { plzEntries, realVnbTariffs, statsData, vnbByKey, vnbKeyOf } from './data';
import { DEFAULTS } from './calculator';
import type { PlzEntry, VnbTariff, Zeitfenster } from './types';

export interface FederalStateSummary {
  state: string;
  vnbCount: number;
  plzCount: number;
  avgModul1: number;
  avgArbeitspreis: number;
  avgM3Nt: number | null;
  m3Count: number;
  highestM1Vnb: VnbTariff;
  lowestApVnb: VnbTariff;
  lowestNtVnb: VnbTariff | null;
}

export interface VnbM3Analytics {
  ntCt: number;
  stCt: number;
  htCt: number;
  spreadStNt: number;
  spreadHtNt: number;
  ntDiscountPct: number;
  ntHoursPerDayQ1: number;
  htHoursPerDayQ1: number;
  ntRank: number;
  ntTotal: number;
}

export interface VnbAnalytics {
  m1Rank: number;
  m1Total: number;
  apRankLow: number; // 1 = niedrigster Arbeitspreis
  apTotal: number;
  m1DiffPct: number;
  apDiffPct: number;
  breakevenKwhOngoing: number;
  breakevenKwh1y: number;
  breakevenKwh10y: number;
  primaryState: string | null;
  plzCount: number;
  servedCities: string[];
  stateSummary: FederalStateSummary | null;
  m3: VnbM3Analytics | null;
  peers: VnbTariff[];
  verdictSummary: string;
  verdictDetail: string;
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/** Stunden pro Tag einer Stufe (NT/HT) in einem Quartal berechnen */
export function hoursPerDayForStage(zeitfenster: Zeitfenster[], quartal: number, stufe: 'NT' | 'HT'): number {
  let mins = 0;
  for (const z of zeitfenster) {
    if (z.quartal !== quartal || z.stufe !== stufe) continue;
    const start = parseMinutes(z.von);
    let end = parseMinutes(z.bis);
    if (end <= start) end += 24 * 60;
    mins += end - start;
  }
  return Math.round((mins / 60) * 100) / 100;
}

// Vorberechnete Indizes (einmal pro Build)
const m1SortedDesc = [...realVnbTariffs].sort((a, b) => b.modul1_eur_brutto - a.modul1_eur_brutto);
const apSortedAsc = [...realVnbTariffs].sort((a, b) => a.arbeitspreis_ct_brutto - b.arbeitspreis_ct_brutto);
const realM3SortedAsc = realVnbTariffs
  .filter((t) => t.m3 && !t.m3.is_fallback)
  .sort((a, b) => a.m3!.nt_ct - b.m3!.nt_ct);

const m1RankByKey = new Map(m1SortedDesc.map((t, i) => [vnbKeyOf(t), i + 1]));
const apRankByKey = new Map(apSortedAsc.map((t, i) => [vnbKeyOf(t), i + 1]));
const ntRankByKey = new Map(realM3SortedAsc.map((t, i) => [vnbKeyOf(t), i + 1]));

// PLZ-Zuordnungen je VNB
const plzByVnbKey = new Map<string, PlzEntry[]>();
for (const e of plzEntries) {
  for (const k of [e.primary_vnb_bdew, e.secondary_vnb_bdew]) {
    if (!k) continue;
    let arr = plzByVnbKey.get(k);
    if (!arr) {
      arr = [];
      plzByVnbKey.set(k, arr);
    }
    arr.push(e);
  }
}

// Primäres Bundesland je VNB
const primaryStateByVnbKey = new Map<string, string>();
for (const [k, list] of plzByVnbKey.entries()) {
  const counts = new Map<string, number>();
  for (const e of list) {
    if (!e.federalState) continue;
    counts.set(e.federalState, (counts.get(e.federalState) ?? 0) + 1);
  }
  let bestState = '';
  let bestCount = -1;
  for (const [st, c] of counts.entries()) {
    if (c > bestCount) {
      bestState = st;
      bestCount = c;
    }
  }
  if (bestState) primaryStateByVnbKey.set(k, bestState);
}

// Bundesländer-Aggregation (Basis: alle echten VNB, gewichtet je VNB einmal pro Bundesland)
const federalStateMap = new Map<string, FederalStateSummary>();
{
  const stateVnbs = new Map<string, Map<string, VnbTariff>>();
  const statePlzCount = new Map<string, number>();

  for (const e of plzEntries) {
    if (!e.federalState) continue;
    statePlzCount.set(e.federalState, (statePlzCount.get(e.federalState) ?? 0) + 1);
    const v = e.primary_vnb_bdew ? vnbByKey.get(e.primary_vnb_bdew) : null;
    if (!v || v.is_estimated) continue;
    let m = stateVnbs.get(e.federalState);
    if (!m) {
      m = new Map();
      stateVnbs.set(e.federalState, m);
    }
    m.set(vnbKeyOf(v), v);
  }

  for (const [state, vMap] of stateVnbs.entries()) {
    const arr = [...vMap.values()];
    if (!arr.length) continue;
    const avgModul1 = arr.reduce((s, t) => s + t.modul1_eur_brutto, 0) / arr.length;
    const avgArbeitspreis = arr.reduce((s, t) => s + t.arbeitspreis_ct_brutto, 0) / arr.length;
    const m3Arr = arr.filter((t) => t.m3 && !t.m3.is_fallback);
    const avgM3Nt = m3Arr.length ? m3Arr.reduce((s, t) => s + t.m3!.nt_ct, 0) / m3Arr.length : null;
    const highestM1Vnb = [...arr].sort((a, b) => b.modul1_eur_brutto - a.modul1_eur_brutto)[0];
    const lowestApVnb = [...arr].sort((a, b) => a.arbeitspreis_ct_brutto - b.arbeitspreis_ct_brutto)[0];
    const lowestNtVnb = m3Arr.length ? [...m3Arr].sort((a, b) => a.m3!.nt_ct - b.m3!.nt_ct)[0] : null;

    federalStateMap.set(state, {
      state,
      vnbCount: arr.length,
      plzCount: statePlzCount.get(state) ?? 0,
      avgModul1,
      avgArbeitspreis,
      avgM3Nt,
      m3Count: m3Arr.length,
      highestM1Vnb,
      lowestApVnb,
      lowestNtVnb,
    });
  }
}

export const federalStateSummaries: FederalStateSummary[] = [...federalStateMap.values()].sort(
  (a, b) => b.avgModul1 - a.avgModul1,
);

export function getFederalStateSummary(state: string | null): FederalStateSummary | null {
  return state ? federalStateMap.get(state) ?? null : null;
}

/** Alle PLZ-Codes einer Stadt im selben Bundesland */
export function cityPlzCodes(city: string, federalState: string): string[] {
  const cLow = city.toLowerCase();
  const codes = new Set<string>();
  for (const e of plzEntries) {
    if (e.federalState === federalState && e.city.toLowerCase() === cLow) {
      codes.add(e.plz);
    }
  }
  return [...codes].sort((a, b) => a.localeCompare(b));
}

/** Vergleichs-Netzbetreiber im selben Bundesland (nach PLZ-Abdeckung sortiert) */
export function peerVnbsFor(vnb: VnbTariff, limit = 5): VnbTariff[] {
  const key = vnbKeyOf(vnb);
  const state = primaryStateByVnbKey.get(key);
  const candidates = realVnbTariffs.filter((t) => {
    const tk = vnbKeyOf(t);
    if (tk === key) return false;
    return state ? primaryStateByVnbKey.get(tk) === state : true;
  });
  return candidates
    .sort((a, b) => (plzByVnbKey.get(vnbKeyOf(b))?.length ?? 0) - (plzByVnbKey.get(vnbKeyOf(a))?.length ?? 0))
    .slice(0, limit);
}

const fmt1 = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt2 = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 0 });

export function getVnbAnalytics(vnb: VnbTariff): VnbAnalytics {
  const key = vnbKeyOf(vnb);
  const m1Rank = m1RankByKey.get(key) ?? realVnbTariffs.length;
  const apRankLow = apRankByKey.get(key) ?? realVnbTariffs.length;

  const avgM1 = statsData.bundesdurchschnitt_modul1_eur_brutto;
  const avgAp = statsData.bundesdurchschnitt_arbeitspreis_ct_brutto;
  const m1DiffPct = avgM1 > 0 ? ((vnb.modul1_eur_brutto - avgM1) / avgM1) * 100 : 0;
  const apDiffPct = avgAp > 0 ? ((vnb.arbeitspreis_ct_brutto - avgAp) / avgAp) * 100 : 0;

  const fixedYearly = DEFAULTS.msb_z2 + DEFAULTS.grundpreis_z2; // 160 €/Jahr
  const apSavePerKwh = (vnb.arbeitspreis_ct_brutto * 0.6) / 100; // €/kWh
  const breakevenKwhOngoing = apSavePerKwh > 0 ? Math.round(fixedYearly / apSavePerKwh) : 0;
  const breakevenKwh1y = apSavePerKwh > 0 ? Math.round((fixedYearly + DEFAULTS.einbaukosten_z2) / apSavePerKwh) : 0;
  const breakevenKwh10y = apSavePerKwh > 0 ? Math.round((fixedYearly + DEFAULTS.einbaukosten_z2 / 10) / apSavePerKwh) : 0;

  const mapped = plzByVnbKey.get(key) ?? [];
  const primaryState = primaryStateByVnbKey.get(key) ?? null;
  const stateSummary = getFederalStateSummary(primaryState);

  // Häufigste Städte im Netzgebiet
  const cityCounts = new Map<string, number>();
  for (const e of mapped) cityCounts.set(e.city, (cityCounts.get(e.city) ?? 0) + 1);
  const servedCities = [...cityCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de-DE'))
    .slice(0, 6)
    .map(([c]) => c);

  let m3: VnbM3Analytics | null = null;
  if (vnb.m3 && !vnb.m3.is_fallback) {
    const spreadStNt = Math.max(0, vnb.m3.st_ct - vnb.m3.nt_ct);
    const spreadHtNt = Math.max(0, vnb.m3.ht_ct - vnb.m3.nt_ct);
    const ntDiscountPct = vnb.m3.st_ct > 0 ? (spreadStNt / vnb.m3.st_ct) * 100 : 0;
    const ntHoursPerDayQ1 = hoursPerDayForStage(vnb.m3.zeitfenster, 1, 'NT');
    const htHoursPerDayQ1 = hoursPerDayForStage(vnb.m3.zeitfenster, 1, 'HT');
    m3 = {
      ntCt: vnb.m3.nt_ct,
      stCt: vnb.m3.st_ct,
      htCt: vnb.m3.ht_ct,
      spreadStNt,
      spreadHtNt,
      ntDiscountPct,
      ntHoursPerDayQ1,
      htHoursPerDayQ1,
      ntRank: ntRankByKey.get(key) ?? realM3SortedAsc.length,
      ntTotal: realM3SortedAsc.length,
    };
  }

  const peers = peerVnbsFor(vnb, 5);

  // Datengestützte, VNB-spezifische Einordnung (keine Einheitsfloskel)
  const m1Level =
    m1DiffPct >= 10
      ? `deutlich über dem Bundesdurchschnitt (+${fmt1(m1DiffPct)} %)`
      : m1DiffPct <= -10
        ? `spürbar unter dem Bundesdurchschnitt (${fmt1(m1DiffPct)} %)`
        : `nahe am Bundesdurchschnitt (${m1DiffPct >= 0 ? '+' : ''}${fmt1(m1DiffPct)} %)`;

  const apLevel =
    apDiffPct >= 10
      ? `überdurchschnittlich hoch (+${fmt1(apDiffPct)} %)`
      : apDiffPct <= -10
        ? `unterdurchschnittlich günstig (${fmt1(apDiffPct)} %)`
        : `im bundesweiten Mittelfeld (${apDiffPct >= 0 ? '+' : ''}${fmt1(apDiffPct)} %)`;

  const verdictSummary = vnb.is_estimated
    ? `Für ${vnb.name} liegt aktuell kein ausgewertetes Preisblatt vor — alle Werte basieren auf dem Bundesdurchschnitt als Richtwert.`
    : `Mit einer Modul-1-Pauschale von ${fmt2(vnb.modul1_eur_brutto)} €/Jahr brutto liegt ${vnb.name} auf Platz ${m1Rank} von ${realVnbTariffs.length} deutschen Netzbetreibern und damit ${m1Level}. Der reguläre Arbeitspreis von ${fmt2(vnb.arbeitspreis_ct_brutto)} ct/kWh brutto ist ${apLevel}${stateSummary ? ` (Durchschnitt in ${stateSummary.state}: ${fmt2(stateSummary.avgArbeitspreis)} ct/kWh)` : ''}.`;

  let verdictDetail: string;
  if (vnb.is_estimated) {
    verdictDetail = `Prüfen Sie vor einer Modulwahl das aktuelle Preisblatt direkt bei ${vnb.name} und tragen Sie abweichende Werte bei Bedarf in den erweiterten Parametern des Rechners ein.`;
  } else if (m3 && m3.ntDiscountPct >= 55) {
    verdictDetail = `Besonders stark fällt bei ${vnb.name} das Zeitfenster-Potenzial in Modul 3 aus: Der Niedertarif (${fmt2(m3.ntCt)} ct/kWh) liegt ${fmt1(m3.ntDiscountPct)} % unter dem Standardtarif (${fmt2(m3.stCt)} ct/kWh), was einer Differenz von ${fmt2(m3.spreadStNt)} ct/kWh entspricht${m3.ntHoursPerDayQ1 > 0 ? ` — bei ${fmt1(m3.ntHoursPerDayQ1)} Stunden NT täglich im 1. Quartal` : ''}. Für Haushalte, die E-Auto oder Wärmepumpe gezielt nachts betreiben, ist Modul 1+3 daher oft die stärkste Alternative. Ohne bereits vorhandenen zweiten Zähler rechnet sich Modul 2 erst ab ca. ${fmt0(breakevenKwhOngoing)} kWh/Jahr laufend (bzw. ${fmt0(breakevenKwh10y)} kWh/Jahr inkl. 10-Jahres-Abschreibung der Einbaukosten).`;
  } else {
    verdictDetail = `Für Modul 2 (−60 % Arbeitspreis = ${fmt2(vnb.arbeitspreis_ct_brutto * 0.6)} ct/kWh Rabatt) liegt die Gewinnschwelle ohne vorhandenen separaten Zähler bei rund ${fmt0(breakevenKwhOngoing)} kWh/Jahr für die laufenden Zählerkosten (ca. ${fmt0(breakevenKwh10y)} kWh/Jahr über 10 Jahre inkl. Einbau). ${m3 ? `In Modul 3 beträgt der Abstand zwischen Standardtarif (${fmt2(m3.stCt)} ct/kWh) und Niedertarif (${fmt2(m3.ntCt)} ct/kWh) ${fmt2(m3.spreadStNt)} ct/kWh (−${fmt1(m3.ntDiscountPct)} %)${m3.ntHoursPerDayQ1 > 0 ? ` bei ${fmt1(m3.ntHoursPerDayQ1)} NT-Stunden pro Tag im 1. Quartal` : ''}.` : 'Eigene Modul-3-Zeitfenster sind derzeit nicht veröffentlicht; bei geringem bis mittlerem Verbrauch ist Modul 1 meist die unkomplizierteste Wahl.'}`;
  }

  return {
    m1Rank,
    m1Total: realVnbTariffs.length,
    apRankLow,
    apTotal: realVnbTariffs.length,
    m1DiffPct,
    apDiffPct,
    breakevenKwhOngoing,
    breakevenKwh1y,
    breakevenKwh10y,
    primaryState,
    plzCount: mapped.length,
    servedCities,
    stateSummary,
    m3,
    peers,
    verdictSummary,
    verdictDetail,
  };
}
