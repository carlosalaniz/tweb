import '@/tests/mocks/chatInputIntegrationUi';

const {stubDefault, stubClass} = vi.hoisted(() => ({
  stubDefault: () => ({default: vi.fn()}),
  stubClass: () => ({default: class {}})
}));

// Stub heavy UI trees imported at top level by appImManager.ts so AppImManager.prototype unit tests do not load the whole app.
vi.mock('@components/chat/chat', () => ({default: class {}, CHAT_SEARCH_KEYS: []}));
vi.mock('@components/chat/bubbles', stubClass);
vi.mock('@components/popups/newMedia', () => ({default: vi.fn(), canSendNewMedia: vi.fn(), getCurrentNewMediaPopup: vi.fn()}));
vi.mock('@components/chat/markupTooltip', () => ({default: {getInstance: () => ({hide: vi.fn()})}}));
vi.mock('@components/chat/dragAndDrop', stubClass);
vi.mock('@components/solidJsTabs/tabs', () => ({AppPrivateSearchTab: class {}}));
vi.mock('@components/call', stubDefault);
vi.mock('@components/chat/bubbles/chatBackground', () => ({default: {}, AppChatBackground: class {}}));
vi.mock('@lib/uiNotificationsManager', () => ({default: {}}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {}}));
vi.mock('@components/call/conferenceJoinPopup', stubDefault);
vi.mock('@components/popups/forward', stubDefault);
vi.mock('@components/sidebarLeft/tabs/background', () => ({AppBackgroundTab: class {}}));
vi.mock('@components/popups/giftPremium', stubDefault);
vi.mock('@lib/internalLinkProcessor', () => ({default: {}}));
vi.mock('@components/stories/viewer', () => ({createStoriesViewerWithPeer: vi.fn()}));
vi.mock('@lib/lottie/lottieLoader', () => ({default: {getAnimation: vi.fn()}}));
vi.mock('@components/peerTitle', stubClass);
vi.mock('@components/requestPhone', stubDefault);
vi.mock('@components/chat/toastCopyRestricted', stubDefault);
vi.mock('@components/wrappers/getChatMembersString', stubDefault);
