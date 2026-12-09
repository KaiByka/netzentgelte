import {
  computeSavings,
  gesamtKwh,
  wallboxKwh,
  eur,
  eur0,
  DEFAULTS,
} from './calculator';
import type { CalculatorInputs, PlzEntry, VnbTariff } from './types';

const fmtInt = (n: number) => n.toLocaleString('de-DE');

export function initCalculator(): void {
  const root = document.querySelector<HTMLElement>('.calculator');
  if (!root) return;

  let plzMap: PlzEntry[] = [];
  let tariffs: VnbTariff[] = [];
  let tariffByKey = new Map<string, VnbTariff>();
  let selectedPlz: PlzEntry | null = null;
  let selectedVnbKey: string | null = null;
  let period: 1 | 5 | 10 = 1;
  let resultsVisible = false;
  let lastResult: ReturnType<typeof computeSavings> | null = null;

  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el as T;
  };

  const plzInput = $('plz-input') as HTMLInputElement;
  const suggest = $('plz-suggest');
  const vnbInfo = $('vnb-info');
  const vnbName = $('vnb-name');
  const vnbMeta = $('vnb-meta');
  const vnbEstimatedBadge = $('vnb-estimated-badge');
  const vnbSwitch = $('vnb-switch');
  const vnbSelect = $('vnb-select') as HTMLSelectElement;
  const plzHint = $('plz-hint');

  // ---------- Daten laden ----------
  async function loadData(): Promise<void> {
    const [plzRes, tarRes] = await Promise.all([
      fetch('/data/plz-map.json'),
      fetch('/data/vnb-tariffs.json'),
    ]);
    plzMap = await plzRes.json();
    tariffs = await tarRes.json();
    tariffByKey = new Map(tariffs.map((t) => [t.bdew_code ?? `vnbdigital:${t.vnb_id}`, t]));
  }

  // ---------- Autocomplete ----------
  function searchPlz(q: string): PlzEntry[] {
    const query = q.trim().toLowerCase();
    if (!query) return [];
    const isNum = /^\d+$/.test(query);
    return plzMap
      .filter((e) =>
        isNum ? e.plz.startsWith(query) : e.plz.startsWith(query) || e.city.toLowerCase().includes(query),
      )
      .slice(0, 8);
  }

  function renderSuggest(q: string): void {
    const hits = searchPlz(q);
    if (!hits.length) {
      suggest.classList.add('hidden');
      return;
    }
    suggest.innerHTML = hits
      .map(
        (e, i) =>
          `<button type="button" data-slug="${e.slug}" class="plz-suggestion w-full text-left px-3.5 py-2 min-h-[44px] hover:bg-slate-50 ${i === 0 ? 'active' : ''}">
            <span class="font-semibold">${e.plz}</span> ${escapeHtml(e.city)}
            <span class="block text-xs text-slate-400">${escapeHtml(e.district)} · ${escapeHtml(e.federalState)}</span>
          </button>`,
      )
      .join('');
    suggest.classList.remove('hidden');
    suggest.querySelectorAll('button').forEach((b) =>
      b.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        const slug = (b as HTMLElement).dataset.slug!;
        const entry = plzMap.find((e) => e.slug === slug);
        if (entry) selectPlz(entry);
      }),
    );
  }

  function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  function selectPlz(entry: PlzEntry): void {
    selectedPlz = entry;
    plzInput.value = `${entry.plz} ${entry.city}`;
    suggest.classList.add('hidden');
    plzHint.classList.add('hidden');
    selectedVnbKey = entry.primary_vnb_bdew;
    renderVnbInfo();
    recompute();
  }

  function renderVnbInfo(): void {
    if (!selectedPlz) return;
    const keys = [selectedPlz.primary_vnb_bdew, selectedPlz.secondary_vnb_bdew].filter(
      (k): k is string => !!k,
    );
    const primary = selectedPlz.primary_vnb_bdew ? tariffByKey.get(selectedPlz.primary_vnb_bdew) : null;
    const active = selectedVnbKey ? tariffByKey.get(selectedVnbKey) : primary;
    if (!active) {
      vnbInfo.classList.add('hidden');
      return;
    }
    vnbInfo.classList.remove('hidden');
    vnbName.textContent = active.name;
    vnbMeta.textContent = `Netzbetreiber-ID: ${active.bdew_code ?? 'vnbdigital:' + active.vnb_id}` +
      (selectedPlz.district ? ` · ${selectedPlz.district}, ${selectedPlz.federalState}` : '');
    vnbEstimatedBadge.classList.toggle('hidden', !active.is_estimated);
    if (keys.length > 1) {
      vnbSwitch.classList.remove('hidden');
      vnbSelect.innerHTML = keys
        .map((k) => {
          const t = tariffByKey.get(k)!;
          return `<option value="${k}" ${k === selectedVnbKey ? 'selected' : ''}>${escapeHtml(t.name)}</option>`;
        })
        .join('');
    } else {
      vnbSwitch.classList.add('hidden');
    }
  }

  // ---------- Eingaben sammeln ----------
  function readInputs(): CalculatorInputs {
    const wallbox = ($('dev-wallbox') as HTMLInputElement).checked;
    const wp = ($('dev-waermepumpe') as HTMLInputElement).checked;
    const sp = ($('dev-speicher') as HTMLInputElement).checked;
    const ntRaw = ($('adv-nt') as HTMLInputElement).value.trim();
    return {
      plz: selectedPlz?.plz ?? null,
      vnbKey: selectedVnbKey,
      devices: {
        wallbox,
        wallbox_km: Number(($('wallbox-km') as HTMLInputElement).value),
        waermepumpe: wp,
        waermepumpe_kwh: Number(($('wp-kwh') as HTMLInputElement).value),
        speicher: sp,
      },
      strompreis_ct: Number(($('strompreis') as HTMLInputElement).value) || DEFAULTS.strompreis_ct,
      separaterZaehler:
        (document.querySelector<HTMLInputElement>('input[name="zaehler"]:checked')?.value) === 'separat',
      einbaukosten_z2: Number(($('adv-einbau') as HTMLInputElement).value) || 0,
      msb_z2: Number(($('adv-msb-z2') as HTMLInputElement).value) || 0,
      grundpreis_z2: Number(($('adv-grundpreis-z2') as HTMLInputElement).value) || 0,
      msb_steuerbox: Number(($('adv-msb-steuerbox') as HTMLInputElement).value) || 0,
      nt_anteil_prozent: ntRaw === '' ? null : Number(ntRaw),
    };
  }

  // ---------- Ergebnis rendern ----------
  function recompute(): void {
    const inputs = readInputs();
    const vnb = selectedVnbKey ? tariffByKey.get(selectedVnbKey) : null;
    const resultsEl = $('results');
    const emptyEl = $('results-empty');
    if (!vnb || !selectedPlz) {
      resultsEl.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      lastResult = null;
      updateStickyBar();
      return;
    }
    emptyEl.classList.add('hidden');
    resultsEl.classList.remove('hidden');

    const r = computeSavings(inputs, vnb);
    lastResult = r;
    $('kwh-gesamt').textContent = fmtInt(r.kWhGesamt);
    $('data-stand').textContent = r.dataStand;
    $('datenbasis-stand').textContent = r.dataStand;

    renderCards(r);
    updateStickyBar();

    // Empfehlung
    const rec = $('recommendation');
    const winnerMod = r.winner === 'none' ? null : r[r.winner];
    if (winnerMod && winnerMod.y10 > 0) {
      rec.innerHTML = `
        <p class="text-xs font-bold uppercase tracking-wide text-emerald-700 mb-1">Empfehlung</p>
        <p class="font-extrabold text-lg text-ink">${escapeHtml(winnerMod.label)} spart am meisten</p>
        <p class="text-sm text-slate-700 mt-1">
          ${eur(winnerMod.y1)} in der 1. Jahr · <span class="font-bold">${eur(winnerMod.y10)} über 10 Jahre</span>.
          ${escapeHtml(winnerMod.fazit)}
        </p>`;
    } else {
      rec.innerHTML = `
        <p class="text-xs font-bold uppercase tracking-wide text-emerald-700 mb-1">Empfehlung</p>
        <p class="font-bold text-ink">Bei diesem Verbrauch lohnt sich kein § 14a-Modul.</p>
        <p class="text-sm text-slate-700 mt-1">Erhöhen Sie ggf. den Verbrauch der steuerbaren Geräte oder prüfen Sie einen separaten Zähler für Modul 2.</p>`;
    }

    // Tabelle
    const rows = [r.ohne, r.modul1, r.modul2, r.modul13];
    $('compare-body').innerHTML = rows
      .map((m) => {
        const cls = m.isWinner ? 'bg-emerald-50 font-semibold' : '';
        const badge = m.isWinner ? ' <span class="ml-1 text-xs font-bold text-emerald-700">★</span>' : '';
        const cell = (v: number) =>
          `<td class="p-2.5 text-right whitespace-nowrap ${v > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-500'}">${v > 0 ? eur(v) : '—'}</td>`;
        return `<tr class="border-t border-slate-100 ${cls}">
          <td class="p-2.5 font-semibold whitespace-nowrap">${escapeHtml(m.label)}${badge}</td>
          ${cell(m.y1)}${cell(m.y5)}${cell(m.y10)}
          <td class="p-2.5 text-xs text-slate-500">${escapeHtml(m.zaehleraufwand)}</td>
          <td class="p-2.5 text-xs text-slate-500">${escapeHtml(m.fazit)}</td>
        </tr>`;
      })
      .join('');

    // Balkendiagramm (10 Jahre)
    const bars = [r.modul1, r.modul2, r.modul13];
    const max = Math.max(1, ...bars.map((b) => b.y10));
    $('chart').innerHTML = bars
      .map((b) => {
        const w = Math.max(0, Math.min(100, (b.y10 / max) * 100));
        const color = b.isWinner ? '#059669' : '#94a3b8';
        return `<div>
          <div class="flex justify-between text-xs mb-0.5">
            <span class="font-semibold">${escapeHtml(b.label)}</span>
            <span class="${b.y10 > 0 ? 'text-emerald-700 font-bold' : 'text-slate-400'}">${b.y10 > 0 ? eur0(b.y10) : '0 €'}</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${w}%;background:${color}"></div></div>
        </div>`;
      })
      .join('');

    // 24h-Tarifbalken
    const m3Block = $('m3-block');
    if (vnb.m3 && vnb.m3.zeitfenster.length) {
      m3Block.classList.remove('hidden');
      const now = new Date();
      const q = Math.min(4, Math.max(1, Math.floor(now.getMonth() / 3) + 1));
      $('m3-quartal').textContent = `Quartal ${q} · ${vnb.m3.nt_ct.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ct (NT) / ${vnb.m3.st_ct.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ct (ST) / ${vnb.m3.ht_ct.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ct (HT)`;
      const windows = vnb.m3.zeitfenster.filter((z) => z.quartal === q);
      const cells: string[] = [];
      for (let h = 0; h < 24; h++) {
        let stufe: 'NT' | 'ST' | 'HT' = 'ST';
        for (const w of windows) {
          const von = parseInt(w.von.slice(0, 2), 10);
          const bisRaw = w.bis === '24:00' ? 24 : parseInt(w.bis.slice(0, 2), 10);
          if (h >= von && h < bisRaw) stufe = w.stufe;
        }
        const color = stufe === 'NT' ? '#059669' : stufe === 'HT' ? '#dc2626' : '#94a3b8';
        cells.push(`<div class="hour-cell" style="background:${color}" title="${h}:00–${h + 1}:00 Uhr: ${stufe}"></div>`);
      }
      $('tarifbalken').innerHTML = cells.join('');
      const fb = $('m3-fallback-note');
      if (r.m3Fallback) {
        fb.classList.remove('hidden');
        fb.textContent =
          'Hinweis: Dieser Netzbetreiber veröffentlicht keine eigenen HT/NT-Fenster — es werden typische Richtfaktoren angesetzt (NT = 40 %, ST = 100 %, HT = 160 % des Arbeitspreises).';
      } else {
        fb.classList.add('hidden');
      }
    } else {
      m3Block.classList.add('hidden');
      const fb = $('m3-fallback-note');
      if (r.m3Fallback) {
        fb.classList.remove('hidden');
        fb.textContent =
          'Hinweis: Dieser Netzbetreiber veröffentlicht keine zeitvariablen Tarife — für Modul 1+3 werden typische Richtfaktoren angesetzt (NT = 40 %, ST = 100 %, HT = 160 % des Arbeitspreises).';
      }
    }

    const est = $('estimated-note');
    if (r.isEstimated) {
      est.classList.remove('hidden');
      est.textContent =
        'Hinweis: Für diesen Netzbetreiber liegt kein Preisblatt für die aktuelle Periode vor — es wird der Bundesdurchschnitt als Richtwert angesetzt.';
    } else {
      est.classList.add('hidden');
    }
  }

  // ---------- Mobile Karten + Perioden-Umschalter ----------
  function periodValue(m: { y1: number; y5: number; y10: number }): number {
    return period === 1 ? m.y1 : period === 5 ? m.y5 : m.y10;
  }

  function renderCards(r: NonNullable<typeof lastResult>): void {
    const wrap = $('cards-mobile');
    const mods = [r.modul1, r.modul2, r.modul13];
    // Pobjednik uvijek prvi
    mods.sort((a, b) => Number(b.isWinner) - Number(a.isWinner));
    wrap.innerHTML = mods
      .map((m) => {
        const val = periodValue(m);
        const cls = m.isWinner
          ? 'border-2 border-accent bg-emerald-50'
          : 'border border-slate-200 bg-white';
        const badge = m.isWinner
          ? '<span class="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-accent text-white">Empfehlung</span>'
          : '';
        return `<div class="rounded-xl p-4 ${cls}">
          <div class="flex items-center justify-between gap-2">
            <p class="font-bold">${escapeHtml(m.label)}</p>${badge}
          </div>
          <p class="text-2xl font-extrabold mt-1 ${val > 0 ? 'text-emerald-700' : 'text-slate-400'}">
            ${val > 0 ? eur(val) : '0 €'}
            <span class="text-xs font-semibold text-slate-400">/ ${period} ${period === 1 ? 'Jahr' : 'Jahre'}</span>
          </p>
          <p class="text-xs text-slate-500 mt-1">
            1 J: ${m.y1 > 0 ? eur(m.y1) : '0 €'} · 5 J: ${m.y5 > 0 ? eur(m.y5) : '0 €'} · 10 J: ${m.y10 > 0 ? eur(m.y10) : '0 €'}
          </p>
          <p class="text-xs text-slate-400 mt-0.5">${escapeHtml(m.fazit)}</p>
        </div>`;
      })
      .join('');
    // Perioden-Buttons
    document.querySelectorAll<HTMLButtonElement>('.period-btn').forEach((b) => {
      const p = Number(b.dataset.period) as 1 | 5 | 10;
      const active = p === period;
      b.classList.toggle('active', active);
      b.classList.toggle('bg-white', active);
      b.classList.toggle('shadow-sm', active);
      b.setAttribute('aria-selected', String(active));
    });
  }

  // ---------- Mobile Sticky Bottom Bar ----------
  function updateStickyBar(): void {
    const bar = $('sticky-bar');
    const show = !!lastResult && lastResult.winner !== 'none' && !resultsVisible;
    bar.classList.toggle('hidden', !show);
    document.body.classList.toggle('has-sticky-bar', show);
    if (!lastResult) return;
    const key = lastResult.winner;
    if (key === 'none') return;
    const w = lastResult[key];
    const val = periodValue(w);
    $('sticky-winner').textContent = `${w.label} — Empfehlung`;
    $('sticky-amount').textContent = val > 0 ? eur(val) : '0 €';
    $('sticky-period').textContent = `/ ${period} ${period === 1 ? 'Jahr' : 'Jahre'}`;
  }

  // ---------- Events ----------
  function bind(): void {
    plzInput.addEventListener('input', () => {
      selectedPlz = null;
      selectedVnbKey = null;
      vnbInfo.classList.add('hidden');
      plzHint.classList.remove('hidden');
      renderSuggest(plzInput.value);
      recompute();
    });
    plzInput.addEventListener('focus', () => renderSuggest(plzInput.value));
    plzInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const hits = searchPlz(plzInput.value);
        if (hits.length) selectPlz(hits[0]);
      }
      if (e.key === 'Escape') suggest.classList.add('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!suggest.contains(e.target as Node) && e.target !== plzInput) suggest.classList.add('hidden');
    });
    vnbSelect.addEventListener('change', () => {
      selectedVnbKey = vnbSelect.value;
      renderVnbInfo();
      recompute();
    });

    const wallboxKm = $('wallbox-km') as HTMLInputElement;
    const wpKwh = $('wp-kwh') as HTMLInputElement;
    const wallboxCb = $('dev-wallbox') as HTMLInputElement;
    const wpCb = $('dev-waermepumpe') as HTMLInputElement;

    wallboxKm.addEventListener('input', () => {
      $('wallbox-km-out').textContent = fmtInt(Number(wallboxKm.value));
      $('wallbox-kwh-out').textContent = fmtInt(Math.round(wallboxKwh(Number(wallboxKm.value))));
      recompute();
    });
    wpKwh.addEventListener('input', () => {
      $('wp-kwh-out').textContent = fmtInt(Number(wpKwh.value));
      recompute();
    });
    wallboxCb.addEventListener('change', () => {
      $('wallbox-slider-wrap').classList.toggle('hidden', !wallboxCb.checked);
      recompute();
    });
    wpCb.addEventListener('change', () => {
      $('wp-slider-wrap').classList.toggle('hidden', !wpCb.checked);
      recompute();
    });

    ['dev-speicher', 'strompreis', 'adv-einbau', 'adv-msb-z2', 'adv-grundpreis-z2', 'adv-msb-steuerbox', 'adv-nt'].forEach(
      (id) => $(id).addEventListener('input', recompute),
    );
    document.querySelectorAll('input[name="zaehler"]').forEach((r) =>
      r.addEventListener('change', recompute),
    );

    // Perioden-Umschalter (mobile Karten)
    document.querySelectorAll<HTMLButtonElement>('.period-btn').forEach((b) =>
      b.addEventListener('click', () => {
        period = Number(b.dataset.period) as 1 | 5 | 10;
        if (lastResult) renderCards(lastResult);
        updateStickyBar();
      }),
    );

    // Sticky-Bar: Details-Button scrollt sanft zu den Ergebnissen
    $('sticky-details').addEventListener('click', () => {
      const target = $('results');
      if (!target.classList.contains('hidden')) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    // Sticky-Bar ausblenden, sobald die Ergebnisse im Viewport sind
    const observer = new IntersectionObserver(
      (entries) => {
        resultsVisible = entries[0]?.isIntersecting ?? false;
        updateStickyBar();
      },
      { threshold: 0.15 },
    );
    observer.observe($('results'));
  }

  // ---------- Init ----------
  loadData()
    .then(() => {
      bind();
      // Slider-Labels initialisieren
      $('wallbox-km-out').textContent = fmtInt(Number(($('wallbox-km') as HTMLInputElement).value));
      $('wallbox-kwh-out').textContent = fmtInt(Math.round(wallboxKwh(Number(($('wallbox-km') as HTMLInputElement).value))));
      $('wp-kwh-out').textContent = fmtInt(Number(($('wp-kwh') as HTMLInputElement).value));

      const preset = root.dataset.plz;
      if (preset) {
        const entry = plzMap.find((e) => e.plz === preset);
        if (entry) selectPlz(entry);
      }
      recompute();
    })
    .catch((err) => {
      console.error('Daten konnten nicht geladen werden:', err);
      plzHint.textContent = 'Daten werden geladen … bitte einen Moment warten.';
    });
}
