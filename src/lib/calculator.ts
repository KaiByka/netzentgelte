import type { CalculatorInputs, CalculatorResult, ModulResult, VnbTariff } from './types';

export const WALLBOX_KWH_PER_100KM = 18;
export const DEFAULT_WALLBOX_KM = 12000;
export const DEFAULT_WAERMEPUMPE_KWH = 4500;
export const SPEICHER_KWH = 500;

export const DEFAULTS = {
  strompreis_ct: 32.0,
  einbaukosten_z2: 250,
  msb_z2: 50,
  grundpreis_z2: 110,
  msb_steuerbox: 50,
} as const;

/** Gewichteter Standard-NT-Anteil: Wallbox 70 %, Wärmepumpe 45 %, Speicher 70 % */
export function defaultNtAnteil(inputs: CalculatorInputs): number {
  const d = inputs.devices;
  let sum = 0;
  let weight = 0;
  if (d.wallbox) {
    sum += 0.7 * wallboxKwh(d.wallbox_km);
    weight += wallboxKwh(d.wallbox_km);
  }
  if (d.waermepumpe) {
    sum += 0.45 * d.waermepumpe_kwh;
    weight += d.waermepumpe_kwh;
  }
  if (d.speicher) {
    sum += 0.7 * SPEICHER_KWH;
    weight += SPEICHER_KWH;
  }
  if (weight === 0) return 0.5;
  return sum / weight;
}

export function wallboxKwh(km: number): number {
  return (km * WALLBOX_KWH_PER_100KM) / 100;
}

export function gesamtKwh(inputs: CalculatorInputs): number {
  const d = inputs.devices;
  let kwh = 0;
  if (d.wallbox) kwh += wallboxKwh(d.wallbox_km);
  if (d.waermepumpe) kwh += d.waermepumpe_kwh;
  if (d.speicher) kwh += SPEICHER_KWH;
  return Math.round(kwh);
}

function mkResult(
  label: string,
  yearlyNet: number,
  oneTime: number,
  zaehleraufwand: string,
  fazit: string,
): Omit<ModulResult, 'isWinner'> {
  const yearly = yearlyNet;
  return {
    label,
    y1: yearly - oneTime,
    y5: yearly * 5 - oneTime,
    y10: yearly * 10 - oneTime,
    zaehleraufwand,
    fazit,
  };
}

/**
 * Zentrale Vergleichsrechnung nach § 14a EnWG.
 * Alle Beträge brutto in EUR. N = Anzahl Jahre (1, 5, 10).
 */
export function computeSavings(inputs: CalculatorInputs, vnb: VnbTariff): CalculatorResult {
  const kWh = gesamtKwh(inputs);
  const ntAnteil =
    inputs.nt_anteil_prozent != null ? inputs.nt_anteil_prozent / 100 : defaultNtAnteil(inputs);
  const htAnteil = Math.max(0, 1 - ntAnteil);

  const ap = vnb.arbeitspreis_ct_brutto; // ct/kWh brutto

  // Modul 1: pauschale Reduzierung abzüglich Steuerbox-MSB
  const m1Yearly = vnb.modul1_eur_brutto - inputs.msb_steuerbox;

  // Modul 2: 60 % Arbeitspreis-Reduzierung, ggf. 2. Zähler nötig
  const m2GrossYearly = (kWh * ap * 0.6) / 100;
  const needsZ2 = !inputs.separaterZaehler;
  const m2FixedYearly = needsZ2 ? inputs.msb_z2 + inputs.grundpreis_z2 : 0;
  const m2OneTime = needsZ2 ? inputs.einbaukosten_z2 : 0;
  const m2Yearly = m2GrossYearly - m2FixedYearly;

  // Modul 1 + 3: Modul-1-Neto + zeitvariable Netzentgelte
  let m3 = vnb.m3;
  let m3Fallback = false;
  if (!m3) {
    m3Fallback = true;
    m3 = {
      nt_ct: 0.4 * ap,
      st_ct: ap,
      ht_ct: 1.6 * ap,
      zeitfenster: [],
      is_fallback: true,
    };
  }
  const m3Yearly =
    (kWh * (ntAnteil * (m3.st_ct - m3.nt_ct) - htAnteil * (m3.ht_ct - m3.st_ct))) / 100;
  const m13Yearly = m1Yearly + m3Yearly;

  const ohne = mkResult('Ohne § 14a (Referenz)', 0, 0, 'Keiner', 'Keine Ermäßigung der Netzentgelte.');
  const modul1 = mkResult(
    'Modul 1',
    m1Yearly,
    0,
    'Steuerbox (ca. ' + inputs.msb_steuerbox + ' €/Jahr MSB)',
    m1Yearly > 0
      ? 'Pauschale Reduzierung abzüglich Steuerbox-Kosten.'
      : 'Pauschale deckt die Steuerbox-Kosten nicht.',
  );
  const modul2 = mkResult(
    'Modul 2',
    m2Yearly,
    m2OneTime,
    needsZ2 ? '2. Zähler + Einbau (einmalig ' + m2OneTime + ' €)' : 'Bereits vorhandener 2. Zähler',
    m2Yearly > 0
      ? '60 % Arbeitspreis-Reduzierung' + (needsZ2 ? ' abzüglich 2.-Zähler-Kosten.' : '.')
      : 'Lohnt sich bei diesem Verbrauch nicht.',
  );
  const modul13 = mkResult(
    'Modul 1 + 3',
    m13Yearly,
    0,
    'Steuerbox + intelligentes Messsystem',
    m3Fallback
      ? 'Modul 1 plus zeitvariable Netzentgelte (mit typischen Richtfaktoren, da der Netzbetreiber keine HT/NT-Preise veröffentlicht hat).'
      : 'Modul 1 plus zeitvariable Netzentgelte Ihres Netzbetreibers.',
  );

  const candidates: Array<[keyof Pick<CalculatorResult, 'modul1' | 'modul2' | 'modul13'>, number]> = [
    ['modul1', modul1.y10],
    ['modul2', modul2.y10],
    ['modul13', modul13.y10],
  ];
  let winner: CalculatorResult['winner'] = 'none';
  let best = 0;
  for (const [k, v] of candidates) {
    if (v > best) {
      best = v;
      winner = k;
    }
  }

  const fill = (m: Omit<ModulResult, 'isWinner'>): ModulResult => ({
    ...m,
    isWinner: winner !== 'none' && m.label === (winner === 'modul1' ? 'Modul 1' : winner === 'modul2' ? 'Modul 2' : 'Modul 1 + 3'),
  });

  return {
    kWhGesamt: kWh,
    ntAnteil,
    ohne: fill(ohne),
    modul1: fill(modul1),
    modul2: fill(modul2),
    modul13: fill(modul13),
    winner,
    m3Fallback,
    isEstimated: vnb.is_estimated,
    dataStand: vnb.data_stand,
  };
}

export function eur(n: number): string {
  return (
    n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
  );
}

export function eur0(n: number): string {
  return n.toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
}
