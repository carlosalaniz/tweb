/*
 * Assistant — the browser side of the companion in `server/`: connecting it
 * to the open Telegram account and seeing its chats. See PLAN.md.
 */

import {definePlugin} from '@/plugins/sdk/plugin';
import {ASSISTANT_ID} from '@/plugins/assistant/settings';
import {AssistantSettingsTab} from '@/plugins/assistant/settingsTab';

export default definePlugin({
  id: ASSISTANT_ID,
  name: 'Assistant',
  setup(ctx) {
    ctx.settingsPage({
      title: 'Assistant',
      description: 'Connect your companion server to Telegram',
      icon: 'bots',
      tab: AssistantSettingsTab
    });
  }
});
