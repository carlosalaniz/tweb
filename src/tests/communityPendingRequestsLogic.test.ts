// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {CommunityPeerRequest} from '@layer';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  hideToast: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn(),
  peers: {} as Record<PeerId, any>,
  PendingRequestsTab: class {}
}));

vi.mock('@components/toast', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/toast')>(),
  hideToast: mocks.hideToast,
  toast: mocks.toast,
  toastNew: mocks.toastNew
}));
vi.mock('@lib/apiManagerProxy', async() => {
  const {createApiManagerProxyMock} = await import('@/tests/mocks/apiManagerProxy');
  return {
    default: createApiManagerProxyMock({
      getPeer: (peerId: PeerId) => mocks.peers[peerId]
    })
  };
});
vi.mock('@lib/appImManager', () => ({
  default: {
    setInnerPeer: vi.fn()
  }
}));
vi.mock('@components/popups/communityPrivateChat', () => ({
  default: vi.fn()
}));
vi.mock('@components/solidJsTabs/tabs', () => ({
  AppCommunityPendingRequestsTab: mocks.PendingRequestsTab
}));

import createCommunityPendingRequestActions from '@components/communities/communityPendingRequestActions';
import {
  getCommunityRequestOpenPeerId,
  isCommunityRequestPrivate
} from '@components/communities/communityRequestNavigation';
import openCommunityPendingRequests from '@components/communities/openCommunityPendingRequests';
import * as mockedTabs from '@components/solidJsTabs/tabs';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  tabs: {...mockedTabs} as any
});

describe('community pending request actions', () => {
  const request = (channelId: ChatId): CommunityPeerRequest => ({
    _: 'communityPeerRequest',
    pFlags: {visible: true},
    peer: {_: 'peerChannel', channel_id: channelId},
    requested_by: 1,
    date: 1
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('restores a staged row and skips the RPC when Undo is clicked', () => {
    const apply = vi.fn().mockResolvedValue(undefined);
    let actions!: ReturnType<typeof createCommunityPendingRequestActions>;
    const dispose = createRoot((dispose) => {
      actions = createCommunityPendingRequestActions({
        apply,
        onError: vi.fn()
      });
      return dispose;
    });
    const value = request(10 as ChatId);
    const peerId = (10 as ChatId).toPeerId(true);

    actions.stage(value, false);

    expect(actions.stagedPeerIds().has(peerId)).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    const [content, onClose] = mocks.toast.mock.calls[0];
    content.querySelector('a').click();
    onClose();

    expect(actions.stagedPeerIds().has(peerId)).toBe(false);
    expect(mocks.hideToast).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    dispose();
  });

  it('commits after the Undo toast closes and flushes on cleanup', async() => {
    const apply = vi.fn().mockResolvedValue(undefined);
    let actions!: ReturnType<typeof createCommunityPendingRequestActions>;
    const dispose = createRoot((dispose) => {
      actions = createCommunityPendingRequestActions({
        apply,
        onError: vi.fn()
      });
      return dispose;
    });
    const first = request(10 as ChatId);
    const second = request(11 as ChatId);

    actions.stage(first, true);
    const onFirstClose = mocks.toast.mock.calls[0][1];
    onFirstClose();
    await actions.flush();

    expect(apply).toHaveBeenCalledWith(first, true);

    actions.stage(second, false);
    dispose();
    await vi.waitFor(() => {
      expect(apply).toHaveBeenCalledWith(second, false);
    });
  });
});

describe('Community pending request navigation', () => {
  const channelId = 10 as ChatId;
  const peerId = channelId.toPeerId(true);
  const requesterId = (20 as UserId).toPeerId(false);
  const makeRequest = (visible = true): CommunityPeerRequest => ({
    _: 'communityPeerRequest',
    pFlags: visible ? {visible: true} : {},
    peer: {_: 'peerChannel', channel_id: channelId},
    requested_by: requesterId.toUserId(),
    date: 1
  });

  beforeEach(() => {
    mocks.peers = {
      [requesterId]: {
        _: 'user',
        id: requesterId.toUserId(),
        pFlags: {}
      }
    };
  });

  it('opens a public suggested chat even when it is proposed as hidden', () => {
    mocks.peers[peerId] = {
      _: 'channel',
      id: channelId,
      pFlags: {left: true},
      username: 'public_group'
    };
    const request = makeRequest(false);

    expect(isCommunityRequestPrivate(request)).toBe(false);
    expect(getCommunityRequestOpenPeerId(request)).toBe(peerId);
  });

  it('keeps a visible invite-only forum openable', () => {
    mocks.peers[peerId] = {
      _: 'channel',
      id: channelId,
      pFlags: {forum: true, left: true}
    };
    const request = makeRequest();

    expect(isCommunityRequestPrivate(request)).toBe(false);
    expect(getCommunityRequestOpenPeerId(request)).toBe(peerId);
  });

  it('keeps an invite-only chat openable for its members', () => {
    mocks.peers[peerId] = {
      _: 'channel',
      id: channelId,
      pFlags: {}
    };
    const request = makeRequest(false);

    expect(isCommunityRequestPrivate(request)).toBe(false);
    expect(getCommunityRequestOpenPeerId(request)).toBe(peerId);
  });

  it('routes a hidden inaccessible invite-only chat through its owner', () => {
    mocks.peers[peerId] = {
      _: 'channel',
      id: channelId,
      pFlags: {left: true}
    };
    const request = makeRequest(false);

    expect(isCommunityRequestPrivate(request)).toBe(true);
    expect(getCommunityRequestOpenPeerId(request)).toBe(requesterId);
  });
});

describe('openCommunityPendingRequests', () => {
  let closeTabsUntilTab: ReturnType<typeof vi.fn>;
  let createTab: ReturnType<typeof vi.fn>;
  let open: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    closeTabsUntilTab = vi.fn().mockResolvedValue(true);
    open = vi.fn().mockResolvedValue(undefined);
    createTab = vi.fn(() => ({open}));
  });

  it('slices the stack to an existing tab for the same community', async() => {
    const existingTab = new mocks.PendingRequestsTab() as any;
    existingTab.payload = {communityId: 10 as ChatId};
    const slider = {
      closeTabsUntilTab,
      createTab,
      getHistory: () => [existingTab]
    } as any;

    await openCommunityPendingRequests({
      slider,
      communityId: 10 as ChatId
    });

    expect(closeTabsUntilTab).toHaveBeenCalledWith(existingTab);
    expect(createTab).not.toHaveBeenCalled();
  });

  it('opens a tab when only another community has one in the stack', async() => {
    const otherTab = new mocks.PendingRequestsTab() as any;
    otherTab.payload = {communityId: 11 as ChatId};
    const slider = {
      closeTabsUntilTab,
      createTab,
      getHistory: () => [otherTab]
    } as any;

    await openCommunityPendingRequests({
      slider,
      communityId: 10 as ChatId
    });

    expect(closeTabsUntilTab).not.toHaveBeenCalled();
    expect(createTab).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith({communityId: 10 as ChatId});
  });
});
