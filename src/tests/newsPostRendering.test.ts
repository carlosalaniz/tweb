// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';

vi.mock('@lib/apiManagerProxy', () => ({default: {
  getPeer: (peerId: PeerId) => peerId === (7 as ChatId).toPeerId(true) ? {_: 'channel', id: 7, username: 'Durov', pFlags: {}} : undefined
}}));

import {cutNewsText, NewsBubbles} from '@components/news/bubbleHost';
import {getNewsLinkTarget, isNewsLinkTarget} from '@components/news/linkTarget';
import {getNewsSnippet} from '@components/news/postText';
import type ListenerSetter from '@helpers/listenerSetter';

describe('a search\'s snippet of a post', () => {
  const TEXT = 'The quick brown fox jumps over the lazy dog and then runs far away';

  test('starts at the word more than 12 characters before a match far in, behind an "…", its entities moved', () => {
    const bold = {_: 'messageEntityBold', offset: 53, length: 4} as const;
    expect(getNewsSnippet({message: TEXT, entities: [bold]}, 'Runs')).toEqual({
      message: '…dog and then runs far away',
      entities: [{...bold, offset: 14}]
    });
  });

  test('is cut where the match is in the text itself, whatever its letters become in lower case', () => {
    // Lowercasing `İ` adds a combining dot. Offsets in the lowercased string would overshoot by 20 characters.
    const text = 'İ'.repeat(20) + ' one two three four five six target end';
    expect(getNewsSnippet({message: text, entities: []}, 'target').message).toBe('…four five six target end');
  });

  test('is the text as it is where the match is near its start, or there is none', () => {
    const source = {message: TEXT, entities: [] as any[]};
    expect(getNewsSnippet(source, 'brown')).toBe(source);
    expect(getNewsSnippet(source, 'nowhere')).toBe(source);
  });
});

describe('News bubbles', () => {
  const fakeHost = () => {
    const clicked = vi.fn();
    return {
      clicked,
      render: vi.fn(async() => ({element: document.createElement('div'), promises: [] as Promise<any>[], destroy: vi.fn()})),
      attachClicks: vi.fn((element: HTMLElement, listenerSetter: ListenerSetter) => listenerSetter.add(element)('click', clicked)),
      destroy: vi.fn()
    };
  };

  const post = {key: 'p', message: {mid: 1, peerId: -1} as any, parts: [] as any[]} as any;
  const text = {message: 'text', entities: [] as any[]};

  test('a card takes the bubble drawn ahead for it, as it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const taken = bubbles.take(post, text, 'whole');
    expect(taken).not.toBeInstanceOf(Promise);
    expect(host.render).toHaveBeenCalledTimes(1);
  });

  test('one a card drew there and then is not drawn ahead again while it has it; once it is gone, it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    const taken = await bubbles.take(post, text, 'whole');
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(1);
    taken.destroy();
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(2);
  });

  test('another account\'s host takes the clicks over; what the old one drew goes', async() => {
    const old = fakeHost(), next = fakeHost();
    const bubbles = new NewsBubbles(old as any);
    const list = document.createElement('div');
    bubbles.attachClicks(list);
    list.click();
    expect(old.clicked).toHaveBeenCalledTimes(1);
    await bubbles.prepare(post, text, 'whole');
    const drawn = await old.render.mock.results[0].value;
    bubbles.setHost(next as any);
    await Promise.resolve();
    expect(old.destroy).toHaveBeenCalled();
    expect(drawn.destroy).toHaveBeenCalled();
    expect(bubbles.isHost(next as any)).toBe(true);
    list.click();
    expect(old.clicked).toHaveBeenCalledTimes(1);
    expect(next.clicked).toHaveBeenCalledTimes(1);
  });

  test('one a card took drawn ahead is not drawn ahead again while it has it; once it is gone, it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const taken = bubbles.take(post, text, 'whole') as any;
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(1);
    taken.destroy();
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(2);
  });

  test('a post made anew lets go of what was drawn ahead for the one before', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const drawn = await host.render.mock.results[0].value;
    const edited = {...post, message: {...post.message}};
    expect(bubbles.take(edited, text, 'whole')).toBeInstanceOf(Promise);
    await Promise.resolve();
    expect(drawn.destroy).toHaveBeenCalled();
  });
});

describe('a post cut at Show more', () => {
  test('a bare link the cut runs through keeps its whole address', () => {
    const url = 'https://example.com/very/long/path';
    const message = 'a'.repeat(400) + ' ' + url + ' and more';
    expect(cutNewsText({message, entities: [{_: 'messageEntityUrl', offset: 401, length: url.length}]})).toEqual({
      message: 'a'.repeat(400) + ' https://example.com…',
      entities: [{_: 'messageEntityTextUrl', offset: 401, length: 20, url}]
    });
  });

  test('a mention the cut runs through is left plain', () => {
    const message = 'a'.repeat(410) + ' @durovchannel and more';
    expect(cutNewsText({message, entities: [{_: 'messageEntityMention', offset: 411, length: 13}]})).toEqual({
      message: 'a'.repeat(410) + ' @durovcha…',
      entities: []
    });
  });

  test('a link ending at the cut takes no "…"; what is drawn over it does', () => {
    const message = 'a'.repeat(399) + ' https://t.me/abcdefg and more';
    const bold = {_: 'messageEntityBold', offset: 0, length: 420} as const;
    const link = {_: 'messageEntityUrl', offset: 400, length: 20} as const;
    expect(cutNewsText({message, entities: [bold, link]}).entities).toEqual([{...bold, length: 421}, link]);
  });
});

describe('a link of a News post', () => {
  const anchor = (href: string, onclick?: string) => {
    const element = document.createElement('a');
    element.href = href;
    if(onclick) element.setAttribute('onclick', onclick);
    return element;
  };

  test('names the chat it opens: by its username, or a private one\'s id; none for a link opened otherwise', () => {
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/12', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://t.me/s/Durov', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://durov.t.me/123', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://t.me/c/1234/5', 'im(this)'))).toEqual({chatId: 1234});
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=Durov&post=12', 'tg_resolve(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('tg://privatepost?channel=1234&post=5', 'tg_privatepost(this)'))).toEqual({chatId: 1234});
    const mentionName = anchor('#100');
    mentionName.dataset.follow = '100';
    expect(getNewsLinkTarget(mentionName)).toEqual({peerId: 100});
    const preview = anchor('https://t.me/Durov/12');
    preview.dataset.callback = 'im';
    expect(getNewsLinkTarget(preview)).toEqual({username: 'durov'});
    preview.dataset.callback = 'showMaskedAlert';
    expect(getNewsLinkTarget(preview)).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/+abc', 'joinchat(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://example.com/'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/s/12', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/a/3', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/somebot/myapp', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/Durov?voicechat', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=Durov&story=12', 'tg_resolve(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=bot&startapp=x', 'tg_resolve(this)'))).toBeUndefined();
  });

  test('is that chat only', () => {
    expect(isNewsLinkTarget((7 as ChatId).toPeerId(true), {username: 'durov'})).toBe(true);
    expect(isNewsLinkTarget((8 as ChatId).toPeerId(true), {username: 'durov'})).toBe(false);
    expect(isNewsLinkTarget((1234 as ChatId).toPeerId(true), {chatId: 1234 as ChatId})).toBe(true);
    expect(isNewsLinkTarget(100 as PeerId, {peerId: 100 as PeerId})).toBe(true);
    expect(isNewsLinkTarget(101 as PeerId, {peerId: 100 as PeerId})).toBe(false);
  });
});
