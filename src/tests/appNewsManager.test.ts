import '@helpers/peerIdPolyfill';
import AppNewsManager from '@appManagers/appNewsManager';
import deferred from '@/tests/helpers/deferred';

describe('News events', () => {
  const ME = 100 as PeerId;
  const CHANNEL_PEER = (7 as ChatId).toPeerId(true);
  const HOUR = 60 * 60e3;
  const keyOf = (userId: PeerId) => 'newsEvents:' + userId;

  function setup(kept?: any) {
    const manager = new AppNewsManager();
    const disk: Record<string, any> = kept ? {[keyOf(ME)]: kept} : {};
    const storage = {
      get: vi.fn(async(key: string) => disk[key]),
      set: vi.fn(async(values: Record<string, any>) => Object.assign(disk, structuredClone(values)))
    };
    const sent: any[][] = [];
    const answers: Array<() => Promise<unknown>> = [];
    const invokeApi = vi.fn((method: string, params: any, options?: any) => {
      sent.push(params.events.map((event: any) => ({action: event.action, duration_ms: event.duration_ms})));
      const answer = answers.shift();
      return answer ? answer() : Promise.resolve(true);
    });
    Object.assign(manager as any, {
      forYouStorage: storage,
      rootScope: {myId: ME},
      apiManager: {invokeApi},
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel'})},
      timeManager: {getServerTime: () => 1000}
    });

    const report = (action: string, held?: boolean) => manager.reportEvent({peerId: CHANNEL_PEER, mid: 1, action, surface: 'feed'}, held);
    const keptActions = (userId = ME) => (disk[keyOf(userId)]?.events ?? []).map((pending: any) => pending.event.action);
    const refuse = (type = 'PEER_ID_INVALID', code = 400) => answers.push(() => Promise.reject({type, code}));
    return {manager, report, sent, answers, refuse, keptActions, disk, invokeApi};
  }

  const flush = async(ms = 1000) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('go together a second later, and are kept on the device till the server has taken them', async() => {
    const {report, sent, keptActions} = setup();
    report('open_post');
    report('expand');
    await flush(0);
    expect(keptActions()).toEqual(['open_post', 'expand']);
    expect(sent).toEqual([]);
    await flush();
    expect(sent.map((batch) => batch.map((event) => event.action))).toEqual([['open_post', 'expand']]);
    expect(keptActions()).toEqual([]);
  });

  const waitForHideChannel = () => {
    const {manager, report} = setup();
    const id = report('hide_channel');
    let left = false;
    manager.whenEventSent(id).then(() => left = true);
    return {manager, report, id, left: () => left};
  };

  test('tell when an event has left: once the server took it, or at once for one that is gone already', async() => {
    const {manager, id, left} = waitForHideChannel();
    await flush(0);
    expect(left()).toBe(false);
    await flush();
    expect(left()).toBe(true);
    await expect(manager.whenEventSent(id)).resolves.toBeUndefined();
  });

  test('one waiting for an event of the user before waits no more once the slot has another user', async() => {
    const {manager, report, left} = waitForHideChannel();
    (manager as any).rootScope.myId = 200;
    report('open_post');
    await flush(0);
    expect(left()).toBe(true);
  });

  test('a tab that went before sending leaves them to the next, sent first, a held one untimed', async() => {
    const {report, sent} = setup({
      userId: ME,
      events: [
        {event: {_: 'inputFeedEvent', action: 'open_link', random_id: 'a'}, at: Date.now(), held: true},
        {event: {_: 'inputFeedEvent', action: 'share', random_id: 'b'}, at: Date.now()}
      ]
    });
    report('expand');
    await flush();
    expect(sent).toEqual([[{action: 'open_link', duration_ms: undefined}, {action: 'share', duration_ms: undefined}, {action: 'expand', duration_ms: undefined}]]);
  });

  test('those of a user before, still waiting as another is signed in through the same managers, are neither sent nor kept as the next one\'s', async() => {
    const {manager, report, sent, keptActions} = setup();
    report('before');
    await flush(0);
    expect(keptActions()).toEqual(['before']);
    const NEXT = 200 as PeerId;
    (manager as any).rootScope.myId = NEXT;
    report('next');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['next']);
    expect(keptActions(NEXT)).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('those read for a user as the slot changes hands are not sent as the next one\'s', async() => {
    const {manager, sent, keptActions, disk} = setup({userId: ME, events: [{event: {_: 'inputFeedEvent', action: 'before', random_id: 'b'}, at: Date.now()}]});
    const storage = (manager as any).forYouStorage;
    let release!: () => void;
    storage.get.mockImplementationOnce((key: string) => new Promise((resolve) => release = () => resolve(disk[key])));
    (manager as any).scheduleEvents(0);
    await flush(0);
    (manager as any).rootScope.myId = 200 as PeerId;
    release();
    await flush();
    expect(sent).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('a send answered after the slot changed hands is the user before\'s: the next one\'s are sent once read', async() => {
    const NEXT = 200 as PeerId;
    const {manager, report, sent, answers, keptActions, disk} = setup();
    let answer!: () => void;
    answers.push(() => new Promise<void>((resolve) => answer = resolve));
    report('before');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['before']);
    (manager as any).rootScope.myId = NEXT;
    disk[keyOf(NEXT)] = {userId: NEXT, events: [{event: {_: 'inputFeedEvent', action: 'next', random_id: 'n'}, at: Date.now()}]};
    answer();
    await flush(0);
    expect(sent.flat().map((event) => event.action)).toEqual(['before', 'next']);
    expect(keptActions(NEXT)).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('another user\'s kept events are not sent as this one\'s', async() => {
    const {report, sent} = setup({userId: 5, events: [{event: {_: 'inputFeedEvent', action: 'share', random_id: 'b'}, at: Date.now()}]});
    report('expand');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['expand']);
  });

  test('a held one waits for its end and goes with how long it took; one held an hour goes as lasting an hour', async() => {
    const {manager, report, sent} = setup();
    const id = report('open_link', true);
    report('expand');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['expand']);
    manager.releaseEvent(id, 1234.4);
    await flush();
    expect(sent[1]).toEqual([{action: 'open_link', duration_ms: 1234}]);

    report('open_iv', true);
    await flush(HOUR + 1000);
    expect(sent[2]).toEqual([{action: 'open_iv', duration_ms: HOUR}]);
  });

  test('a hold that runs out while a send is on its way goes once that send is answered', async() => {
    const {report, sent, answers} = setup();
    report('open_iv', true);
    let answer!: () => void;
    answers.push(() => new Promise<void>((resolve) => answer = resolve));
    report('expand');
    await flush();
    await flush(HOUR);
    expect(sent.length).toBe(1);
    answer();
    await flush(0);
    await flush(0);
    expect(sent).toEqual([[{action: 'expand', duration_ms: undefined}], [{action: 'open_iv', duration_ms: HOUR}]]);
  });

  test('a refusal halves the batch till the event refused is alone, which goes after its third', async() => {
    const {report, sent, refuse, keptActions} = setup();
    report('a');
    report('b');
    refuse();
    refuse();
    refuse();
    refuse();
    await flush();
    for(let i = 0; i < 5; ++i) await flush(1);
    expect(sent.map((batch) => batch.map((event) => event.action))).toEqual([['a', 'b'], ['a'], ['a'], ['a'], ['b']]);
    expect(keptActions()).toEqual([]);
  });

  test('ACCESS_DENIED drops the batch; no answer is tried again later, the longer the more in a row; a flood wait is waited out', async() => {
    const denied = setup();
    denied.report('a');
    denied.refuse('ACCESS_DENIED', 403);
    await flush();
    expect(denied.sent.length).toBe(1);
    expect(denied.keptActions()).toEqual([]);

    const silent = setup();
    silent.report('a');
    silent.refuse('RPC_CALL_FAIL', 500);
    silent.refuse('RPC_CALL_FAIL', 500);
    await flush();
    expect(silent.sent.length).toBe(1);
    // An automatic retry would resend the original batch instead of letting the outbox split it.
    expect(silent.invokeApi.mock.calls[0][2]).toMatchObject({noRetry: true, floodMaxTimeout: 0});
    await flush(2000);
    expect(silent.sent.length).toBe(2);
    await flush(3999);
    expect(silent.sent.length).toBe(2);
    await flush(1);
    expect(silent.sent.length).toBe(3);
    expect(silent.keptActions()).toEqual([]);

    const flood = setup();
    flood.report('a');
    flood.refuse('FLOOD_WAIT_30', 420);
    await flush();
    await flush(29999);
    expect(flood.sent.length).toBe(1);
    await flush(1);
    expect(flood.sent.length).toBe(2);
  });

  test('none an hour old is sent', async() => {
    const {report, sent} = setup({userId: ME, events: [{event: {_: 'inputFeedEvent', action: 'old', random_id: 'o'}, at: Date.now() - HOUR}]});
    report('new');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['new']);
  });
});

describe('News asking about a channel\'s posts again', () => {
  const CHANNEL_ID = 7 as ChatId;
  const PEER_ID = CHANNEL_ID.toPeerId(true);

  function setup(answer: any) {
    const manager = new AppNewsManager();
    const saveMessages = vi.fn((messages: any[]) => messages.map((message) => ({...message, mid: message.id, peerId: PEER_ID})));
    Object.assign(manager as any, {
      forYouStorage: {get: async(): Promise<any> => undefined, set: vi.fn(), getAllKeys: async(): Promise<string[]> => [], delete: vi.fn()},
      rootScope: {myId: 100, dispatchEvent: vi.fn()},
      apiManager: {
        invokeApiSingleProcess: vi.fn(async({processResult}: any) => processResult(await answer()))
      },
      appChatsManager: {getChannelInput: () => ({_: 'inputChannel', channel_id: CHANNEL_ID, access_hash: '1'})},
      appPeersManager: {saveApiPeers: vi.fn()},
      appMessagesIdsManager: {generateMessageId: (id: number) => id},
      appMessagesManager: {
        saveMessages,
        isMessageIdUnavailableByChannelCutoff: () => false,
        isMessageDeleted: () => false,
        takeMessageEditedAnew: vi.fn(),
        getMessageByPeer: (peerId: PeerId, mid: number) => ({_: 'message', id: mid, mid, peerId, message: 'kept'})
      }
    });

    return {manager, saveMessages};
  }

  const channelMessage = (id: number) => ({_: 'message', id, peer_id: {_: 'peerChannel', channel_id: CHANNEL_ID}, date: 1, message: 'now', pFlags: {}});

  test('takes an empty message for one that is not there, though a copy of it is kept', async() => {
    const {manager, saveMessages} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [channelMessage(3), {_: 'messageEmpty', id: 2}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const result = await manager.reloadPosts(PEER_ID, [3, 2]);
    expect(result.gone).toEqual([2]);
    expect((manager as any).rootScope.dispatchEvent).toHaveBeenCalledWith('news_posts_reread', {peerId: PEER_ID, posts: result.posts, gone: [2]});
    expect(result.posts.map((post) => [post.mid, post.message])).toEqual([[3, 'now']]);
    expect(saveMessages).toHaveBeenCalledWith([channelMessage(3)]);
    expect((manager as any).appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledWith(
      expect.objectContaining({mid: 3, message: 'kept'}),
      expect.objectContaining({mid: 3, message: 'now'})
    );
    const [first] = (manager as any).apiManager.invokeApiSingleProcess.mock.calls[0];
    await manager.reloadPosts(PEER_ID, [3, 2]);
    const [second] = (manager as any).apiManager.invokeApiSingleProcess.mock.calls[1];
    expect(first.options.cacheKey).not.toEqual(second.options.cacheKey);
  });

  test('leaves a post edited again meanwhile marked, its copy kept by the saving not written over it', async() => {
    const {manager, saveMessages} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [channelMessage(3), channelMessage(4)],
      chats: [] as any[],
      users: [] as any[]
    }));
    saveMessages.mockImplementation((messages: any[]) => messages.map((message) => ({
      ...message,
      mid: message.id,
      peerId: PEER_ID,
      edit_date: message.id === 4 ? 5000 : undefined
    })));
    const replace = vi.spyOn(manager as any, 'replaceForYouMessages').mockImplementation(() => {});
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect((replace.mock.calls[0][0] as any[]).map((message) => message.id)).toEqual([3]);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 4);
  });

  test('keeps the copy of a post edited while it was asked about, of the same second too, and leaves it marked', async() => {
    const answer = deferred<any>();
    const {manager, saveMessages} = setup(() => answer.promise);
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    const cachedCopy = {...channelMessage(4), mid: 4, peerId: PEER_ID, message: 'told'};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 4 ? cachedCopy : undefined});
    const reloaded = manager.reloadPosts(PEER_ID, [3, 4]);
    (manager as any).asking && (manager as any).editsSeen.set(PEER_ID + '_4', ++(manager as any).editsCount);
    answer.resolve({_: 'messages.channelMessages', messages: [channelMessage(3), channelMessage(4)], chats: [] as any[], users: [] as any[]});
    const result = await reloaded;
    expect(saveMessages).toHaveBeenCalledWith([channelMessage(3)]);
    expect(result.posts.map((post) => post.message)).toEqual(['now', 'told']);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 4);
    expect((manager as any).editsSeen.size).toBe(0);
  });

  test('takes, of a post edited while it was asked about, the later of the edit told and the answer, cached or not', async() => {
    const answer = deferred<any>();
    const {manager, saveMessages} = setup(() => answer.promise);
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    const reloaded = manager.reloadPosts(PEER_ID, [3, 4]);
    for(const id of [3, 4]) {
      (manager as any).editsSeen.set(PEER_ID + '_' + id, ++(manager as any).editsCount);
      (manager as any).editsTold.set(PEER_ID + '_' + id, {...channelMessage(id), message: 'told', edit_date: 10});
    }

    answer.resolve({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), edit_date: 10}, {...channelMessage(4), edit_date: 11}],
      chats: [] as any[],
      users: [] as any[]
    });
    const result = await reloaded;
    expect(saveMessages.mock.calls[0][0].map((message: any) => [message.id, message.message])).toEqual([[3, 'told'], [4, 'now']]);
    expect(result.posts.map((post) => [post.mid, post.message])).toEqual([[3, 'told'], [4, 'now']]);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 3);
    expect(mark).not.toHaveBeenCalledWith(PEER_ID, 4);
  });

  function setupCached() {
    const answers: ((value: any) => void)[] = [];
    const {manager, saveMessages} = setup((): any => undefined);
    const cache = new Map<number, any>();
    saveMessages.mockImplementation((messages: any[]) => messages.map((message) => {
      const saved = {...message, mid: message.id, peerId: PEER_ID};
      cache.set(message.id, saved);
      return saved;
    }));
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => cache.get(mid)});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({processResult, processError}: any) => {
      return new Promise((resolve) => answers.push((answer) => resolve(Promise.resolve().then(() => answer === 'fail' ? processError({type: 'NETWORK_ERROR'}) : processResult(answer)))));
    }});
    vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    return {manager, cache, answers};
  }

  const messagesOf = (...messages: any[]) => ({_: 'messages.channelMessages', messages, chats: [] as any[], users: [] as any[]});

  test('takes the answers as they come: an older copy, of an earlier edit or of the same second, takes nothing back', async() => {
    const {manager, cache, answers} = setupCached();
    const oldest = manager.reloadPosts(PEER_ID, [3]);
    const older = manager.reloadPosts(PEER_ID, [3]);
    const newer = manager.reloadPosts(PEER_ID, [3]);
    answers[2](messagesOf({...channelMessage(3), message: 'newer', edit_date: 7}));
    await newer;
    answers[0](messagesOf({...channelMessage(3), message: 'oldest', edit_date: 5}));
    expect((await oldest).posts.map((post) => post.message)).toEqual(['newer']);
    answers[1](messagesOf({...channelMessage(3), message: 'older', edit_date: 7}));
    expect((await older).posts.map((post) => post.message)).toEqual(['newer']);
    expect(cache.get(3).message).toBe('newer');
  });

  test('a post one reading finds gone stays gone: an answer coming after with a copy of it saves and gives none', async() => {
    const {manager, cache, answers} = setupCached();
    const drop = vi.spyOn(manager as any, 'dropForYouMessages').mockImplementation(() => {});
    const older = manager.reloadPosts(PEER_ID, [2, 3]);
    const newer = manager.reloadPosts(PEER_ID, [2]);
    answers[1](messagesOf({_: 'messageEmpty', id: 2}));
    expect((await newer).gone).toEqual([2]);
    expect(drop).toHaveBeenCalledWith(PEER_ID, new Set([2]));
    answers[0](messagesOf(channelMessage(2), channelMessage(3)));
    expect((await older).posts.map((post) => post.mid)).toEqual([3]);
    expect(cache.has(2)).toBe(false);
  });

  test('a post one reading finds gone goes, though another reading gave it, or an edit was told of it, meanwhile', async() => {
    const {manager, answers} = setupCached();
    const drop = vi.spyOn(manager as any, 'dropForYouMessages').mockImplementation(() => {});
    const older = manager.reloadPosts(PEER_ID, [2]);
    const newer = manager.reloadPosts(PEER_ID, [2]);
    answers[0](messagesOf(channelMessage(2)));
    await older;
    (manager as any).editsSeen.set(PEER_ID + '_2', ++(manager as any).editsCount);
    answers[1](messagesOf({_: 'messageEmpty', id: 2}));
    expect((await newer).gone).toEqual([2]);
    expect(drop).toHaveBeenCalledWith(PEER_ID, new Set([2]));
  });

  test('a reading that fails changes nothing: what another gave stands, and nothing is told of it', async() => {
    const {manager, cache, answers} = setupCached();
    const {dispatchEvent} = (manager as any).rootScope;
    const older = manager.reloadPosts(PEER_ID, [3]);
    const newer = manager.reloadPosts(PEER_ID, [3]);
    answers[0](messagesOf({...channelMessage(3), message: 'older', edit_date: 5}));
    await older;
    dispatchEvent.mockClear();
    answers[1]('fail');
    await expect(newer).rejects.toEqual({type: 'NETWORK_ERROR'});
    expect(cache.get(3).message).toBe('older');
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  test('asks a hundred at a time, and takes what each answers though another fails', async() => {
    let calls = 0;
    const {manager} = setup(async() => {
      if(calls++ === 1) throw {type: 'NETWORK_ERROR'};
      return {_: 'messages.channelMessages', messages: [channelMessage(calls)], chats: [] as any[], users: [] as any[]};
    });
    vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    const mids = Array.from({length: 250}, (_, i) => i + 1);
    const result = await manager.reloadPosts(PEER_ID, mids);
    const asked = (manager as any).apiManager.invokeApiSingleProcess.mock.calls.map(([options]: any[]) => options.params.id.length);
    expect(asked).toEqual([100, 100, 50]);
    expect(result.posts.map((post) => post.mid)).toEqual([1, 3]);
  });

  test('a page of Added keeps a copy cached that an edit told while it was on its way brought, of the same second too', async() => {
    let answer!: () => void;
    const {manager} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [channelMessage(3)],
      chats: [] as any[],
      users: [] as any[]
    })));
    const told = {...channelMessage(3), mid: 3, peerId: PEER_ID, message: 'told'};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 3 ? told : undefined});
    const page = manager.getAddedFeed({limit: 20});
    (manager as any).editsSeen.set(PEER_ID + '_3', ++(manager as any).editsCount);
    answer();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['told']);
  });

  test('a page of Added saves a post not cached as an edit told while it was on its way gave it', async() => {
    let answer!: () => void;
    const {manager, saveMessages} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [channelMessage(3)],
      chats: [] as any[],
      users: [] as any[]
    })));
    const page = manager.getAddedFeed({limit: 20});
    (manager as any).editsSeen.set(PEER_ID + '_3', ++(manager as any).editsCount);
    (manager as any).editsTold.set(PEER_ID + '_3', {...channelMessage(3), message: 'told', edit_date: 7});
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    answer();
    await page;
    expect(saveMessages.mock.calls[0][0].map((message: any) => message.message)).toEqual(['told']);
  });

  test('a page of Added takes its own copy over an edit told while it was on its way where its edit is later', async() => {
    let answer!: () => void;
    const {manager, saveMessages} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [{...channelMessage(3), edit_date: 11}, {...channelMessage(4), edit_date: 11}],
      chats: [] as any[],
      users: [] as any[]
    })));
    const page = manager.getAddedFeed({limit: 20});
    const told = {...channelMessage(3), mid: 3, peerId: PEER_ID, message: 'told', edit_date: 10};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 3 ? told : undefined});
    for(const id of [3, 4]) {
      (manager as any).editsSeen.set(PEER_ID + '_' + id, ++(manager as any).editsCount);
      (manager as any).editsTold.set(PEER_ID + '_' + id, {...channelMessage(id), message: 'told', edit_date: 10});
    }

    answer();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['now', 'now']);
    expect(saveMessages.mock.calls[0][0].map((message: any) => [message.id, message.message])).toEqual([[3, 'now'], [4, 'now']]);
  });

  test('tells the views a post shown has now, as the chat\'s own count is told', async() => {
    const {manager} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), views: 100}, {...channelMessage(4), views: 5}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const dispatchEvent = vi.fn();
    Object.assign((manager as any).rootScope, {dispatchEvent});
    Object.assign((manager as any).appMessagesManager, {
      getMessageByPeer: (peerId: PeerId, mid: number) => ({_: 'message', id: mid, mid, peerId, message: 'now', views: mid === 3 ? 1 : 5})
    });
    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect(dispatchEvent).toHaveBeenCalledWith('messages_views', [{peerId: PEER_ID, mid: 3, views: 100}]);
  });

  test('makes a channel private now forbidden, which takes it out of News, and rejects', async() => {
    const {manager} = setup(async() => {
      throw {type: 'CHANNEL_PRIVATE'};
    });
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processError}: any) => processError({type: 'CHANNEL_PRIVATE'})});
    const forbidChannel = vi.fn();
    Object.assign((manager as any).appChatsManager, {forbidChannel});
    await expect(manager.reloadPosts(PEER_ID, [3])).rejects.toEqual({type: 'CHANNEL_PRIVATE'});
    expect(forbidChannel).toHaveBeenCalledWith(CHANNEL_ID);
  });

  test('a page on its way meanwhile does not take a reading\'s answer back with its copy of the same second', async() => {
    let answerPage!: () => void;
    const {manager, saveMessages} = setup((): any => undefined);
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({method, processResult}: any) => {
      if(method === 'channels.getMessages') {
        return Promise.resolve(processResult({_: 'messages.channelMessages', messages: [{...channelMessage(3), message: 'read', edit_date: 10}], chats: [] as any[], users: [] as any[]}));
      }

      return new Promise((resolve) => answerPage = () => resolve(processResult({
        _: 'feed.feedMessages', messages: [{...channelMessage(3), message: 'page', edit_date: 10}], chats: [] as any[], users: [] as any[]
      })));
    }});
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    const page = manager.getAddedFeed({limit: 20});
    await manager.reloadPosts(PEER_ID, [3]);
    answerPage();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['read']);
    expect(saveMessages.mock.calls.flatMap(([messages]) => messages.map((message: any) => message.message))).toEqual(['read', 'read']);
  });

  test('rejects where the read failed: nothing is known of them', async() => {
    const {manager} = setup(async() => {
      throw {type: 'NETWORK_ERROR'};
    });
    await expect(manager.reloadPosts(PEER_ID, [3])).rejects.toEqual({type: 'NETWORK_ERROR'});
  });

  test('takes a rich message whose blocks alone changed in the same second as an edit, and one as it was as none', async() => {
    const rich = (text: string) => ({_: 'richMessage', pFlags: {}, photos: [] as any[], documents: [] as any[], blocks: [
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text}}
    ]});
    const {manager} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), rich_message: rich('now')}, {...channelMessage(4), rich_message: rich('same')}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const {appMessagesManager} = manager as any;
    appMessagesManager.getMessageByPeer = (peerId: PeerId, mid: number) => ({
      ...channelMessage(mid),
      mid,
      peerId,
      rich_message: rich(mid === 3 ? 'kept' : 'same')
    });

    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect(appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledTimes(1);
    expect(appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledWith(
      expect.objectContaining({mid: 3, rich_message: rich('kept')}),
      expect.objectContaining({mid: 3, rich_message: rich('now')})
    );
  });
});
