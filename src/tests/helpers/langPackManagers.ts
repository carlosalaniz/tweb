import commonStateStorage from '@lib/commonStateStorage';
import rootScope from '@lib/rootScope';
import type {HelpCountriesList, LangPackDifference} from '@layer';

/** The language pack's manager answering with `getLangPack`, storage and events held back; restore `rootScope.managers` after */
export function stubLangPackManagers(
  getLangPack: (langCode: string) => Promise<LangPackDifference>,
  onStore?: (langPack: LangPackDifference) => void
) {
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  vi.spyOn(commonStateStorage, 'set').mockImplementation(async(obj: any) => {
    onStore?.(obj.langPack);
  });
  rootScope.managers = {
    appLangPackManager: {
      getLangPack,
      getCountriesList: async(): Promise<HelpCountriesList.helpCountriesList> => ({_: 'help.countriesList', countries: [], hash: 0}),
      getLanguage: async(): Promise<undefined> => undefined,
      getLanguages: async() => ['en', 'ar'].map((lang_code) => ({_: 'langPackLanguage', lang_code, name: lang_code, native_name: lang_code}))
    }
  } as any;
}
