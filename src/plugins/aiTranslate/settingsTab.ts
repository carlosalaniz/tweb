import {scaffoldPluginTab} from '@/plugins/sdk/tabs';

export const AiTranslateSettingsTab = scaffoldPluginTab({
  title: 'AI Translate',
  getComponentModule: () => import('@/plugins/aiTranslate/settingsTabContent')
});
