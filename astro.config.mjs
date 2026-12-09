import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://netzentgelte-rechner.de',
  output: 'static',
  integrations: [
    sitemap({
      changefreq: 'weekly',
      // noindex-stranice ne smiju biti u sitemapu (Google Search Console upozorenje)
      filter: (page) => !page.endsWith('/impressum/'),
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
