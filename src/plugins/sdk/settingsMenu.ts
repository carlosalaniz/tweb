/*
 * Plugin SDK — the Plugins menu.
 *
 * Plugins don't put rows on the main Settings screen themselves. Each one
 * registers its settings page here (`ctx.settingsPage(...)`), and the SDK
 * shows a single "Plugins" row on Settings (slot `settings.sections`) that
 * opens a screen listing every registered page. The row is there only while
 * at least one page is registered.
 *
 * This module holds only the registry; the row and the screen are loaded on
 * demand, so installing a plugin does not pull core's UI graph in.
 */

import {createRoot, createSignal, lazy} from 'solid-js';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import {registerSlot} from '@/plugins/sdk/hooks';

export type PluginSettingsPage = {
  /** Shown as the row's title in the Plugins menu. */
  title: string,
  /** Second line under the title. */
  description?: string,
  icon?: Icon,
  /** The tab the row opens — usually from `scaffoldPluginTab`. */
  tab: SliderSuperTabConstructable,
  /** Lower comes first (default 10); equal ones keep registration order. */
  priority?: number
};

export type PluginSettingsPageEntry = PluginSettingsPage & {owner: string};

const [pages, setPages] = createRoot(() => createSignal<PluginSettingsPageEntry[]>([]));

/** Reactive list of the registered pages, in menu order. */
export const getSettingsPages = pages;

const loadMenuRow = () => import('@/plugins/sdk/pluginsSettingsEntry');
const PluginsSettingsEntry = lazy(loadMenuRow);

let removeMenuRow: (() => void) | undefined;

export function registerSettingsPage(page: PluginSettingsPage, owner = 'anonymous'): () => void {
  const entry: PluginSettingsPageEntry = {...page, owner};
  setPages((list) => [...list, entry].sort((a, b) => (a.priority ?? 10) - (b.priority ?? 10)));
  if(!removeMenuRow) {
    // warm the module, so the row is ready by the time Settings opens
    loadMenuRow().catch(() => {});
    removeMenuRow = registerSlot('settings.sections', PluginsSettingsEntry, {owner: 'sdk'});
  }

  return () => {
    const list = pages();
    if(!list.includes(entry)) return;
    setPages(list.filter((e) => e !== entry));
    if(!pages().length) {
      removeMenuRow?.();
      removeMenuRow = undefined;
    }
  };
}
