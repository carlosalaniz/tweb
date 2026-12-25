// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(() => Promise.resolve()),
  onAdd: vi.fn(),
  onOpenCommunity: vi.fn(),
  onRemove: vi.fn(() => Promise.resolve()),
  openAdd: vi.fn(),
  openCommunity: vi.fn(),
  sectionProps: undefined as any,
  setUser: undefined as ((user: any) => void) | undefined,
  toastNew: vi.fn(),
  useRealLinkSection: false
}));

vi.mock('@components/buttonTsx', () => ({
  default: (props: any) => (
    <button type="button" data-testid={props.text} onClick={props.onClick}>
      {props.text}
    </button>
  )
}));

vi.mock('@components/communities/communityPeerDialogList', () => ({
  CommunityDialogList: (props: any) => (
    <button
      type="button"
      data-testid="community-dialog"
      onClick={() => props.onClick(props.communities[0])}
    />
  )
}));

vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => (
    <button type="button" onClick={props.clickable}>
      {props.children}
    </button>
  );
  Row.Icon = () => <span />;
  Row.Title = (props: any) => <span>{props.children}</span>;
  return {default: Row};
});

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => document.createTextNode(key)
}));

vi.mock('@components/communities/communityLinkSection', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@components/communities/communityLinkSection')>();
  return {
    default: (props: any) => {
      if(mocks.useRealLinkSection) {
        return actual.default(props);
      }

      mocks.sectionProps = props;
      return (
        <div data-linked-community-id={props.linkedCommunityId || ''}>
          <button type="button" data-testid="add" onClick={props.onAdd} />
          <button
            type="button"
            data-testid="open"
            onClick={() => props.onOpenCommunity(props.linkedCommunityId)}
          />
          <button
            type="button"
            data-testid="remove"
            onClick={() => props.onRemove(props.linkedCommunityId)}
          />
        </div>
      );
    }
  };
});

vi.mock('@components/confirmationPopup', () => ({
  default: mocks.confirmationPopup
}));

vi.mock('@components/solidJsTabs/tabs', () => ({
  AppAddGroupToCommunityTab: class {}
}));

vi.mock('@components/toast', () => ({
  toastNew: mocks.toastNew
}));

vi.mock('@lib/appDialogsManager', () => ({
  default: {
    toggleForumTabByPeerId: mocks.openCommunity
  }
}));

vi.mock('@stores/peers', async() => {
  const {createSignal} = await import('solid-js');
  const [user, setUser] = createSignal<any>();
  mocks.setUser = setUser;
  return {
    useUser: () => user
  };
});

import CommunityLinkSection from '@components/communities/communityLinkSection';
import EditBotCommunitySection from '@components/communities/editBotCommunitySection';
import * as mockedTabs from '@components/solidJsTabs/tabs';
import * as mockedAppDialogsManager from '@lib/appDialogsManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appDialogsManager: (mockedAppDialogsManager as any).default,
  tabs: {...mockedTabs} as any
});

describe('CommunityLinkSection', () => {
  let dispose: VoidFunction | undefined;

  beforeEach(() => {
    mocks.useRealLinkSection = true;
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    mocks.useRealLinkSection = false;
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('uses Section and reacts to the linked Community id', async() => {
    const communityId = 30 as ChatId;
    const community = {
      _: 'community',
      id: communityId.toPeerId(true),
      pFlags: {},
      title: 'Test Community'
    } as any;
    const [linkedCommunityId, setLinkedCommunityId] = createSignal<ChatId>();
    const container = document.createElement('div');
    document.body.append(container);
    dispose = render(() => (
      <CommunityLinkSection
        linkedCommunityId={linkedCommunityId()}
        communities={[community]}
        middleware={{} as any}
        caption="Community.Description"
        addIcon="newgroup"
        addText="Community.AddGroup"
        removeText="Community.RemoveGroup"
        onAdd={mocks.onAdd}
        onOpenCommunity={mocks.onOpenCommunity}
        onRemove={mocks.onRemove}
      />
    ), container);

    expect(
      container.querySelector('.sidebar-left-section-container')
    ).not.toBeNull();
    expect(container.textContent).toContain('Community.AddGroup');

    setLinkedCommunityId(communityId);

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="community-dialog"]'))
      .not.toBeNull();
      expect(container.textContent).toContain('Community.RemoveGroup');
    });
    container.querySelector<HTMLButtonElement>(
      '[data-testid="community-dialog"]'
    )!.click();
    expect(mocks.onOpenCommunity).toHaveBeenCalledWith(communityId);
  });
});

describe('EditBotCommunitySection', () => {
  let container: HTMLDivElement;
  let dispose: VoidFunction | undefined;
  let getJoinedCommunities: ReturnType<typeof vi.fn>;
  let getChatFull: ReturnType<typeof vi.fn>;
  let tab: any;
  let togglePeerLink: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useRealLinkSection = false;
    container = document.createElement('div');
    document.body.append(container);
    getJoinedCommunities = vi.fn();
    getChatFull = vi.fn().mockResolvedValue(undefined);
    togglePeerLink = vi.fn().mockResolvedValue(undefined);
    tab = {
      managers: {
        appProfileManager: {getChatFull},
        appCommunitiesManager: {
          getJoinedCommunities,
          togglePeerLink
        }
      },
      middlewareHelper: {
        get: () => (() => true)
      },
      slider: {
        createTab: vi.fn(() => ({open: mocks.openAdd}))
      }
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
  });

  it('reacts to the bot link and delegates add, open and remove actions', async() => {
    const botId = 10 as UserId;
    const peerId = botId.toPeerId(false);
    const communityId = 20 as ChatId;
    const initialUser = {
      _: 'user',
      id: botId,
      pFlags: {bot: true, bot_can_edit: true},
      first_name: 'Test Bot'
    } as any;
    const linkedUser = {
      ...initialUser,
      linked_community_id: communityId.toPeerId(true)
    };
    const community = {
      _: 'community',
      id: communityId.toPeerId(true),
      pFlags: {},
      title: 'Test Community'
    } as any;
    getJoinedCommunities.mockResolvedValue([community]);
    mocks.setUser!(initialUser);

    dispose = render(() => (
      <EditBotCommunitySection
        tab={tab}
        peerId={peerId}
        initialUser={initialUser}
        initialCommunities={[]}
      />
    ), container);

    container.querySelector<HTMLButtonElement>('[data-testid="add"]')!.click();
    expect(mocks.openAdd).toHaveBeenCalledWith({peerId});

    mocks.setUser!(linkedUser);
    await vi.waitFor(() => {
      expect(getJoinedCommunities).toHaveBeenCalledWith(true);
      expect(container.firstElementChild?.getAttribute(
        'data-linked-community-id'
      )).toBe(String(communityId));
    });
    expect(getChatFull).toHaveBeenCalledWith(communityId);

    container.querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    expect(mocks.openCommunity).toHaveBeenCalledWith(
      communityId.toPeerId(true),
      true,
      false
    );

    container.querySelector<HTMLButtonElement>('[data-testid="remove"]')!.click();
    await vi.waitFor(() => {
      expect(togglePeerLink).toHaveBeenCalledWith({
        communityId,
        peerId,
        action: 'deleted'
      });
    });
    expect(mocks.confirmationPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        descriptionLangArgs: ['Test Bot']
      })
    );
    expect(mocks.toastNew).toHaveBeenCalledWith({
      langPackKey: 'Community.BotRemoved'
    });
  });
});
