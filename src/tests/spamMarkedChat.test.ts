import '@helpers/peerIdPolyfill';
import {PeerSettings} from '@layer';
import {makePeerSettingsManager} from '@/tests/helpers/profileManager';

describe('a chat the server marked as spam', () => {
  const peerId = (30 as UserId).toPeerId(false);
  const peer = {_: 'peerUser', user_id: 30} as const;
  const spamSettings = (): PeerSettings => ({_: 'peerSettings', pFlags: {spam: true, autoarchived: true, block_contact: true}});
  // what the server says once the mark is off: the ordinary bar
  const ordinarySettings: PeerSettings = {_: 'peerSettings', pFlags: {block_contact: true, add_contact: true}};

  async function setup(options: {marked?: boolean, notSpam?: boolean, noDialog?: boolean} = {}) {
    const dialog: any = options.noDialog ? undefined : {_: 'dialog', peerId, pFlags: options.marked ? {spam: true} : {}};
    const invokeApi = vi.fn(async() => options.notSpam ?? true);
    const reloadConversation = vi.fn();
    const scheduleHandleNewDialogs = vi.fn();
    const {manager, dispatchEvent, updateListeners} = await makePeerSettingsManager(peerId, ordinarySettings, {
      appMessagesManager: {getDialogOnly: (_peerId: PeerId) => _peerId === peerId ? dialog : undefined, reloadConversation, scheduleHandleNewDialogs}
    });
    (manager as any).apiManager.invokeApi = invokeApi;
    const pushSettings = (settings: PeerSettings) => updateListeners.updatePeerSettings!({_: 'updatePeerSettings', peer, settings});

    return {manager: manager as any, dialog, invokeApi, reloadConversation, scheduleHandleNewDialogs, dispatchEvent, pushSettings};
  }

  test('the mark the settings bring goes on the dialog at once, for the chat list\'s SPAM', async() => {
    const {dialog, pushSettings, scheduleHandleNewDialogs} = await setup();
    pushSettings(spamSettings());
    expect(dialog.pFlags.spam).toBe(true);
    expect(scheduleHandleNewDialogs).toHaveBeenCalledWith(peerId, dialog);
  });

  test('a mark for a chat with no dialog here yet (archived, not loaded) asks for the server\'s dialog', async() => {
    const {pushSettings, reloadConversation} = await setup({noDialog: true});
    pushSettings(spamSettings());
    expect(reloadConversation).toHaveBeenCalledWith(peerId);
  });

  test('settings without the mark, as after the bar is closed, leave it to the server\'s dialog', async() => {
    const {dialog, pushSettings, reloadConversation} = await setup({marked: true});
    pushSettings({_: 'peerSettings', pFlags: {}});
    expect(dialog.pFlags.spam).toBe(true);
    expect(reloadConversation).toHaveBeenCalledWith(peerId);
  });

  // false: a mark another device took off already; uncached: a fetch of the settings is on its way, whose answer
  // the one asked for after Not Spam replaces
  test.each([
    [true, true],
    [false, true],
    [true, false]
  ])('Not Spam answered %s (settings cached: %s) takes the mark off the dialog and the bar off the settings', async(notSpam, cached) => {
    const {manager, dialog, invokeApi, reloadConversation, dispatchEvent} = await setup({marked: true, notSpam});
    if(cached) manager.peerSettings[peerId] = spamSettings();

    await manager.reportNotSpam(peerId);
    await Promise.resolve();

    expect(invokeApi).toHaveBeenCalledWith('messages.reportNotSpam', {peer: {_: 'inputPeerUser', user_id: 30}});
    expect(dialog.pFlags.spam).toBeUndefined();
    expect(manager.peerSettings[peerId].pFlags).toEqual(ordinarySettings.pFlags);
    expect(reloadConversation).not.toHaveBeenCalled();
    expect(dispatchEvent).toHaveBeenLastCalledWith('peer_settings', {peerId, settings: manager.peerSettings[peerId]});
  });
});
