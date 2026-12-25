import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {AppUsersManager} from '@appManagers/appUsersManager';
import type {RequirementToContact, Update, User, Username} from '@layer';
import startManager from '@/tests/helpers/startManager';

describe('recent search state', () => {
  const first = (10 as UserId).toPeerId(false);
  const second = (20 as UserId).toPeerId(false);
  const third = (30 as ChatId).toPeerId(true);

  function setup(recentSearch: PeerId[]) {
    const state = {recentSearch};
    const manager = new AppUsersManager();
    const pushToState = vi.fn();
    const releasePeer = vi.fn();
    Object.assign(manager, {
      appStateManager: {getState: async() => state, pushToState},
      peersStorage: {requestPeer: vi.fn(), releasePeer}
    });
    return {manager, state, pushToState, releasePeer};
  }

  it('moves an existing peer to the front without duplicates', async() => {
    const {manager, state, pushToState} = setup([first, second, third]);
    await manager.pushRecentSearch(second);

    expect(state.recentSearch).toEqual([second, first, third]);
    expect(pushToState).toHaveBeenCalledWith('recentSearch', [second, first, third]);
  });

  it('does not rewrite the state when the first peer is opened again', async() => {
    const {manager, pushToState} = setup([first, second]);
    await manager.pushRecentSearch(first);
    expect(pushToState).not.toHaveBeenCalled();
  });

  it('removes only the chosen peer and releases its recent search retention', async() => {
    const {manager, state, pushToState, releasePeer} = setup([first, second, third]);
    await manager.removeRecentSearch(second);

    expect(state.recentSearch).toEqual([first, third]);
    expect(releasePeer).toHaveBeenCalledExactlyOnceWith(second, 'recentSearch');
    expect(pushToState).toHaveBeenCalledWith('recentSearch', [first, third]);
  });

  it('ignores removal of a peer that is no longer in recent search', async() => {
    const {manager, state, pushToState, releasePeer} = setup([first]);
    await manager.removeRecentSearch(second);

    expect(state.recentSearch).toEqual([first]);
    expect(pushToState).not.toHaveBeenCalled();
    expect(releasePeer).not.toHaveBeenCalled();
  });
});

describe('importContact of a number not on Telegram', () => {
  test('fails with NO_USER that survives the trip from the worker', async() => {
    const manager = new AppUsersManager();
    Object.assign(manager, {
      importContacts: vi.fn().mockResolvedValue([])
    });

    const error = await manager.importContact('Name', '', '+99900000000').then(
      (): unknown => undefined,
      (err: unknown) => err
    );

    // The worker's structured clone drops custom properties on Error objects, including the type the popup reads.
    expect((structuredClone(error) as ApiError)?.type).toBe('NO_USER');
  });
});

describe('what writing to a user requires', () => {
  const PAID: RequirementToContact = {_: 'requirementToContactPaidMessages', stars_amount: 10};

  function setup(invokeApi: ReturnType<typeof vi.fn>, knownUserIds: UserId[] = [7, 8]) {
    const manager = Object.assign(Object.create(AppUsersManager.prototype), {
      requirementsToContactPromises: new Map(),
      requirementsToContactProcessing: false,
      apiManager: {invokeApi},
      rootScope: {premium: false},
      users: Object.fromEntries(knownUserIds.map((userId) => [userId, {_: 'user', id: userId, access_hash: '1', pFlags: {}}])),
      appPeersManager: {getMessageWithPeer: (): undefined => undefined}
    }) as AppUsersManager;

    return {manager, invokeApi};
  }

  it('is the server\'s answer, for each user of the batch', async() => {
    const {manager, invokeApi} = setup(vi.fn().mockResolvedValue([PAID, {_: 'requirementToContactEmpty'}]));
    await expect(Promise.all([manager.getStarsAmount(7, true), manager.getStarsAmount(8, true)])).resolves.toEqual([10, undefined]);
    await pause(50);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('is none when the server refuses, and the batch is not sent again', async() => {
    const {manager, invokeApi} = setup(vi.fn().mockRejectedValue({type: 'FLOOD_WAIT_120'}));
    await expect(manager.getStarsAmount(7, true)).resolves.toBeUndefined();
    await pause(50);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('is none for a user the answer leaves out', async() => {
    const {manager} = setup(vi.fn().mockResolvedValue([PAID]));
    await expect(Promise.all([manager.getStarsAmount(7, true), manager.getStarsAmount(8, true)])).resolves.toEqual([10, undefined]);
  });

  it('is still asked after a batch that could not be sent', async() => {
    const invokeApi = vi.fn().mockResolvedValue([PAID]);
    const {manager} = setup(invokeApi, [7]);
    await expect(manager.getStarsAmount(9, true)).resolves.toBeUndefined();
    expect(invokeApi).not.toHaveBeenCalled();

    await expect(manager.getStarsAmount(7, true)).resolves.toBe(10);
  });
});

describe('a user who renamed themselves', () => {
  const USER_ID = 10 as UserId;
  const usernames: Username[] = [{_: 'username', username: 'new_handle', pFlags: {active: true}}];

  function setup(pFlags: User.user['pFlags']) {
    const user = {_: 'user', id: USER_ID, first_name: 'Mom', last_name: '', pFlags} as User.user;
    const saveApiUser = vi.fn();
    const manager = new AppUsersManager();
    const dispatch = startManager(manager, {forceUserOnline: vi.fn(), saveApiUser});

    (manager as any).users[USER_ID] = user;
    dispatch({
      _: 'updateUserName',
      user_id: USER_ID,
      first_name: 'Anna',
      last_name: 'Smith',
      usernames
    } as Update.updateUserName);

    return saveApiUser.mock.lastCall![0] as User.user;
  }

  it('stays under the name I saved them as a contact, with their new usernames', () => {
    const saved = setup({contact: true});
    expect(saved.first_name).toBe('Mom');
    expect(saved.last_name).toBe('');
    expect(saved.usernames).toBe(usernames);
  });

  it('takes the new name when not a contact', () => {
    const saved = setup({});
    expect(saved.first_name).toBe('Anna');
    expect(saved.last_name).toBe('Smith');
    expect(saved.usernames).toBe(usernames);
  });
});
