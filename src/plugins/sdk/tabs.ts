/*
 * Plugin SDK — settings tabs.
 *
 * Plugin tabs are declared outside `solidJsTabs/tabs.ts`, so they stay out of
 * the generated settings-search index (which only scans that file).
 */

import type {Component} from 'solid-js';
import type {LangPackKey} from '@lib/langPack';
import {scaffoldSolidJSTab} from '@components/solidJsTabs/scaffoldSolidJSTab';

/**
 * `scaffoldSolidJSTab` with a plain-text title: plugins have no keys in the
 * language pack, and core's tab header only takes one.
 */
export function scaffoldPluginTab(options: {
  title: string,
  getComponentModule: () => Promise<{default: Component}>
}) {
  const Base = scaffoldSolidJSTab({
    title: options.title as LangPackKey,
    getComponentModule: options.getComponentModule
  });

  return class extends Base {
    public init(payload: void) {
      const promise = super.init(payload);
      // the base sets an i18n element synchronously, before its first await
      this.title.textContent = options.title;
      return promise;
    }
  };
}

export const PluginsSettingsTab = scaffoldPluginTab({
  title: 'Plugins',
  getComponentModule: () => import('@/plugins/sdk/pluginsTabContent')
});
