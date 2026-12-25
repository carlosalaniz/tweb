import showPickUserPopup from '@components/popups/pickUser';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import showFrozenPopup from '@components/popups/frozen';
import {useIsFrozen} from '@stores/appState';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type {AppManagers} from '@lib/managers';

// messages.inviteUsersToBot takes 1 to 10 users
const BOT_INVITE_USERS_LIMIT = 10;

export default function showInviteToBotPopup(botId: BotId, managers: AppManagers) {
  // a frozen account is told why before it picks anyone (tdesktop's ShowInviteToBotBox)
  if(useIsFrozen()) {
    showFrozenPopup();
    return;
  }

  const popup = showPickUserPopup({
    titleLangKey: 'BotInvite.Title',
    peerType: ['dialogs', 'contacts'],
    placeholder: 'Search',
    exceptSelf: true,
    multiSelect: true,
    managers,
    filterPeerTypeBy: ['isRegularUser'],
    // nor Telegram's service notifications (tdesktop's InviteToBotController)
    excludePeerIds: new Set([SERVICE_PEER_ID]),
    // a refusal keeps the picker open with the choice, as tdesktop does
    footerButtonProps: {
      langKey: 'VoiceChat.Invite.Button',
      callback: () => popup.finalize().then(() => true, () => false)
    },
    onSelect: async(chosen) => {
      const userIds = chosen.map(({peerId}) => peerId.toUserId());
      if(!userIds.length) {
        throw undefined;
      }

      let invited: boolean;
      try {
        invited = await managers.appBotsManager.inviteUsersToBot(botId, userIds);
      } catch(err) {
        const error = err as ApiError;
        if(error.type === 'BOT_INVITE_ALREADY_STARTED') {
          toastNew(userIds.length === 1 ? {
            langPackKey: 'BotInvite.AlreadyOne',
            langPackArguments: [await wrapPeerTitle({peerId: userIds[0].toPeerId(false)})]
          } : {langPackKey: 'BotInvite.AlreadyMany'});
        } else if(error.type === 'BOT_INVITE_FAILED') {
          toastNew({langPackKey: 'BotInvite.Failed'});
        } else {
          toastError(error, 'invite to bot error', managers);
        }

        throw err;
      }

      if(!invited) {
        toastNew({langPackKey: 'BotInvite.Failed'});
        throw undefined;
      }

      toastNew({langPackKey: userIds.length === 1 ? 'BotInvite.SentOne' : 'BotInvite.SentMany'});
    }
  });

  popup.selector?.setLimit(BOT_INVITE_USERS_LIMIT, () => {
    toastNew({langPackKey: 'BotInvite.Limit', langPackArguments: [BOT_INVITE_USERS_LIMIT]});
  });

  return popup;
}
