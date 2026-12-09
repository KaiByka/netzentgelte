const UMLAUT: Record<string, string> = {
  ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss',
};

export function slugify(input: string): string {
  return input
    .split('')
    .map((c) => UMLAUT[c] ?? c)
    .join('')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function plzSlug(plz: string, city: string): string {
  return `${plz}-${slugify(city)}`;
}
