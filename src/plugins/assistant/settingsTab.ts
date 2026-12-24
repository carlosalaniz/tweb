import {scaffoldPluginTab} from '@/plugins/sdk/tabs';

export const AssistantSettingsTab = scaffoldPluginTab({
  title: 'Assistant',
  getComponentModule: () => import('@/plugins/assistant/settingsTabContent')
});
