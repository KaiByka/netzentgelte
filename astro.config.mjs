import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

// Geschätzte VNB ohne ausgewertetes Preisblatt tragen noindex, follow -> aus Sitemap ausschließen
const vnbRaw = JSON.parse(readFileSync(new URL('./src/data/vnb-tariffs.json', import.meta.url), 'utf8'));
const estimatedVnbPaths = new Set(
  vnbRaw.filter((v) => v.is_estimated).map((v) => `/netzbetreiber/${v.slug}/`),
);

export default defineConfig({
  site: 'https://netzentgelte-rechner.de',
  output: 'static',
  // Konsistente trailing slashes: jede Seite wird als /pfad/ gebaut
  trailingSlash: 'always',
  integrations: [
    sitemap({
      changefreq: 'weekly',
      // noindex-Seiten dürfen nicht im Sitemap stehen (Google Search Console / AdSense-Hygiene)
      filter: (page) => {
        if (
          page.endsWith('/impressum/') ||
          page.endsWith('/datenschutz/') ||
          page.endsWith('/404/') ||
          page.endsWith('/404')
        ) {
          return false;
        }
        for (const p of estimatedVnbPaths) {
          if (page.endsWith(p)) return false;
        }
        return true;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
