import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {afterQuietPeriod} from '@helpers/schedulers/debounce';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('waits for the last scroll, even when scrolling spans the original deadline', () => {
  const fn = vi.fn();
  const scroll = afterQuietPeriod(fn, 200);
  for(let i = 0; i < 50; i++) {
    scroll();
    vi.advanceTimersByTime(16);
  }
  vi.advanceTimersByTime(183);
  expect(fn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('allows a retry from the callback and cancels it on disposal', () => {
  const fn = vi.fn(() => schedule());
  const schedule = afterQuietPeriod(fn, 3000);
  schedule();
  vi.advanceTimersByTime(6000);
  schedule.clearTimeout();
  vi.advanceTimersByTime(6000);
  expect(fn).toHaveBeenCalledTimes(2);
});

it('keeps the sticky date for a jump but lets manual scrolling replace its deadline', () => {
  const hide = vi.fn();
  const scroll = afterQuietPeriod(hide, 1350);
  scroll(500);
  vi.advanceTimersByTime(1849);
  expect(hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(hide).toHaveBeenCalledOnce();
  scroll(500);
  vi.advanceTimersByTime(100);
  scroll();
  vi.advanceTimersByTime(1349);
  expect(hide).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(hide).toHaveBeenCalledTimes(2);
});

it('shortens a jump deadline after the timer has already rearmed', () => {
  const hide = vi.fn();
  const scroll = afterQuietPeriod(hide, 1350);
  scroll();
  vi.advanceTimersByTime(1300);
  scroll(600);
  vi.advanceTimersByTime(100);
  scroll();
  vi.advanceTimersByTime(1349);
  expect(hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(hide).toHaveBeenCalledOnce();
});
