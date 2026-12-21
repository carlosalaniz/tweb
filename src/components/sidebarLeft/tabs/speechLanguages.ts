import {getBases} from '@lib/dictation/tinyasr/catalog';
import I18n from '@lib/langPack';
import {getCountryEmoji} from '@vendor/emoji';

// The speech packs use these countries rather than CLDR's likely region.
const FLAG_REGIONS: Record<string, string> = {ar: 'SA', pt: 'PT', ku: 'IQ', nan: 'TW', sw: 'KE'};

export function speechLanguageFlag(tag: string) {
  const [language, ...parts] = tag.toLowerCase().split(/[-_]/);
  for(const part of parts) {
    if(/^[a-z]{2}$/.test(part)) return getCountryEmoji(part.toUpperCase());
    if(part === 'gulf') return getCountryEmoji('AE');
    if(part === 'levantine') return getCountryEmoji('LB');
  }
  if(!/^[a-z]{2,3}$/.test(language) || language === 'und') return;
  try {
    const region = FLAG_REGIONS[language] || new Intl.Locale(language).maximize().region;
    if(region) return getCountryEmoji(region);
  } catch{}
}

// The Keyboard Map API exposes the active layout's key labels, not its locale or a list of installed keyboards.
export async function speechKeyboardLanguage() {
  const {keyboard} = navigator as Navigator & {keyboard?: {getLayoutMap(): Promise<ReadonlyMap<string, string>>}};
  try {
    const map = await keyboard?.getLayoutMap();
    if(!map) return;
    const keys = [...map.values()].join('').toLowerCase();
    if(keys.includes('ї')) return 'uk';
    if(keys.includes('ў')) return 'be';
    if(keys.includes('қ') && keys.includes('ң')) return 'kk';
    if(keys.includes('ы') && keys.includes('ъ')) return 'ru';
    if(keys.includes('ی') && keys.includes('پ')) return 'fa';
    if(keys.includes('ض') && keys.includes('ي')) return 'ar';
    if(keys.includes('ñ')) return 'es';
    if(keys.includes('ğ') && keys.includes('ı')) return 'tr';
    if(keys.includes('ß')) return 'de';
    if(map.get('KeyQ') === 'a' && map.get('KeyA') === 'q') return 'fr';
    if(/\p{Script=Greek}/u.test(keys)) return 'el';
    if(/\p{Script=Hebrew}/u.test(keys)) return 'he';
    if(/\p{Script=Armenian}/u.test(keys)) return 'hy';
    if(/\p{Script=Georgian}/u.test(keys)) return 'ka';
    if(/\p{Script=Thai}/u.test(keys)) return 'th';
  } catch{}
}

function phoneLanguages(country?: string): string[] {
  const iso = country?.toUpperCase();
  if(!iso || iso === 'FT' || iso === 'ZZ') return [];
  // Android considers all countries sharing a calling code. Web K splits the +1 territories by area code.
  if(iso === 'RU' || iso === 'KZ') return ['ru', 'kk'];
  const codes = I18n.countriesList.find((entry) => entry.iso2 === iso)?.country_codes;
  if(codes?.some((code) => code.country_code.startsWith('1'))) return ['en', 'es'];
  try {
    return [new Intl.Locale(`und-${iso}`).maximize().language];
  } catch{
    return [];
  }
}

export function orderSpeechLanguages(bases: string[], country: string | undefined, locales: string[], keyboard?: string) {
  const preferred = getBases([
    ...phoneLanguages(country),
    ...locales,
    ...(keyboard ? [keyboard] : [])
  ]);
  const remaining = new Set(bases);
  return [...preferred.filter((base) => remaining.delete(base)), ...remaining];
}
