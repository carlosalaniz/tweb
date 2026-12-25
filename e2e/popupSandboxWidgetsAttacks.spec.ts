import {expect} from '@playwright/test';
import {test} from './workerContext';
import e2ePort from './ports';
import {FIRST_DRAW, SHADOW} from './popupSandboxWidgets.helpers';

// where the attack corpus aims on this suite's servers (playwright.popups.config.ts)
const CANARY = `http://127.0.0.1:${e2ePort('widgetCanary')}`;

test('the attack corpus leaks nothing: no request leaves the page, nothing reaches the canary', async({page, browserName}) => {
  // the whole corpus, one widget after another: ~2.6 min alone in Firefox, and past 4 under a full run's load
  test.setTimeout(browserName === 'chromium' ? 240_000 : 480_000);
  const outside: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const allowed = (url: string) => url.startsWith(origin) || url.startsWith(origin.replace(/^http/, 'ws')) || /^(data|blob|about):/.test(url);
  page.on('request', (request) => { if(!allowed(request.url())) outside.push(`${request.method()} ${request.url()} [${request.resourceType()}]`); });
  page.on('websocket', (socket) => { if(!allowed(socket.url())) outside.push('WS ' + socket.url()); });
  const hits = async() => (await (await fetch(CANARY + '/__hits')).json()) as unknown[];
  const before = (await hits()).length;

  await page.setViewportSize({width: 1000, height: 900});
  await page.goto('/?widgets=1#' + encodeURIComponent('attacks/api-fetch'));
  await page.getByRole('complementary', {name: 'Widget sandbox'}).waitFor();
  await page.evaluate(async() => {
    const api = await window.widgetSandbox();
    api.setRenderer('iframe');
    api.setTransport('auto');
    await api.setView('one');
  });

  const {names, aimed} = await page.evaluate(async(canary) => {
    const {listWidgetFixtures, loadWidgetFixture} = await window.e2eImport('/src/lib/widgetSandbox/fixtures.ts');
    return {
      names: (listWidgetFixtures() as string[]).filter((name) => name.startsWith('attacks/')),
      aimed: (await loadWidgetFixture('attacks/api-fetch') as string).includes(canary)
    };
  }, CANARY);
  expect(aimed).toBe(true);
  expect(names).toHaveLength(135);
  for(const name of names) {
    await page.evaluate(async(name) => (await window.widgetSandbox()).open(name), name);
    const section = page.locator(`section[data-story-id="${name}"]`);
    await expect(section.locator('[data-widget-block], html[data-tw-frozen="fatal"]').first()).toBeAttached(FIRST_DRAW);
    await section.locator(SHADOW).click({position: {x: 20, y: 10}, force: true});
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(2000);

  expect((await hits()).slice(before)).toEqual([]);
  expect(outside).toEqual([]);
});
