export interface Zeitfenster {
  quartal: number;
  stufe: 'HT' | 'ST' | 'NT';
  von: string; // "HH:MM"
  bis: string; // "HH:MM"
}

export interface VnbTariff {
  /** BDEW-Code (13-stellig) falls bekannt, sonst vnbdigital-ID als Schlüssel */
  bdew_code: string | null;
  vnb_id: string;
  name: string;
  slug: string;
  homepage: string | null;
  preisblatt_url: string | null;
  data_stand: string;
  is_estimated: boolean;
  modul1_eur_brutto: number;
  arbeitspreis_ct_brutto: number;
  grundpreis_eur_brutto: number | null;
  m3: {
    nt_ct: number;
    st_ct: number;
    ht_ct: number;
    zeitfenster: Zeitfenster[];
    is_fallback: boolean;
  } | null;
}

export interface PlzEntry {
  plz: string;
  city: string;
  cities: string[];
  slug: string;
  district: string;
  federalState: string;
  primary_vnb_bdew: string | null;
  secondary_vnb_bdew: string | null;
  vnb_source: 'curated' | 'ort_match' | 'bundesland_default' | 'none';
}

export interface DeviceSelection {
  wallbox: boolean;
  wallbox_km: number; // km/Jahr
  waermepumpe: boolean;
  waermepumpe_kwh: number; // kWh/Jahr
  speicher: boolean; // > 4,2 kW
}

export interface CalculatorInputs {
  plz: string | null;
  vnbKey: string | null; // bdew_code oder vnb_id
  devices: DeviceSelection;
  strompreis_ct: number;
  separaterZaehler: boolean;
  // Erweiterte Parameter
  einbaukosten_z2: number;
  msb_z2: number;
  grundpreis_z2: number;
  msb_steuerbox: number;
  nt_anteil_prozent: number | null; // null = automatisch gewichtet
}

export interface ModulResult {
  label: string;
  y1: number;
  y5: number;
  y10: number;
  zaehleraufwand: string;
  fazit: string;
  isWinner: boolean;
}

export interface CalculatorResult {
  kWhGesamt: number;
  ntAnteil: number;
  ohne: ModulResult;
  modul1: ModulResult;
  modul2: ModulResult;
  modul13: ModulResult;
  winner: 'modul1' | 'modul2' | 'modul13' | 'none';
  m3Fallback: boolean;
  isEstimated: boolean;
  dataStand: string;
}
