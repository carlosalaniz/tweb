// @vitest-environment ./src/tests/domEnv.ts
import I18n, {LangPackKey, resolveIntlLocale} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {stubLangPackManagers} from '@/tests/helpers/langPackManagers';
import type {LangPackDifference} from '@layer';

// Chromium 149: no date data at all (falls back to the browser's language), or the language claimed with root data
const NO_DATA = new Set(['ckb', 'ku', 'ky', 'ps', 'si']);
const ROOT_DATA = new Set(['kk', 'pa', 'uz']);
const RealDateTimeFormat = Intl.DateTimeFormat;
const baseOf = (locale: string) => locale.split('-')[0];

function likeChromium() {
  const DateTimeFormat = function(locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    const locale = ([] as string[]).concat(locales ?? []).map(String)[0];
    if(locale && NO_DATA.has(baseOf(locale))) {
      return new RealDateTimeFormat('en-US', options);
    }

    if(locale && ROOT_DATA.has(baseOf(locale))) {
      return {format: () => 'M05', resolvedOptions: () => ({locale: baseOf(locale)})};
    }

    return new RealDateTimeFormat(locales, options);
  } as any as typeof Intl.DateTimeFormat;
  DateTimeFormat.supportedLocalesOf = (locales: string | string[]) => {
    return RealDateTimeFormat.supportedLocalesOf(locales).filter((locale) => !NO_DATA.has(baseOf(locale)));
  };
  Intl.DateTimeFormat = DateTimeFormat;
}

const previousManagers = rootScope.managers;
afterEach(() => {
  Intl.DateTimeFormat = RealDateTimeFormat;
  rootScope.managers = previousManagers;
  vi.restoreAllMocks();
});

describe('the locale dates are formatted in', () => {
  test('is the language itself where the browser has its dates', () => {
    for(const langCode of ['ky', 'si', 'pa', 'ku', 'ru', 'en', 'fa', 'ar']) {
      expect(resolveIntlLocale(langCode)).toBe(langCode);
    }
  });

  test('writes Pashto and Sorani dates in 0-9, Pashto in the Gregorian calendar, as their packs write numbers', () => {
    expect(resolveIntlLocale('ps')).toBe('ps-u-ca-gregory-nu-latn');
    expect(resolveIntlLocale('ckb')).toBe('ckb-u-nu-latn');

    const date = new Date(2024, 4, 31, 15, 4);
    const options: Intl.DateTimeFormatOptions = {day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'};
    for(const langCode of ['ps', 'ckb']) {
      const text = new Intl.DateTimeFormat(resolveIntlLocale(langCode), options).format(date);
      expect(text).toMatch(/2024/);
      expect(text).toMatch(/31/);
      expect(text).toMatch(/15:04|03:04/);
      expect(text).not.toMatch(/[٠-٩۰-۹]/);
    }
  });

  test('is a language its readers also read where the browser has none, or only its root data', () => {
    likeChromium();
    expect(resolveIntlLocale('ky')).toBe('ru');
    expect(resolveIntlLocale('kk')).toBe('ru');
    expect(resolveIntlLocale('uz')).toBe('ru');
    expect(resolveIntlLocale('pa')).toBe('en-IN');
    expect(resolveIntlLocale('ps')).toBe('fa-AF-u-ca-gregory-nu-latn');
    expect(resolveIntlLocale('ckb')).toBe('ar-IQ-u-nu-latn');
    expect(resolveIntlLocale('ku')).toBe('tr');
    expect(resolveIntlLocale('si')).toBe('en-GB');
    expect(resolveIntlLocale('de')).toBe('de');
    expect(resolveIntlLocale('zh-hant')).toBe('zh-hant');
  });

  test('stays the language when nothing better is known', () => {
    likeChromium();
    NO_DATA.add('xx');
    try {
      expect(resolveIntlLocale('xx')).toBe('xx');
    } finally {
      NO_DATA.delete('xx');
    }
  });

  test('a pack in Chromium shows its fallback\'s dates, Gregorian, in the chosen hour cycle and keeps its plurals', async() => {
    likeChromium();
    const KEY = 'Test.IntlLocale' as LangPackKey;
    const pack: LangPackDifference = {
      _: 'langPackDifference',
      lang_code: 'ky',
      from_version: 0,
      version: 1,
      strings: [{_: 'langPackStringPluralized', key: KEY, one_value: 'one', other_value: 'other'}]
    };
    stubLangPackManagers(async() => pack);

    I18n.setTimeFormat('h12', false);
    await I18n.getLangPackAndApply('ky');

    const date = new Date(2024, 4, 31, 20, 0);
    expect(I18n.getDateTimeFormat({day: 'numeric', month: 'long'}).format(date)).toBe('31 мая');
    expect(I18n.getDateTimeFormat({hour: '2-digit', minute: '2-digit'}).resolvedOptions().hour12).toBe(true);
    // * 21 is "one" in Russian, "other" in Kyrgyz
    expect(I18n.format(KEY, true, [21])).toBe('other');

    pack.lang_code = 'ps';
    I18n.setTimeFormat('h23', false);
    await I18n.getLangPackAndApply('ps');
    const resolved = I18n.getDateTimeFormat({month: 'long'}).resolvedOptions();
    expect(resolved.calendar).toBe('gregory');
    expect(resolved.numberingSystem).toBe('latn');
    expect(I18n.getDateTimeFormat({hour: '2-digit'}).resolvedOptions().hour12).toBe(false);
  });
});
