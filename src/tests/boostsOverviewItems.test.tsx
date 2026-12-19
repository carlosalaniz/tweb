// @vitest-environment ./src/tests/domEnv.ts
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const stub = vi.hoisted(() => () => ({default: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@components/section', stub);
vi.mock('@components/sliderTab', () => ({SliderSuperTabEventable: class {}}));
vi.mock('@components/rowTsx', stub);
vi.mock('@components/avatarNew', () => ({avatarNew: vi.fn(), AvatarNew: vi.fn()}));
vi.mock('@components/limit', stub);
vi.mock('@components/sidebarRight/tabs/statistics', () => ({
  LoadableList: vi.fn(),
  StatisticsOverviewItems: vi.fn(),
  createLoadableList: vi.fn(),
  MoreButton: vi.fn(),
  makeAbsStats: (value: number) => ({current: value, previous: 0})
}));
vi.mock('@components/popups/boostsViaGifts', () => ({default: vi.fn(), BoostsBadge: vi.fn()}));
vi.mock('@components/button', stub);
vi.mock('@components/sidebarLeft/tabs/inviteLink', () => ({InviteLink: vi.fn()}));
vi.mock('@components/horizontalMenu', () => ({horizontalMenu: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', stub);
vi.mock('@components/icon', stub);
vi.mock('@components/popups/giftLink', stub);
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/popups/payment', () => ({createPaymentPopup: vi.fn()}));
vi.mock('@components/popups/boost', stub);
vi.mock('@components/tabs', stub);

let getBoostsOverviewItems: typeof import('@components/sidebarRight/tabs/boosts')['getBoostsOverviewItems'];
beforeAll(async() => {
  stubBrowserGlobals();
  getBoostsOverviewItems = (await import('@components/sidebarRight/tabs/boosts')).getBoostsOverviewItems;
}, 60_000);

describe('getBoostsOverviewItems', () => {
  const status: any = {_: 'premium.boostsStatus', level: 1, boosts: 3, next_level_boosts: 5};

  it('leaves out the premium audience the server did not send', () => {
    const titles = getBoostsOverviewItems(status).map((item) => item.title);

    expect(titles).toEqual(['BoostsLevel2', 'BoostsExisting', 'BoostsToLevel']);
  });

  it('keeps the premium audience when it is sent', () => {
    const premium_audience = {_: 'statsPercentValue', part: 1, total: 10};

    const items = getBoostsOverviewItems({...status, premium_audience});

    expect(items.map((item) => item.title)).toContain('PremiumSubscribers');
  });
});
