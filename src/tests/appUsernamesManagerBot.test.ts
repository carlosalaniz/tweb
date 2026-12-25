import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import AppUsernamesManager from '@appManagers/appUsernamesManager';
import type {User, Username} from '@layer';

const BOT_ID = 100 as BotId;

const username = (name: string, flags: Username['pFlags'] = {}): Username => ({_: 'username', pFlags: flags, username: name});

function setup(user: Partial<User.user>) {
  let cached = {_: 'user', id: BOT_ID, pFlags: {bot: true}, ...user} as User.user;
  const invokeApi = vi.fn(async(): Promise<boolean> => true);
  const manager = new AppUsernamesManager();
  Object.assign(manager as any, {
    apiManager: {invokeApi},
    appUsersManager: {
      userId: 1,
      getUser: () => cached,
      getUserInput: (userId: UserId) => ({_: 'inputUser', user_id: userId, access_hash: '0'}),
      saveApiUser: (user: User.user) => cached = user
    }
  });
  const list = () => cached.usernames!.map((item) => (item.pFlags.active ? '+' : '-') + item.username);
  return {manager, invokeApi, list};
}

// the server answers a bot's username change with a bare Bool and sends no update: the cache takes it (Telegram for iOS)
describe('a bot\'s usernames', () => {
  it('shown goes to the end of the shown ones, hidden to the start of the hidden ones', async() => {
    const {manager, list} = setup({usernames: [
      username('mybot', {editable: true, active: true}),
      username('first', {active: true}),
      username('second'),
      username('third')
    ]});

    await manager.toggleUsername({peerId: BOT_ID.toPeerId(false), username: 'third', active: true});
    expect(list()).toEqual(['+mybot', '+first', '+third', '-second']);

    await manager.toggleUsername({peerId: BOT_ID.toPeerId(false), username: 'mybot', active: false});
    expect(list()).toEqual(['+first', '+third', '-mybot', '-second']);
  });

  it('take a new order of the shown ones, the hidden ones after them', async() => {
    const {manager, list} = setup({usernames: [
      username('mybot', {editable: true, active: true}),
      username('first', {active: true}),
      username('hidden')
    ]});

    await manager.reorderUsernames({peerId: BOT_ID.toPeerId(false), order: ['first', 'mybot']});
    expect(list()).toEqual(['+first', '+mybot', '-hidden']);
  });

  it('take an added Premium one first, also over a single username of the bot\'s own', async() => {
    const {manager, list} = setup({username: 'mybot'});

    await manager.changeBotUsername(BOT_ID, 'mybot_ai', true);
    expect(list()).toEqual(['+mybot_ai', '+mybot']);

    await manager.changeBotUsername(BOT_ID, 'MyBot_AI', false);
    expect(list()).toEqual(['+mybot']);
  });

  it('show the bot\'s own one again, first, once none is left shown', async() => {
    const {manager, list} = setup({usernames: [
      username('alias1', {active: true}),
      username('mybot', {editable: true}),
      username('alias2')
    ]});

    await manager.toggleUsername({peerId: BOT_ID.toPeerId(false), username: 'alias1', active: false});
    expect(list()).toEqual(['+mybot', '-alias1', '-alias2']);

    await manager.toggleUsername({peerId: BOT_ID.toPeerId(false), username: 'alias2', active: true});
    expect(list()).toEqual(['+mybot', '+alias2', '-alias1']);
  });

  it('change nothing the server refused', async() => {
    const {manager, invokeApi, list} = setup({usernames: [username('mybot', {editable: true, active: true}), username('x')]});
    invokeApi.mockRejectedValueOnce({type: 'USERNAMES_ACTIVE_TOO_MUCH'});

    await expect(manager.toggleUsername({peerId: BOT_ID.toPeerId(false), username: 'x', active: true})).rejects.toBeTruthy();
    expect(list()).toEqual(['+mybot', '-x']);
  });

  it('change nothing the server answered false', async() => {
    const {manager, invokeApi, list} = setup({usernames: [username('mybot', {editable: true, active: true})]});
    invokeApi.mockResolvedValueOnce(false);

    expect(await manager.changeBotUsername(BOT_ID, 'mybot_ai', true)).toBe(false);
    expect(list()).toEqual(['+mybot']);
  });
});
