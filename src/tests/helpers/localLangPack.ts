import commonStateStorage from '@lib/commonStateStorage';
import I18n, {type LangPackKey, type LocalLangPackString} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import lang from '@/lang';
import type {LangPackDifference, LangPackString} from '@layer';

export function applyLocalLangPack() {
  I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
}

/** The app's own English strings put where `i18n` reads them, and nothing else a pack's apply does. */
export function installLocalStrings() {
  for(const string of I18n.formatLocalStrings(lang)) {
    I18n.strings.set(string.key as LangPackKey, string);
  }
}

export function makeLangPackString(key: LangPackKey | (string & {}), value: string, local?: true): LangPackString {
  return (local ?
    {_: 'langPackString', key, value, local} :
    {_: 'langPackString', key, value}) as LangPackString;
}

export type LocalLangPackEntries = Record<
  string,
  string | Partial<Omit<LangPackString.langPackStringPluralized, '_' | 'key'>>
>;

export type CachedLangPackOptions = {
  rtl?: boolean,
  localEntries?: LocalLangPackEntries
};

export function makeCachedLangPack(
  langCode: string,
  entries: LocalLangPackEntries | LangPackString[],
  options?: CachedLangPackOptions
): LangPackDifference {
  const strings = Array.isArray(entries) ? [...entries] : I18n.formatLocalStrings(entries);
  if(options?.localEntries) {
    const localStrings = I18n.formatLocalStrings(options.localEntries);
    for(const string of localStrings) {
      (string as LocalLangPackString).local = true;
    }
    strings.push(...localStrings);
  }

  return {
    _: 'langPackDifference',
    lang_code: langCode,
    rtl: options?.rtl,
    from_version: 0,
    version: 1,
    strings
  };
}

export async function applyCachedLangPack(
  langCode: string,
  entries: LocalLangPackEntries | LangPackString[],
  options?: CachedLangPackOptions
) {
  const dispatch = vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  const get = vi.spyOn(commonStateStorage, 'get').mockResolvedValueOnce(
    makeCachedLangPack(langCode, entries, options) as any
  );
  try {
    return await I18n.getCacheLangPackAndApply();
  } finally {
    dispatch.mockRestore();
    get.mockRestore();
  }
}
