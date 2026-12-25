/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {LangPackKey} from '@lib/langPack';

export const languageNameKey = (lang: string) => `Language.${lang}` as LangPackKey;
