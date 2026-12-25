// @vitest-environment ./src/tests/domEnv.ts
import {getDictationTag, getDictationVariant, setDictationVariant} from '@lib/dictation/dictationPreferences';
import {
  buildTinyAsrCatalog,
  getBaseLanguage,
  getLineId,
  getLineLanguages,
  getTinyAsrBases,
  getTinyAsrHelper,
  getTinyAsrModel,
  getTinyAsrModels,
  getTinyAsrVariants,
  hasTinyAsrModels,
  resolveModelLanguage,
  setTinyAsrCatalog,
  toPackTag
} from '@lib/dictation/tinyasr/catalog';
import {ARABIC, HINDI, NORDIC, SERVER_LIST, SERVER_LIST_V9, SOUTH_SLAVIC, serverEntry as entry, UZBEK} from '@/tests/helpers/tinyAsrServerList';

const server = vi.hoisted(() => ({
  getTranscriptionModels: vi.fn<(version: number, overwrite?: boolean) => Promise<any[]>>()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {appTranscriptionModelsManager: server},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }
}));
const accounts = vi.hoisted(() => ({current: 'a', sessions: new Map<string, object>()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: object) => {
  if(!accounts.sessions.has(accounts.current)) accounts.sessions.set(accounts.current, Object.create(managers));
  return accounts.sessions.get(accounts.current);
}}));

