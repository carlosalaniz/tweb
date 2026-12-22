/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {languageNameKey} from '@components/chat/dictation/languageNameKey';
import capitalizeFirstLetter from '@helpers/string/capitalizeFirstLetter';
import {hasDictationVariants} from '@lib/dictation/dictationPreferences';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';
import I18n, {LangPackKey, LocalLangPackString, resolveIntlLocale} from '@lib/langPack';

// * tinyasr's variants that no standard subtag names, by their subtags (in lower case, as written)
const VARIANT_KEYS: {[subtags: string]: LangPackKey} = {
  'levantine': 'SpeechToText.Variant.Levantine',
  'gulf': 'SpeechToText.Variant.Gulf',
  'latin-russian': 'SpeechToText.Variant.LatinRussian',
  'bokmal': 'SpeechToText.Variant.Bokmal',
  'nynorsk': 'SpeechToText.Variant.Nynorsk'
};

// * resolved once per interface language: a menu asks for a name per row, and resolving probes date formatters
let resolvedLocale: [langCode: string, locale: string];
const displayLocale = () => {
  const langCode = I18n.getLastRequestedLangCode() || 'en';
  if(resolvedLocale?.[0] !== langCode) resolvedLocale = [langCode, resolveIntlLocale(langCode)];
  return resolvedLocale[1];
};

/** The browser's name for `code` in `locale`, unless it has none and gives the code back */
const nameIn = (locale: string, type: Intl.DisplayNamesType, code: string) => {
  try {
    const name = new Intl.DisplayNames([locale], {type, fallback: 'none'}).of(code);
    return name && name.toLowerCase() !== code.toLowerCase() ? capitalizeFirstLetter(name, true) : undefined;
  } catch{}
};

const isDisplayLocaleSupported = (locale: string) => {
  try {
    return Intl.DisplayNames.supportedLocalesOf([locale]).length > 0;
  } catch{
    return false;
  }
};

export function getLanguageName(lang: string) {
  const activeLang = I18n.getLastRequestedLangCode() || 'en';
  // The browser's own names go first: an old cached pack does not mark its English stand-ins (`local`). Asked for the
  // language itself, not for `displayLocale()`, so one the browser lacks is named by its pack before its fallback.
  const nativeName = isDisplayLocaleSupported(activeLang) ? nameIn(activeLang, 'language', lang) : undefined;
  if(nativeName) return nativeName;

  const entry: LocalLangPackString | undefined = I18n.strings.get(languageNameKey(lang)); // oxlint-disable-line tweb/no-direct-lang-strings -- dynamic Language.<code> lookup
  const packName = entry?._ === 'langPackString' ? capitalizeFirstLetter(entry.value.trim(), true) : undefined;
  const isTranslated = !entry?.local || activeLang.split('-', 1)[0].toLowerCase() === 'en';
  return (isTranslated && packName) || nameIn(displayLocale(), 'language', lang) || packName || lang;
}

const capital = (subtag: string) => subtag.charAt(0).toUpperCase() + subtag.slice(1).toLowerCase();

/**
 * What tells a variant apart (as Android's DictationController.variantName): a name of its own ("Levantine"), else the
 * names of its script and region where the browser knows each ("Cyrillic", "Egypt"), else its subtags as written. The
 * plain base tag, a variant too (Arabic's ar), is its language's name ("Arabic").
 */
export function getVariantName(tag: string) {
  const subtags = tag.split('-').slice(1);
  if(!subtags.length) return getLanguageName(tag);
  const key = VARIANT_KEYS[subtags.join('-').toLowerCase()];
  if(key) return I18n.format(key, true);

  const named = subtags.map((subtag) => {
    const type: Intl.DisplayNamesType | undefined = /^[a-z]{4}$/i.test(subtag) ? 'script' : /^([a-z]{2}|\d{3})$/i.test(subtag) ? 'region' : undefined;
    return type && nameIn(displayLocale(), type, type === 'script' ? capital(subtag) : subtag.toUpperCase());
  });
  return (named.every(Boolean) ? named : subtags.map(capital)).join(', ');
}

export function getVariantFullName(tag: string) {
  const name = getLanguageName(getBaseLanguage(tag));
  return tag.includes('-') ? `${name} (${getVariantName(tag)})` : name;
}

export function getDictationLanguageName(lang: string) {
  return lang.includes('-') && hasDictationVariants(getBaseLanguage(lang)) ? getVariantFullName(lang) : getLanguageName(lang);
}
