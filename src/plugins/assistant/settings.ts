import {createPluginSettings} from '@/plugins/sdk/settings';

export const ASSISTANT_ID = 'assistant';

export const assistantSettings = createPluginSettings(ASSISTANT_ID, {
  /** Access token this browser got when it connected the companion. Empty: not connected. */
  token: ''
});
