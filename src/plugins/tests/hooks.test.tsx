// @vitest-environment jsdom
import {render} from 'solid-js/web';
import {addFilter, applyFilter, hasFilters, registerSlot, resetHooks} from '@/plugins/sdk/hooks';
import PluginSlot from '@/plugins/sdk/pluginSlot';

// marker values: the filters below only pass them on or swap them
const A = {_: 'textWithEntities', text: 'a', entities: []} as any;
const B = {_: 'textWithEntities', text: 'b', entities: []} as any;
const ctx = {kind: 'text' as const, text: 'hi', lang: 'en'};
const swap = (v: any) => v === A ? B : A;

describe('plugin SDK filters', () => {
  afterEach(() => resetHooks());

  test('with no filter registered the value passes through untouched', () => {
    const value = Promise.resolve({_: 'textWithEntities', text: 'hi', entities: []} as any);
    expect(applyFilter('translation.result', value, {kind: 'text', text: 'hi', lang: 'en'})).toBe(value);
    expect(hasFilters('translation.result')).toBe(false);
  });

  test('filters run by priority, then registration order', () => {
    const calls: string[] = [];
    addFilter('translation.result', (v) => (calls.push('b'), v), {priority: 10});
    addFilter('translation.result', (v) => (calls.push('a'), v), {priority: 1});
    addFilter('translation.result', (v) => (calls.push('c'), swap(v)), {priority: 10});

    expect(applyFilter('translation.result', A, ctx)).toBe(B);
    expect(calls).toEqual(['a', 'b', 'c']);
  });

  test('a filter receives the context core passes', () => {
    const fn = vi.fn((v: any) => v);
    addFilter('translation.result', fn);
    applyFilter('translation.result', A, ctx);
    expect(fn).toHaveBeenCalledWith(A, ctx);
  });

  test('a throwing filter is skipped and the chain continues', () => {
    addFilter('translation.result', () => {
      throw new Error('boom');
    });
    addFilter('translation.result', swap);
    expect(applyFilter('translation.result', A, ctx)).toBe(B);
  });

  test('the disposer removes only its own filter', () => {
    const off = addFilter('translation.result', () => B);
    addFilter('translation.result', (v) => v);
    off();
    expect(applyFilter('translation.result', A, ctx)).toBe(A);
    off(); // idempotent
    expect(hasFilters('translation.result')).toBe(true);
  });
});

describe('plugin SDK slots', () => {
  afterEach(() => resetHooks());

  test('PluginSlot renders nothing without plugins and reacts to (un)registration', () => {
    const host = document.createElement('div');
    const dispose = render(() => <PluginSlot name="settings.sections" />, host);
    expect(host.innerHTML).toBe('');

    const offB = registerSlot('settings.sections', () => <i>b</i>, {priority: 20});
    const offA = registerSlot('settings.sections', () => <b>a</b>, {priority: 5});
    expect(host.innerHTML).toBe('<b>a</b><i>b</i>');

    offA();
    expect(host.innerHTML).toBe('<i>b</i>');
    offB();
    expect(host.innerHTML).toBe('');
    dispose();
  });
});