describe('tinyasr catalog from the server\'s list', () => {
  beforeEach(() => setTinyAsrCatalog(SERVER_LIST, 6));

  test('a pack\'s line id is its tags joined, by "+" once a tag has a variant; and back', () => {
    expect(getLineId(['en', 'ru', 'uk'])).toBe('en-ru-uk');
    expect(getLineId(['uz'])).toBe('uz');
    expect(getLineId(UZBEK)).toBe('uz-Latn+uz-Latin-Russian+uz-Cyrl');
    expect(getLineLanguages('en-ru-uk')).toEqual(['en', 'ru', 'uk']);
    expect(getLineLanguages('uz')).toEqual(['uz']);
    expect(getLineLanguages('uz-Latn+uz-Latin-Russian+uz-Cyrl')).toEqual(UZBEK);
    expect(getLineLanguages('zh-Hans+zh-Hant')).toEqual(['zh-Hans', 'zh-Hant']);
  });

  test('the helpers are told apart by their languages', () => {
    expect(getTinyAsrHelper('silero-vad')).toEqual({id: 'silero-vad', documentId: '5456570613139286128', languages: ['silero-vad'], bytes: 1945092, version: 1});
    expect(getTinyAsrHelper('tinylid')).toEqual({id: 'tinylid', documentId: '5197431034030894146', languages: ['tinylid'], bytes: 3873157, version: 5});
    expect(hasTinyAsrModels()).toBe(true);
  });

  test('superseded packs are left out: "id" beside "id-ms", "uz" beside the Uzbek pack with its scripts', () => {
    expect(getTinyAsrModels().map((model) => model.id)).toEqual([
      'en-ru-uk',
      'fr-de',
      'es-it-pt',
      'pl-cs-sk',
      ARABIC.join('+'),
      'zh-Hans+zh-Hant',
      'id-ms',
      UZBEK.join('+'),
      'fa',
      'km',
      'tr-az',
      HINDI.join('+')
    ]);
  });

  test('a pack keeps its document, size and version from the list', () => {
    expect(getTinyAsrModel('ru')).toEqual({
      id: 'en-ru-uk',
      documentId: '5467792662604066006',
      languages: ['en', 'ru', 'uk'],
      bases: ['en', 'ru', 'uk'],
      bytes: 33400924,
      version: 2
    });
  });

  test('every base some pack serves, in the list\'s order', () => {
    expect(getTinyAsrBases()).toEqual([
      'en', 'ru', 'uk', 'fr', 'de', 'es', 'it', 'pt', 'pl', 'cs', 'sk', 'ar', 'zh', 'id', 'ms', 'uz', 'fa', 'km', 'tr', 'az',
      'hi', 'mr', 'ur'
    ]);
  });

  test('a language finds its pack by its exact tag, else by its base', () => {
    expect(getBaseLanguage('pt_BR')).toBe('pt');
    expect(getTinyAsrModel('en-US')?.id).toBe('en-ru-uk');
    expect(getTinyAsrModel('pt-BR')?.id).toBe('es-it-pt');
    expect(getTinyAsrModel('uz')?.id).toBe(UZBEK.join('+'));
    expect(getTinyAsrModel('uz-cyrl')?.id).toBe(UZBEK.join('+'));
    expect(getTinyAsrModel('id')?.id).toBe('id-ms');
    expect(getTinyAsrModel('zh-TW')?.id).toBe('zh-Hans+zh-Hant');
    expect(getTinyAsrModel('ar-SA')?.id).toBe(ARABIC.join('+'));
    expect(getTinyAsrModel('ja')).toBeUndefined();
    expect(getTinyAsrModel('')).toBeUndefined();
  });

  test('a base\'s variants: the usual script first, then the pack\'s order', () => {
    expect(getTinyAsrVariants('uz')).toEqual(UZBEK);
    expect(getTinyAsrVariants('zh')).toEqual(['zh-Hans', 'zh-Hant']);
    expect(getTinyAsrVariants('ar')).toEqual(ARABIC);
    expect(getTinyAsrVariants('en')).toEqual(['en']);
    expect(getTinyAsrVariants('ja')).toEqual([]);
  });

  test('a session takes the first supported language, in the spelling of the pack', () => {
    expect(resolveModelLanguage(UZBEK, ['uz-cyrl'])).toBe('uz-Cyrl');
    expect(resolveModelLanguage(UZBEK, ['uz'])).toBe('uz-Latn');
    expect(resolveModelLanguage(['en', 'ru', 'uk'], ['de', 'uk', 'ru'])).toBe('uk');
    expect(resolveModelLanguage(['en', 'ru', 'uk'], ['de'])).toBe('en');
  });

  test('what the library cannot read is left out; so is an entry without languages', () => {
    const catalog = buildTinyAsrCatalog([
      entry('1', ['silero-vad'], 10, 1),
      entry('2', ['en'], 10, 7),
      entry('3', [], 10, 1),
      entry('4', ['fr'], 10, 6)
    ], 6);
    expect(catalog.models.map((model) => model.id)).toEqual(['fr']);
    expect(catalog.vad?.documentId).toBe('1');
    expect(catalog.lid).toBeUndefined();
  });

  test('tinyasr\'s paragraph model, listed from version 8 on, is no pack', () => {
    const catalog = buildTinyAsrCatalog([
      entry('1', ['silero-vad'], 10, 7),
      entry('5231008886487562768', ['tinypar'], 714848, 8),
      entry('3', ['ko'], 10, 9)
    ], 9);
    expect(catalog.models.map((model) => model.id)).toEqual(['ko']);
    expect(catalog.models.flatMap((model) => model.bases)).toEqual(['ko']);
  });

  test('two entries of one line: the first is the line\'s', () => {
    const catalog = buildTinyAsrCatalog([entry('1', ['fr', 'de'], 10, 1), entry('2', ['fr', 'de'], 20, 2)], 6);
    expect(catalog.models.map((model) => model.documentId)).toEqual(['1']);
  });

  test('a base two packs offer equally goes to the first of them', () => {
    const catalog = buildTinyAsrCatalog([entry('1', ['en', 'ru'], 10, 1), entry('2', ['en', 'fa'], 10, 1)], 6);
    expect(catalog.models.map((model) => model.bases)).toEqual([['en', 'ru'], ['fa']]);
  });

  test('an empty list: no packs, nothing offered', () => {
    setTinyAsrCatalog([], 6);
    expect(getTinyAsrModels()).toEqual([]);
    expect(hasTinyAsrModels()).toBe(false);
    expect(getTinyAsrBases()).toEqual([]);
  });

  test('a list without VAD offers nothing', () => {
    setTinyAsrCatalog(SERVER_LIST.filter((item) => !item.languages.includes('silero-vad')), 6);
    expect(hasTinyAsrModels()).toBe(false);
  });
});

