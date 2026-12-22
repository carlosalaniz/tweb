// @vitest-environment ./src/tests/domEnv.ts
import {getDictationLanguageName, getLanguageName, getVariantFullName} from '@components/chat/dictation/languageNames';
import rootScope from '@lib/rootScope';
import {applyCachedLangPack, makeLangPackString} from '@/tests/helpers/localLangPack';

vi.mock('@lib/dictation/tinyasr', async() => {
  const {makeTinyAsrVariants} = await import('@/tests/helpers/tinyAsrVariants');
  const models = [
    {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk']},
    {id: 'uz', languages: ['en', 'uz-Latn', 'uz-Cyrl'], bases: ['uz']}
  ];
  return {
    getTinyAsrBases: () => models.flatMap((model) => model.bases),
    getTinyAsrVariants: makeTinyAsrVariants(() => models)
  };
});

describe('dictation languageNames', () => {
  const originalDisplayNames = Intl.DisplayNames;

  function stubDisplayNames(handlers: {
    supportedLocalesOf: (locales: string | string[]) => string[],
    construct?: (locales: string | string[], options: Intl.DisplayNamesOptions) => void,
    of?: (locales: string | string[], options: Intl.DisplayNamesOptions, code: string) => string | undefined
  }) {
    class StubDisplayNames {
      private locales: string | string[];
      private options: Intl.DisplayNamesOptions;

      static supportedLocalesOf(locales: string | string[]) {
        return handlers.supportedLocalesOf(locales);
      }

      constructor(locales: string | string[], options: Intl.DisplayNamesOptions) {
        handlers.construct?.(locales, options);
        this.locales = locales;
        this.options = options;
      }

      of(code: string) {
        if(handlers.of) return handlers.of(this.locales, this.options, code);
        return new originalDisplayNames(this.locales, this.options).of(code);
      }
    }

    Object.defineProperty(Intl, 'DisplayNames', {value: StubDisplayNames, configurable: true, writable: true});
  }

  beforeEach(() => {
    vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  });

  afterEach(async() => {
    Object.defineProperty(Intl, 'DisplayNames', {value: originalDisplayNames, configurable: true, writable: true});
    await applyCachedLangPack({langCode: 'en', strings: []});
    vi.restoreAllMocks();
  });

  test('prefers native Intl.DisplayNames over legacy cached packs without .local markers', async() => {
    await applyCachedLangPack({
      langCode: 'de',
      strings: [
        makeLangPackString('Language.cy', 'Welsh'),
        makeLangPackString('Language.en', 'Englisch')
      ]
    });

    expect(getLanguageName('cy')).toBe('Walisisch');
    expect(getLanguageName('en')).toBe('Englisch');
    expect(getDictationLanguageName('en-US')).toBe(new originalDisplayNames(['de'], {type: 'language', fallback: 'none'}).of('en-US'));
    expect(getDictationLanguageName('en-US')).not.toBe('Englisch');
  });

  test('uses translated pack entries over browser fallback for Chromium-unsupported locales and skips .local fallbacks', async() => {
    const unsupported = new Set(['ckb', 'ps', 'si', 'ky']);
    stubDisplayNames({
      supportedLocalesOf: (locales) => {
        const list = Array.isArray(locales) ? locales : [locales];
        return list.filter((locale) => !unsupported.has(locale));
      },
      // Simulate Chromium falling back to the browser's English locale for unsupported UI languages.
      of: (_locales, options, code) => new originalDisplayNames(['en'], options).of(code)
    });

    await applyCachedLangPack({
      langCode: 'ckb',
      strings: [
        makeLangPackString('Language.uk', 'ئۆکرانی'),
        makeLangPackString('Language.fr', 'فەرەنسی'),
        makeLangPackString('Language.uz', 'ئۆزبەکی'),
        makeLangPackString('Language.cy', 'Bundled Welsh', true),
        {_: 'langPackStringDeleted', key: 'Language.de'},
        makeLangPackString('Language.ja', '   ')
      ]
    });

    expect(getLanguageName('uk')).toBe('ئۆکرانی');
    expect(getDictationLanguageName('fr')).toBe('فەرەنسی');
    expect(getVariantFullName('uz-Cyrl')).toBe('ئۆزبەکی (Cyrillic)');
    expect(getDictationLanguageName('uz-Cyrl')).toBe('ئۆزبەکی (Cyrillic)');
    expect(getLanguageName('cy')).toBe('Welsh');
    expect(getLanguageName('de')).toBe('German');
    expect(getLanguageName('ja')).toBe('Japanese');
    expect(getDictationLanguageName('en-US')).toBe('American English');

    await applyCachedLangPack({langCode: 'ps', strings: [makeLangPackString('Language.en', 'انګلیسي')]});
    expect(getLanguageName('en')).toBe('انګلیسي');

    await applyCachedLangPack({langCode: 'si', strings: [makeLangPackString('Language.ja', 'ජපන්')]});
    expect(getDictationLanguageName('ja')).toBe('ජපන්');

    // Lowercase pack entries are capitalized consistently with Intl.DisplayNames.
    await applyCachedLangPack({langCode: 'ky', strings: [makeLangPackString('Language.uk', 'украинче')]});
    expect(getLanguageName('uk')).toBe('Украинче');
  });

  test('uses translated pack entries for Chromium root-ICU locales where of() returns undefined or echoes the code', async() => {
    stubDisplayNames({
      supportedLocalesOf: (locales) => Array.isArray(locales) ? locales : [locales],
      of: (locales, _options, code) => {
        const locale = Array.isArray(locales) ? locales[0] : locales;
        return locale === 'kk' ? code : undefined;
      }
    });

    await applyCachedLangPack({
      langCode: 'pa',
      strings: [
        makeLangPackString('Language.uk', 'ਯੂਕਰੇਨੀ'),
        makeLangPackString('Language.cy', 'Welsh', true)
      ]
    });

    expect(getLanguageName('uk')).toBe('ਯੂਕਰੇਨੀ');
    expect(getLanguageName('cy')).toBe('Welsh');
    expect(getLanguageName('zzz')).toBe('zzz');

    await applyCachedLangPack({
      langCode: 'kk',
      strings: [
        makeLangPackString('Language.fr', 'француз тілі'),
        makeLangPackString('Language.cy', 'Welsh', true)
      ]
    });

    expect(getLanguageName('fr')).toBe('Француз тілі');
    expect(getLanguageName('cy')).toBe('Welsh');
  });

  test('formats regional subtags and falls back cleanly when Intl.DisplayNames throws or is unavailable', async() => {
    await applyCachedLangPack({
      langCode: 'en',
      strings: [makeLangPackString('Language.en', 'English', true)]
    });
    expect(getLanguageName('en-US')).toBe('American English');
    expect(getDictationLanguageName('en-US')).toBe('American English');

    await applyCachedLangPack({
      langCode: 'de',
      strings: [
        makeLangPackString('Language.en', 'Englisch'),
        makeLangPackString('Language.cy', 'Welsh', true)
      ]
    });

    stubDisplayNames({
      supportedLocalesOf: () => {
        throw new RangeError('unsupported');
      },
      construct: () => {
        throw new RangeError('unsupported');
      }
    });

    expect(getLanguageName('en')).toBe('Englisch');
    expect(getLanguageName('cy')).toBe('Welsh');
    expect(getLanguageName('en-US')).toBe('en-US');
    expect(getLanguageName('zzz')).toBe('zzz');

    Object.defineProperty(Intl, 'DisplayNames', {value: undefined, configurable: true, writable: true});
    expect(getLanguageName('en')).toBe('Englisch');
    expect(getLanguageName('cy')).toBe('Welsh');
    expect(getLanguageName('en-US')).toBe('en-US');
    expect(getLanguageName('zzz')).toBe('zzz');

    await applyCachedLangPack({
      langCode: 'en',
      strings: [makeLangPackString('Language.en', 'English', true)]
    });
    expect(getLanguageName('en')).toBe('English');
  });
});
