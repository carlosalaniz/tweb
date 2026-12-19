import type {Username} from '@layer';
import {AppManager} from '@appManagers/manager';
import findAndSplice from '@helpers/array/findAndSplice';
import putInOrder from '@helpers/array/putInOrder';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import {isOwnUsername} from '@appManagers/utils/peers/getPeerEditableUsername';

export default class AppUsernamesManager extends AppManager {
  public toggleUsername({
    username,
    active,
    peerId
  }: {
    username: string,
    active: boolean,
    peerId?: PeerId
  }) {
    if(!peerId || peerId === this.appUsersManager.userId) {
      return this.apiManager.invokeApi('account.toggleUsername', {username, active});
    } else if(peerId.isAnyChat()) {
      const chatId = peerId.toChatId();
      const promise = this.apiManager.invokeApi('channels.toggleUsername', {
        channel: this.appChatsManager.getChannelInput(chatId),
        username,
        active
      });

      return this.appChatsManager.refreshChatAfterRequest(chatId, promise);
    } else {
      const botId = peerId.toUserId();
      return this.apiManager.invokeApi('bots.toggleUsername', {
        bot: this.appUsersManager.getUserInput(botId),
        username,
        active
      }).then((done) => {
        // shown goes to the end of the shown ones, hidden to the start of the hidden ones
        done && this.modifyBotUsernames(botId, (usernames) => {
          const item = findAndSplice(usernames, (item) => item.username === username);
          if(!item) return usernames;
          const firstHidden = usernames.findIndex((item) => !item.pFlags.active);
          const pFlags = {...item.pFlags};
          setBooleanFlag(pFlags, 'active', active);
          usernames.splice(firstHidden === -1 ? usernames.length : firstHidden, 0, {...item, pFlags});
          return usernames;
        });
        return done;
      });
    }
  }

  // What the server takes for a bot's usernames it answers with a bare Bool, and no updateUserName follows: the change is
  // applied to the cached bot here, as Telegram for iOS does (AddressNames.swift). users.getUsers keeps answering the
  // list from before an add for a while (test servers, 2026-12) and no client holds the change against it.
  private modifyBotUsernames(botId: BotId, modify: (usernames: Username[]) => Username[]) {
    const user = this.appUsersManager.getUser(botId);
    if(!user) {
      return;
    }

    const usernames = modify((user.usernames || (user.username ? [{
      _: 'username',
      pFlags: {editable: true, active: true},
      username: user.username
    }] : [])).slice());
    // none left shown: the server shows the bot's own one again, first (Telegram for Android, TDLib's delete_secondary)
    if(!usernames.some((item) => item.pFlags.active)) {
      const own = findAndSplice(usernames, isOwnUsername);
      if(own) usernames.unshift({...own, pFlags: {...own.pFlags, active: true}});
    }

    this.appUsersManager.saveApiUser({...user, username: undefined, usernames}, true);
  }

  // A bot's Premium usernames are added and removed, never toggled; the server puts an added one first. Resolves with
  // whether it took the change
  public async changeBotUsername(botId: BotId, username: string, add: boolean) {
    const bot = this.appUsersManager.getUserInput(botId);
    const done = await this.apiManager.invokeApi(add ? 'bots.addUsername' : 'bots.removeUsername', {bot, username});
    if(!done) return false;

    const lowerCased = username.toLowerCase();
    this.modifyBotUsernames(botId, (usernames) => {
      usernames = usernames.filter((item) => item.username.toLowerCase() !== lowerCased);
      if(add) usernames.unshift({_: 'username', pFlags: {editable: true, active: true, deletable: true}, username});
      return usernames;
    });
    return true;
  }

  public reorderUsernames({
    peerId,
    order
  }: {
    peerId: PeerId,
    order: string[]
  }) {
    if(!peerId || peerId === this.appUsersManager.userId) {
      return this.apiManager.invokeApi('account.reorderUsernames', {order});
    } else if(peerId.isAnyChat()) {
      const chatId = peerId.toChatId();
      const promise = this.apiManager.invokeApi('channels.reorderUsernames', {
        channel: this.appChatsManager.getChannelInput(chatId),
        order
      });

      return this.appChatsManager.refreshChatAfterRequest(chatId, promise);
    } else {
      const botId = peerId.toUserId();
      return this.apiManager.invokeApi('bots.reorderUsernames', {
        bot: this.appUsersManager.getUserInput(botId),
        order
      }).then((done) => {
        done && this.modifyBotUsernames(botId, (usernames) => putInOrder(usernames, order, (item) => item.username));
        return done;
      });
    }
  }
}