describe('the languages tinyasr 9 added', () => {
  beforeEach(() => {
    localStorage.clear();
    setTinyAsrCatalog(SERVER_LIST_V9, 9);
  });

  it('leaves the paragraph model out of the packs', () => {
    expect(getTinyAsrModel('tinypar')).toBeUndefined();
  });

  it('routes Norwegian by any of its codes to the Nordic pack', () => {
    for(const tag of ['no', 'nb', 'nn', 'nb-NO', 'nn_NO', 'no-NO', 'no-Bokmal', 'no-Nynorsk']) {
      expect(getTinyAsrModel(tag)?.languages, tag).toEqual(NORDIC);
    }

    expect(getBaseLanguage('nb-NO')).toBe('no');
    expect(getTinyAsrVariants('nb')).toEqual(['no-Bokmal', 'no-Nynorsk']);
  });

  it('gives each Norwegian code its variant', () => {
    expect(toPackTag('nb')).toBe('no-Bokmal');
    expect(toPackTag('nn-NO')).toBe('no-Nynorsk');
    expect(getDictationTag('nb')).toBe('no-Bokmal');
    expect(getDictationTag('nn')).toBe('no-Nynorsk');
    expect(getDictationTag('nn-NO')).toBe('no-Nynorsk');
    expect(getDictationTag('no')).toBe('no-Bokmal');
    expect(getDictationVariant('no')).toBe('no-Bokmal');
    expect(resolveModelLanguage(NORDIC, ['nn', 'nb'])).toBe('no-Nynorsk');
    expect(resolveModelLanguage(NORDIC, ['nb'])).toBe('no-Bokmal');
    expect(resolveModelLanguage(NORDIC, ['no'])).toBe('no-Bokmal');
  });

  it('routes Serbian by its script, Cyrillic by default', () => {
    for(const tag of ['sr', 'sr-RS', 'sr-Cyrl', 'sr-Latn', 'sr-Latn-RS']) {
      expect(getTinyAsrModel(tag)?.languages, tag).toEqual(SOUTH_SLAVIC);
    }

    expect(getTinyAsrVariants('sr')).toEqual(['sr-Cyrl', 'sr-Latn']);
    expect(getDictationTag('sr')).toBe('sr-Cyrl');
    expect(getDictationTag('sr-RS')).toBe('sr-Cyrl');
    expect(getDictationTag('sr-Latn')).toBe('sr-Latn');
    expect(getDictationTag('sr-Latn-RS')).toBe('sr-Latn');
    expect(resolveModelLanguage(SOUTH_SLAVIC, ['sr-Latn-RS', 'hr-HR'])).toBe('sr-Latn');
    expect(resolveModelLanguage(SOUTH_SLAVIC, ['hr-HR'])).toBe('hr');
    expect(resolveModelLanguage(SOUTH_SLAVIC, ['sr'])).toBe('sr-Cyrl');
  });

  it('routes the plain languages to their packs', () => {
    expect(getTinyAsrModel('hr-HR')?.languages).toEqual(SOUTH_SLAVIC);
    for(const lang of ['bs', 'sl', 'mk', 'bg']) expect(getTinyAsrModel(lang)?.languages).toEqual(SOUTH_SLAVIC);
    for(const lang of ['nl', 'sv', 'da', 'is', 'af']) expect(getTinyAsrModel(lang)?.languages).toEqual(NORDIC);
    expect(getTinyAsrModel('ko-KR')?.languages).toEqual(['ko']);
    expect(getTinyAsrModel('vi')?.languages).toEqual(['vi']);
    expect(getDictationTag('ko-KR')).toBe('ko');
    expect(getDictationTag('hr')).toBe('hr');
  });

  it('keeps the older routing', () => {
    expect(getDictationTag('zh-Hant-TW')).toBe('zh-Hant');
    expect(getDictationTag('zh-TW')).toBe('zh-Hant');
    expect(getDictationTag('zh-HK')).toBe('zh-Hant');
    expect(getDictationTag('zh-CN')).toBe('zh-Hans');
    expect(getDictationTag('zh')).toBe('zh-Hans');
    expect(resolveModelLanguage(['zh-Hans', 'zh-Hant'], ['zh-TW'])).toBe('zh-Hant');
    setDictationVariant('zh', 'zh-Hans');
    try {
      expect(getDictationTag('zh-TW')).toBe('zh-Hans');
    } finally {
      setDictationVariant('zh', '');
    }
    expect(getDictationTag('uz-UZ')).toBe('uz-Latn');
    expect(getDictationTag('ar-EG')).toBe('ar-EG');
  });
});

