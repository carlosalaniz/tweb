import {vi} from 'vitest';
import type {LangPackDifference, LangPackString} from '@layer';
import commonStateStorage from '@lib/commonStateStorage';
import I18n, {type LangPackKey} from '@lib/langPack';
import lang from '@/lang';

export function makeLangPackString(key: LangPackKey | (string & {}), value: string, local?: true): LangPackString {
  return (local ?
    {_: 'langPackString', key, value, local} :
    {_: 'langPackString', key, value}) as LangPackString;
}

export async function applyCachedLangPack({langCode, strings, rtl}: {
  langCode: string,
  strings: LangPackString[],
  rtl?: boolean
}) {
  const spy = vi.spyOn(commonStateStorage, 'get').mockResolvedValueOnce({
    _: 'langPackDifference',
    lang_code: langCode,
    rtl,
    from_version: 0,
    version: 1,
    strings
  } as LangPackDifference as any);
  try {
    return await I18n.getCacheLangPackAndApply();
  } finally {
    spy.mockRestore();
  }
}

export function applyLocalLangPack() {
  I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
}

/** The app's own English strings put where `i18n` reads them, and nothing else a pack's apply does. */
export function installLocalStrings() {
  for(const string of I18n.formatLocalStrings(lang)) {
    I18n.strings.set(string.key as LangPackKey, string);
  }
}
