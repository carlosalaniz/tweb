/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import '@helpers/peerIdPolyfill';
import getChatRoutePeer from '@lib/getChatRoutePeer';

describe('getChatRoutePeer', () => {
  it('routes usernames, peer ids, and #/im?p= queries', () => {
    expect(getChatRoutePeer('#@durov', undefined)).toBe('@durov');
    expect(getChatRoutePeer('#1234567', undefined)).toBe('1234567');
    expect(getChatRoutePeer('#-1001234567', undefined)).toBe('-1001234567');
    expect(getChatRoutePeer('#/im', '@durov')).toBe('@durov');
    expect(getChatRoutePeer('#/im', '')).toBeUndefined();
  });

  it('ignores in-page anchors such as the skip link target', () => {
    expect(getChatRoutePeer('#column-center', undefined)).toBeUndefined();
    expect(getChatRoutePeer('#column-left', undefined)).toBeUndefined();
    expect(getChatRoutePeer('#skip-to-content', undefined)).toBeUndefined();
  });

  it('would otherwise resolve those anchors to NaN', () => {
    expect('column-center'.toPeerId()).toBeNaN();
  });
});
