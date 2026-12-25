import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import type {BotCommand, BotInfo, BotMenuButton, PeerSettings, Update, UserFull} from '@layer';
import type {State} from '@config/state';

export function makeBotInfo(userId: UserId, commands: Array<[string, string]>): BotInfo.botInfo {
  return {
    _: 'botInfo',
    pFlags: {},
    user_id: userId,
    commands: commands.map(([command, description]): BotCommand.botCommand => ({
      _: 'botCommand',
      pFlags: {},
      command,
      description
    }))
  };
}

export function makeUserFull(userId: UserId, botInfo: BotInfo.botInfo): UserFull.userFull {
  return {
    _: 'userFull',
    pFlags: {},
    id: userId,
    bot_info: botInfo
  } as UserFull.userFull;
}

export async function makeProfileManager(peerId: PeerId, botCommands: State['botCommands'] = {}) {
  const manager = new AppProfileManager();
  const dispatchEvent = vi.fn();
  const pushToState = vi.fn();
  let updateListeners: Partial<Record<Update['_'], (update: Update) => void>> = {};

  Object.assign(manager as any, {
    apiUpdatesManager: {
      addMultipleEventsListeners: (listeners: typeof updateListeners) => updateListeners = listeners
    },
    appPeersManager: {
      getPeerId: () => peerId
    },
    appStateManager: {
      getState: () => Promise.resolve({botCommands}),
      pushToState
    },
    rootScope: {
      addEventListener: vi.fn(),
      dispatchEvent
    }
  });

  await (manager as any).after();
  return {dispatchEvent, manager, pushToState, updateListeners};
}

/** A profile manager of a private chat whose settings the server answers with `settings`; its local updates reach its own listeners */
export async function makePeerSettingsManager(peerId: PeerId, settings: PeerSettings, managers: Record<string, object> = {}) {
  const made = await makeProfileManager(peerId);
  const userId = peerId.toUserId();
  const invokeApiSingleProcess = vi.fn(async(request: any) => request.processResult({
    _: 'messages.peerSettings',
    settings,
    chats: [],
    users: []
  }));
  const processLocalUpdate = vi.fn((update: Update) => made.updateListeners[update._]?.(update));
  Object.assign(made.manager as any, {
    apiManager: {invokeApiSingleProcess},
    apiUpdatesManager: {processLocalUpdate},
    appChatsManager: {saveApiChats: vi.fn()},
    appUsersManager: {saveApiUsers: vi.fn()},
    appMessagesManager: {getDialogOnly: vi.fn()},
    appPeersManager: {
      getPeerId: () => peerId,
      isMonoforum: () => false,
      getInputPeerById: () => ({_: 'inputPeerUser', user_id: userId}),
      getOutputPeer: () => ({_: 'peerUser', user_id: userId})
    },
    ...managers
  });

  return {...made, invokeApiSingleProcess, processLocalUpdate};
}

export const BOT_ID = 777 as BotId;

export const webAppMenuButton: BotMenuButton.botMenuButton = {_: 'botMenuButton', text: 'Open shop', url: 'https://shop.example/'};

export const startCommand: Array<[string, string]> = [['start', 'Start']];

export function makeBotFullWithMenuButton(button: BotMenuButton) {
  return makeUserFull(BOT_ID, {...makeBotInfo(BOT_ID, []), menu_button: button});
}
