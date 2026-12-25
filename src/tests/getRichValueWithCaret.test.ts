// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorNodes';
import '@helpers/peerIdPolyfill';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';

describe('getRichValueWithCaret: line boundaries', () => {
  test.each([
    ['<span class="quote">Quote</span>', 'Quote'],
    ['<div><span class="quote">Quote</span></div>', 'Quote'],
    ['Before<span class="quote">Quote</span>', 'Before\nQuote'],
    ['<span class="quote">Quote</span>After', 'Quote\nAfter'],
    ['<span class="quote">First</span><span class="quote">Second</span>', 'First\nSecond'],
    ['<span class="quote">First</span><div><br></div><span class="quote">Second</span>', 'First\n\nSecond'],
    ['<span class="quote">Quote</span><div><br></div>', 'Quote\n'],
    ['Text<br>', 'Text\n']
  ])('preserves authored line boundaries without a second container separator: %s', (html, expected) => {
    const input = document.createElement('div');
    input.setAttribute('contenteditable', 'true');
    input.innerHTML = html;
    document.body.append(input);
    try {
      expect(getRichValueWithCaret(input, true, false).value).toBe(expected);
    } finally {input.remove();}
  });
});

describe('getRichElementValue: formatted dates', () => {
  function readBack(originalText: string, shownText: string) {
    const date = document.createElement('span');
    date.classList.add('formatted-date');
    date.dataset.originalText = originalText;
    date.dataset.fakeText = shownText;
    date.textContent = shownText;

    const container = document.createElement('div');
    container.append('on ', date, ' at noon');
    return getRichValueWithCaret(container, true, false);
  }

  it('gives back the message\'s text in place of the date shown', () => {
    const {value, entities} = readBack('1 Jan', 'yesterday');
    expect(value).toBe('on 1 Jan at noon');
    expect(entities).toMatchObject([{_: 'messageEntityFormattedDate', offset: 3, length: 5}]);
  });

  it('gives that text back as it is, dollar signs and all', () => {
    const originalText = '$& $$5 $\'$`';
    const {value, entities} = readBack(originalText, 'yesterday');
    expect(value).toBe(`on ${originalText} at noon`);
    expect(entities).toMatchObject([{_: 'messageEntityFormattedDate', offset: 3, length: originalText.length}]);
  });
});

describe('getRichElementValue: mention anchors', () => {
  function parsePastedHtml(html: string) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return getRichValueWithCaret(doc.body, true, false);
  }

  it('turns a mention with a numeric user id into a messageEntityMentionName', () => {
    const {value, entities} = parsePastedHtml('<a class="follow" data-follow="61004386">Eduard</a> hi');
    expect(value).toBe('Eduard hi');
    expect(entities).toEqual([{_: 'messageEntityMentionName', offset: 0, length: 6, user_id: 61004386}]);
  });

  it.each([
    ['no data-follow', ''],
    ['empty', ' data-follow=""'],
    ['zero', ' data-follow="0"'],
    ['not a number', ' data-follow="abc"'],
    ['negative', ' data-follow="-1"'],
    ['not an integer', ' data-follow="1.5"']
  ])('keeps the text but no entity when data-follow is %s', (_, attr) => {
    const {value, entities} = parsePastedHtml(`<a class="follow"${attr}>text</a>`);
    expect(value).toBe('text');
    expect(entities).toEqual([]);
  });
});
