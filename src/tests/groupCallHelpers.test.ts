import {describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  popups: [] as {kind: symbol, destroyed: boolean}[]
}));

vi.mock('@components/popups/indexTsx', () => ({
  default: {getPopups: (kind: symbol) => mocks.popups.filter((popup) => popup.kind === kind)}
}));

import type {InputGroupCall, Updates} from '@layer';
import {GROUP_CALL_POPUP_KIND, isGroupCallPopupShown} from '@components/groupCall/popupKind';
import {findGroupCallChainUpdate} from '@lib/calls/helpers/groupCallUpdates';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';

describe('isGroupCallPopupShown', () => {
  it('counts an open panel, not one on its way out or another kind', () => {
    mocks.popups = [];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: Symbol('other'), destroyed: false}];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: GROUP_CALL_POPUP_KIND, destroyed: true}];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: GROUP_CALL_POPUP_KIND, destroyed: true}, {kind: GROUP_CALL_POPUP_KIND, destroyed: false}];
    expect(isGroupCallPopupShown()).toBe(true);
  });
});

describe('sameInputGroupCall', () => {
  it('compares canonical identity by id rather than access hash representation', () => {
    expect(sameInputGroupCall(
      {_: 'inputGroupCall', id: 42, access_hash: 'old'},
      {_: 'inputGroupCall', id: '42', access_hash: 'new'}
    )).toBe(true);
  });

  it('compares unresolved references only within the same constructor', () => {
    expect(sameInputGroupCall(
      {_: 'inputGroupCallSlug', slug: 'conference'},
      {_: 'inputGroupCallSlug', slug: 'conference'}
    )).toBe(true);
    expect(sameInputGroupCall(
      {_: 'inputGroupCallInviteMessage', msg_id: 10},
      {_: 'inputGroupCallInviteMessage', msg_id: 11}
    )).toBe(false);
    expect(sameInputGroupCall(
      {_: 'inputGroupCallSlug', slug: '42'},
      {_: 'inputGroupCall', id: 42, access_hash: 'hash'}
    )).toBe(false);
  });
});

describe('findGroupCallChainUpdate', () => {
  const call: InputGroupCall.inputGroupCall = {
    _: 'inputGroupCall',
    id: '10',
    access_hash: '20'
  };

  function updateShort(
    updateCall: InputGroupCall.inputGroupCall = call,
    subChainId = 0
  ): Updates.updateShort {
    return {
      _: 'updateShort',
      update: {
        _: 'updateGroupCallChainBlocks',
        call: updateCall,
        sub_chain_id: subChainId,
        blocks: [new Uint8Array([1])],
        next_offset: 1
      },
      date: 0
    };
  }

  it('matches an updateShort by both subchain and canonical call identity', () => {
    expect(findGroupCallChainUpdate(updateShort(), 0, call)).toMatchObject({
      _: 'updateGroupCallChainBlocks',
      sub_chain_id: 0,
      call
    });
    expect(findGroupCallChainUpdate(updateShort(call, 1), 0, call)).toBeUndefined();
    expect(findGroupCallChainUpdate(updateShort({
      _: 'inputGroupCall',
      id: '11',
      access_hash: '21'
    }), 0, call)).toBeUndefined();
  });

  it('requires and validates the preview identity for slug authorization', () => {
    const slug: InputGroupCall.inputGroupCallSlug = {_: 'inputGroupCallSlug', slug: 'invite'};
    expect(findGroupCallChainUpdate(updateShort(), 0, slug)).toBeUndefined();
    expect(findGroupCallChainUpdate(updateShort(), 0, slug, call)).toBeDefined();
  });
});
