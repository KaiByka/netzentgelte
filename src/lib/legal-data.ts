// Zentrale Kontaktdaten des Betreibers (Impressum § 5 DDG + Datenschutzerklärung Art. 13 DSGVO).
// Werden Base64-kodiert in data-* Attributen ausgegeben (kein Klartext im HTML-Quelltext).
export const LEGAL_CONTACT = {
  name: 'Ivo Pavlesic',
  street: 'Vukoder 50',
  city: 'Karlovac',
  email: 'kontakt@netzentgelte-rechner.de',
} as const;

export const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');

/** Inline-Decoder-Snippet: dekodiert data-* Base64-Werte per textContent (XSS-sicher). */
export const LEGAL_DECODE_SCRIPT = `(function () {
  document.querySelectorAll('[data-legal-contact]').forEach(function (el) {
    function dec(v) {
      try { return decodeURIComponent(escape(atob(v))); } catch (e) { try { return atob(v); } catch (e2) { return ''; } }
    }
    var name = dec(el.dataset.name || '');
    var street = dec(el.dataset.street || '');
    var city = dec(el.dataset.city || '');
    var email = dec(el.dataset.email || '');
    el.querySelectorAll('[data-field="name"]').forEach(function (n) { n.textContent = name; });
    el.querySelectorAll('[data-field="street"]').forEach(function (n) { n.textContent = street; });
    el.querySelectorAll('[data-field="city"]').forEach(function (n) { n.textContent = city; });
    var em = el.querySelector('[data-field="email"]');
    if (em && email) {
      var a = document.createElement('a');
      a.href = 'mailto:' + email;
      a.textContent = email;
      a.className = 'font-semibold text-ink';
      em.textContent = '';
      em.appendChild(a);
    }
  });
})();`;
