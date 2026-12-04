import {getSlotComponents, resetHooks} from '@/plugins/sdk/hooks';
import {definePlugin, disposeAllPlugins, installPlugins} from '@/plugins/sdk/plugin';
import {getSettingsPages, registerSettingsPage} from '@/plugins/sdk/settingsMenu';

class TabA {}
class TabB {}

describe('plugins settings menu', () => {
  afterEach(() => {
    disposeAllPlugins();
    resetHooks();
  });

  test('one Plugins row on Settings, there only while a page is registered', () => {
    expect(getSlotComponents('settings.sections')()).toHaveLength(0);

    const offA = registerSettingsPage({title: 'A', tab: TabA as any}, 'a');
    const offB = registerSettingsPage({title: 'B', tab: TabB as any}, 'b');
    expect(getSlotComponents('settings.sections')()).toHaveLength(1);

    offA();
    offA(); // idempotent
    expect(getSlotComponents('settings.sections')()).toHaveLength(1);
    offB();
    expect(getSlotComponents('settings.sections')()).toHaveLength(0);
    expect(getSettingsPages()).toEqual([]);
  });

  test('pages are ordered by priority, then registration', () => {
    const offs = [
      registerSettingsPage({title: 'late', tab: TabA as any, priority: 20}),
      registerSettingsPage({title: 'first', tab: TabA as any}),
      registerSettingsPage({title: 'second', tab: TabB as any})
    ];
    expect(getSettingsPages().map((page) => page.title)).toEqual(['first', 'second', 'late']);
    offs.forEach((off) => off());
  });

  test('a plugin\'s page goes away when the plugin is disposed', async() => {
    const [handle] = await installPlugins([definePlugin({
      id: 'p',
      name: 'P',
      setup(ctx) {
        ctx.settingsPage({title: 'P', tab: TabA as any});
      }
    })]);

    expect(getSettingsPages().map((page) => page.owner)).toEqual(['p']);
    handle.dispose();
    expect(getSettingsPages()).toEqual([]);
    expect(getSlotComponents('settings.sections')()).toHaveLength(0);
  });
});
