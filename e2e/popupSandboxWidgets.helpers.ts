import type widgetSandboxApi from '../src/lib/widgetSandbox/debug';

export type WidgetSandboxApi = typeof widgetSandboxApi;

declare global {
  interface Window {
    widgetSandbox: () => Promise<WidgetSandboxApi>
  }
}

export const SHADOW = 'tweb-widget-slot .widget-shadow';
// a widget's first draw: the first one of a page waits for the engine worker's snapshot
export const FIRST_DRAW = {timeout: 20_000};
