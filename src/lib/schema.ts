/**
 * Gemeinsame JSON-LD-Konstanten für alle Seiten:
 * Publisher-Organization, Datenstand (ISO) und Article-Helfer für Ratgeber.
 */

export const SITE_URL = 'https://netzentgelte-rechner.de';

/** Redaktionsstand aller Inhalte */
export const DATA_UPDATED_ISO = '2026-12-31';

/** Ersterscheinungsdatum der Website / erste Ratgeber */
export const DATE_PUBLISHED_ISO = '2025-12-09';

/** Erscheinungsdatum der Ratgeber-Runde Dez 2026 */
export const DATE_PUBLISHED_GUIDES_2026_ISO = '2026-12-29';

/** Erscheinungsdatum der erweiterten Ratgeber & Datenstudie */
export const DATE_PUBLISHED_GUIDES_DEC31_ISO = '2026-12-31';

export const PUBLISHER_LD = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Netzentgelte-Rechner.de',
  url: `${SITE_URL}/`,
  logo: {
    '@type': 'ImageObject',
    url: `${SITE_URL}/og-image.png`,
  },
} as const;

export interface ArticleLdInput {
  headline: string;
  description: string;
  url: string;
  datePublished?: string;
  dateModified?: string;
}

/** Vollständiges Article-Schema für Ratgeber (GEO/AI Overviews). */
export function articleLd({
  headline,
  description,
  url,
  datePublished = DATE_PUBLISHED_ISO,
  dateModified = DATA_UPDATED_ISO,
}: ArticleLdInput): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline,
    description,
    url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    image: [`${SITE_URL}/og-image.png`],
    author: { '@type': 'Organization', name: 'Redaktion Netzentgelte-Rechner.de', url: `${SITE_URL}/ueber-uns/` },
    publisher: PUBLISHER_LD,
    datePublished,
    dateModified,
    inLanguage: 'de-DE',
  };
}

/** BreadcrumbList-Helfer. */
export function breadcrumbLd(
  items: Array<{ name: string; path: string }>,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: `${SITE_URL}${it.path}`,
    })),
  };
}