describe('the server\'s list of speech models', () => {
  const HOUR = 3600e3;
  const MINUTE = 60e3;
  const STORAGE_KEY = 'tweb-tinyasr-catalog';

  const asServerModels = (entries = SERVER_LIST) => entries.map((item) => ({
    document: {_: 'document', id: item.documentId, size: item.bytes},
    languages: item.languages,
    version: item.version
  }));

  async function load() {
    vi.resetModules();
    const serverCatalog = await import('@lib/dictation/tinyasr/serverCatalog');
    const catalog = await import('@lib/dictation/tinyasr/catalog');
    return {...serverCatalog, ...catalog};
  }

  const keep = (checkedAt: number, entries = SERVER_LIST, version = 9) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({version, checkedAt, entries}));
  };

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']});
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    localStorage.clear();
    server.getTranscriptionModels.mockReset().mockResolvedValue(asServerModels());
    accounts.current = 'a';
    accounts.sessions.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('never kept: the first need asks for it with the library\'s version, waits for it, and keeps it', async() => {
    const catalog = await load();
    expect(catalog.getTinyAsrModels()).toEqual([]);
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(server.getTranscriptionModels).toHaveBeenCalledWith(9, true);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    expect(catalog.getTinyAsrModel('ru')?.documentId).toBe('5467792662604066006');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({version: 9, checkedAt: Date.now(), entries: SERVER_LIST});
  });

  test('a kept list is there for the synchronous getters from the start, without a request', async() => {
    keep(Date.now() - HOUR);
    const catalog = await load();
    expect(catalog.getTinyAsrModel('fr')?.id).toBe('fr-de');
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
  });

  test('a list with models is kept a day', async() => {
    keep(Date.now() - 24 * HOUR + MINUTE);
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
  });

  test('an empty list is kept an hour, and offers nothing meanwhile', async() => {
    keep(Date.now() - HOUR + MINUTE, []);
    const catalog = await load();
    expect(catalog.hasTinyAsrModels()).toBe(false);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('forced (the settings opening): asked for whatever the list\'s age, but not twice within a minute', async() => {
    keep(Date.now());
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + MINUTE - 1);
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
  });

  test('the first list asked for in an account the tab left: the account it switched to asks for its own at once', async() => {
    server.getTranscriptionModels.mockReturnValueOnce(new Promise(() => {}));
    const catalog = await load();
    catalog.refreshTinyAsrCatalog();
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    accounts.current = 'b';
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('callers while it is on its way share the request', async() => {
    let answer!: (models: any[]) => void;
    server.getTranscriptionModels.mockImplementation(() => new Promise((resolve) => answer = resolve));
    const catalog = await load();
    const first = catalog.refreshTinyAsrCatalog({force: true});
    const second = catalog.refreshTinyAsrCatalog({force: true});
    const third = catalog.refreshTinyAsrCatalog();
    answer(asServerModels());
    await Promise.all([first, second, third]);
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('a failed request keeps the list there was, and its age: it is asked for again a minute later', async() => {
    const checkedAt = Date.now() - 25 * HOUR;
    keep(checkedAt);
    server.getTranscriptionModels.mockRejectedValue({type: 'INTERNAL'});
    const catalog = await load();
    await expect(catalog.refreshTinyAsrCatalog()).resolves.toBeUndefined();
    expect(catalog.getTinyAsrModel('fr')?.id).toBe('fr-de');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).checkedAt).toBe(checkedAt);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
  });

  test('an answer that cannot be kept on the disk (a full quota) stays the list for this tab', async() => {
    const catalog = await load();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      await catalog.whenTinyAsrCatalogReady();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(catalog.hasTinyAsrModels()).toBe(true);
      expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
      expect(catalog.getTinyAsrModel('ru')?.documentId).toBe('5467792662604066006');
      await catalog.refreshTinyAsrCatalog();
      expect(catalog.hasTinyAsrModels()).toBe(true);
      expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    } finally {
      setItem.mockRestore();
    }
  });

  test('a newer list another tab kept on the disk wins over this tab\'s answer', async() => {
    const catalog = await load();
    await catalog.whenTinyAsrCatalogReady();
    vi.advanceTimersByTime(HOUR);
    keep(Date.now(), []);
    await catalog.refreshTinyAsrCatalog();
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('a list another version\'s tab kept on the disk later serves only until this version\'s comes, never over it', async() => {
    const catalog = await load();
    await catalog.whenTinyAsrCatalogReady();
    vi.advanceTimersByTime(HOUR);
    keep(Date.now(), SERVER_LIST.filter((item) => !item.languages.includes('ru')), 8);
    expect(catalog.getCurrentTinyAsrDocument(catalog.getTinyAsrModel('ru')!.id)).toBe('5467792662604066006');
  });

  test('a successful empty answer replaces the list: the on-device features are offered no more', async() => {
    keep(Date.now() - 25 * HOUR);
    server.getTranscriptionModels.mockResolvedValue([]);
    const catalog = await load();
    expect(catalog.hasTinyAsrModels()).toBe(true);
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    await catalog.refreshTinyAsrCatalog();
    expect(catalog.hasTinyAsrModels()).toBe(false);
    expect(catalog.getTinyAsrModels()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  test('the same list again changes nothing for the listeners', async() => {
    keep(Date.now() - 25 * HOUR);
    const catalog = await load();
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
  });

  test('a list asked for with another library version is due at once', async() => {
    keep(Date.now(), SERVER_LIST, 6);
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledWith(9, true);
  });

  test('an older version\'s empty list is not known while this version\'s is asked for: it never sends to the server', async() => {
    keep(Date.now(), [], 6);
    let answer!: (models: any[]) => void;
    server.getTranscriptionModels.mockImplementation(() => new Promise((resolve) => answer = resolve));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(false);
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    let ready = false;
    catalog.whenTinyAsrCatalogReady().then(() => ready = true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(false);
    answer(asServerModels());
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    expect(changed).toHaveBeenCalled();
  });

  test('an older version\'s list with models still serves while this version\'s is asked for', async() => {
    keep(Date.now(), SERVER_LIST, 6);
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.isTinyAsrCatalogPending()).toBe(false);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    await catalog.whenTinyAsrCatalogReady();
  });

  test('an older version\'s list with entries but no usable pack and VAD is not known: never the cloud meanwhile', async() => {
    keep(Date.now(), SERVER_LIST.filter((item) => !item.languages.includes('silero-vad')), 6);
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(false);
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('this version\'s empty list is known: nothing on the device', async() => {
    keep(Date.now(), [], 9);
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('never kept and no answer: the first need waits 20 s at most', async() => {
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    let ready = false;
    catalog.whenTinyAsrCatalogReady().then(() => ready = true);
    await vi.advanceTimersByTimeAsync(20e3 - 1);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });
});
