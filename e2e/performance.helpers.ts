import type {Page} from '@playwright/test';

export type TrackedLayer = {layerId: string, width: number, height: number};

export async function layoutCounter(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  return async() => (await cdp.send('Performance.getMetrics')).metrics.find((metric) => metric.name === 'LayoutCount')!.value;
}

export async function trackLayerTree(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let layers: TrackedLayer[] = [];
  cdp.on('LayerTree.layerTreeDidChange', (event: {layers?: TrackedLayer[]}) => {
    if(event.layers) layers = event.layers;
  });
  await cdp.send('LayerTree.enable');
  return {
    cdp,
    getLayers: () => layers.slice(),
    clear: () => {
      layers = [];
    },
    detach: () => cdp.detach()
  };
}
