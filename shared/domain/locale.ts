import { objectValues, type ObjectValues } from '#shared/types';

export const LOCALE = { DE: 'de', EN: 'en' } as const;
export type Locale = ObjectValues<typeof LOCALE>;

export const DEFAULT_LOCALE: Locale = LOCALE.DE;

export function isLocale(value: unknown): value is Locale {
  return (objectValues(LOCALE) as string[]).includes(value as string);
}

/**
 * Best supported locale for an `Accept-Language` header: q-values (default 1, `q=0` excluded),
 * sorted by q, then by order; primary subtag, case-insensitive; `*` and unsupported tags ignored.
 */
export function bestLocale(acceptLanguage: string | undefined, supported: readonly Locale[] = objectValues(LOCALE)): Locale | null {
  if (!acceptLanguage) {
    return null;
  }
  const entries = acceptLanguage.split(',').map((part, order) => {
    const [tag = '', ...params] = part.trim().split(';').map(s => s.trim());
    const qParam = params.find(p => /^q=/i.test(p));
    const q = qParam === undefined ? 1 : Number(qParam.slice(2));
    return { primary: tag.toLowerCase().split('-')[0] ?? '', q, order };
  });
  const best = entries
    .filter(e => e.q > 0 && Number.isFinite(e.q) && (supported as readonly string[]).includes(e.primary))
    .sort((a, b) => b.q - a.q || a.order - b.order)[0];
  return best ? (best.primary as Locale) : null;
}
