// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, test, vi} from 'vitest';
import type {Message} from '@layer';

const MARKUP_TITLE = '<img src=x onerror="window.copiedMarkupRan = true">';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({getPeerTitle: async() => MARKUP_TITLE})
}));
vi.mock('@helpers/date', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/date')>();
  return {
    ...actual,
    formatDate: (date: Date) => {
      const span = document.createElement('span');
      span.textContent = new Intl.DateTimeFormat('en', {dateStyle: 'short', timeStyle: 'short'}).format(date);
      return span;
    }
  };
});

import {createMessageCopyText, createMessageWithPreviousCopyText} from '@components/chat/bubbleParts/adminLogsResolver/copyTextHelpers';

describe('admin log copyTextHelpers', () => {
  test('an admin log copy holds the actor\'s name as text', async() => {
    const message = (text: string): Message.message => ({
      _: 'message',
      id: 1,
      date: 0,
      peer_id: {_: 'peerUser', user_id: 1},
      message: text,
      pFlags: {}
    });
    const results = [
      await createMessageCopyText(0, 1, message('Deleted'), (peerTitle) => `${peerTitle} deleted`),
      await createMessageWithPreviousCopyText(
        0, 1, message('New'), message('Old'), (peerTitle) => `${peerTitle} edited`, () => 'Original'
      )
    ];

    const copied = results.map(({text, html}) => {
      const template = document.createElement('template');
      template.innerHTML = html || '';
      return {text, images: template.content.querySelectorAll('img').length, content: template.content.textContent};
    });

    expect(copied[0].text).toMatch(/\nDeleted$/);
    expect(copied[0].text.startsWith(`${MARKUP_TITLE} deleted [`)).toBe(true);
    expect(copied[0].content).toContain(`${MARKUP_TITLE} deleted [`);
    expect(copied[1].text).toMatch(/\nNew\n\nOriginal:\nOld$/);
    expect(copied[1].content).toContain(`${MARKUP_TITLE} edited [`);
    for(const {images} of copied) {
      expect(images).toBe(0);
    }
  });
});
