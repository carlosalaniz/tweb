// @vitest-environment ./src/tests/domEnv.ts
import {vi, describe, test, expect, beforeEach} from 'vitest';

type MockModel = {id: string, languages: string[], bases: string[], bytes?: number};

const tinyasr = vi.hoisted(() => {
  const state = {
    models: [] as MockModel[],
    bases: [] as string[],
    last: '' as string | undefined,
    installed: [] as string[],
    variants: (_base: string): string[] => []
  };
  return {
    state,
    getInstalledTinyAsrModels: async() => state.installed,
    getLastSpokenLanguage: () => state.last,
    getTinyAsrBases: () => state.bases,
    getTinyAsrModel: (lang: string) => state.models.find((model) => model.bases.includes(lang.split('-')[0].toLowerCase())),
    getTinyAsrModels: () => state.models,
    getTinyAsrVariants: (base: string) => state.variants(base),
    isTinyAsrSupported: () => true,
    hasTinyAsrModels: () => true,
    startTinyAsr: vi.fn()
  };
});

vi.mock('@lib/dictation/tinyasr', () => tinyasr);
vi.mock('@lib/dictation/dictationLanguages', () => ({
  getDictationCandidates: () => ['en'],
  getInstalledBases: (installed: string[]) => installed
}));
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: () => true,
  isOnDeviceSpeechAvailable: () => true,
  canOnDeviceSpeechBeAvailable: () => true,
  isTinyAsrCatalogPending: () => false,
  canAutoDownloadSpeechModels: () => true,
  onSpeechToTextAvailabilityChange: () => () => {}
}));
vi.mock('@lib/dictation/speechRecognition', () => ({startSpeechRecognition: vi.fn()}));
vi.mock('@components/buttonMenu', () => ({isButtonMenuItemDisabled: () => false, default: async() => document.createElement('div')}));
vi.mock('@components/chat/dictation/enhance/control', () => ({default: vi.fn()}));
vi.mock('@components/toast', async() => (await import('@/tests/mocks/toast')).createToastMock());

import {planAutomaticDictation} from '@lib/dictation/dictationEngine';
import {planLiveText} from '@components/chat/dictation/liveText';

describe('planAutomaticDictation', () => {
  beforeEach(() => {
    localStorage.clear();
    tinyasr.state.models = [
      {id: 'zh', languages: ['zh-Hans', 'zh-Hant'], bases: ['zh']},
      {id: 'en', languages: ['en'], bases: ['en']},
      {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk']}
    ];
    tinyasr.state.bases = ['zh', 'en'];
    tinyasr.state.variants = (base) => base === 'zh' ? ['zh-Hans', 'zh-Hant'] : [];
    tinyasr.state.last = '';
    tinyasr.state.installed = ['zh', 'en'];
  });

  describe('the language last heard', () => {
    test('starts in the person\'s own script of it', async() => {
      tinyasr.state.last = 'zh';
      const plan = (await planAutomaticDictation(['en-US', 'zh-Hant-TW']))!;
      expect(plan).toMatchObject({engine: 'tinyasr', lang: 'zh-Hant'});
      expect(plan.engine === 'tinyasr' && plan.languages[0]).toBe('zh-Hant');
    });

    test('without one, the first of the person\'s languages', async() => {
      const plan = await planAutomaticDictation(['en-US', 'zh-Hant-TW']);
      expect(plan).toMatchObject({engine: 'tinyasr', lang: 'en-US'});
    });
  });

  describe('nothing installed', () => {
    beforeEach(() => {
      tinyasr.state.installed = [];
    });

    test('the pack to download is planned as it will be once it is there: tinylid tells its languages apart from the first words', async() => {
      tinyasr.state.models.reverse();
      const plan = (await planAutomaticDictation(['en-US']))!;
      expect(plan).toMatchObject({engine: 'tinyasr', lang: 'en-US', model: {id: 'en-ru-uk'}});
      expect(plan.engine === 'tinyasr' && plan.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en']});
      expect(plan.engine === 'tinyasr' && plan.languages).toEqual(expect.arrayContaining(['en-US', 'ru', 'uk']));
    });
  });
});

describe('the languages of a voice message\'s live text', () => {
  function pick(languages?: string[]) {
    localStorage.setItem('tweb-dictation-auto', '0');
    if(languages) localStorage.setItem('tweb-dictation-langs', languages.join(','));
  }

  beforeEach(() => {
    localStorage.clear();
    const model = {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk'], bytes: 33e6};
    tinyasr.state.models = [model];
    tinyasr.state.bases = model.bases;
    tinyasr.state.variants = () => [];
    tinyasr.state.last = undefined;
    tinyasr.state.installed = [];
  });

  test('a language picked that no model serves: no text, and nothing planned as Auto-Detect would', async() => {
    pick(['ka']);
    expect(await planLiveText()).toBeUndefined();
  });

  test('of the languages picked, those a model serves', async() => {
    pick(['ka', 'ru']);
    const plan = (await planLiveText())!;
    expect(plan).toMatchObject({lang: 'ru', languages: ['ru']});
    expect(plan.lid).toBeUndefined();
  });

  test('Auto-Detect off with nothing picked or installed: planned as Auto-Detect', async() => {
    pick();
    const plan = (await planLiveText())!;
    expect(plan).toMatchObject({lang: 'en', languages: ['en', 'ru', 'uk']});
    expect(plan.lid).toBeDefined();
  });
});
