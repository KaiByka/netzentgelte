import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://netzentgelte-rechner.de',
  output: 'static',
  // Konsistente trailing slashes: jede Seite wird als /pfad/ gebaut (vermeidet
  // doppelte URLs ohne/mit Slash in der GSC)
  trailingSlash: 'always',
  integrations: [
    sitemap({
      changefreq: 'weekly',
      // noindex-stranice ne smiju biti u sitemapu (Google Search Console upozorenje)
      filter: (page) =>
        !page.endsWith('/impressum/') &&
        !page.endsWith('/datenschutz/') &&
        !page.endsWith('/404/') &&
        !page.endsWith('/404'),
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
