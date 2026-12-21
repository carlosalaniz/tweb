// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: () => {}, removeEventListener: () => {}}}));
vi.mock('@helpers/dom/shake', () => ({default: () => {}}));

import WalletWordFields, {parseWalletPastedWords} from '@components/wallet/screens/wordFields';

const WORDLIST: ReadonlySet<string> = new Set(['abandon', 'ability', 'able', 'about', 'above', 'act', 'action', 'actor', 'zoo']);
const PHRASE_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
});

function mount(typed: string) {
  const container = document.createElement('div');
  document.body.append(container);
  const [words, setWords] = createSignal<string[]>([]);
  dispose = render(() => (
    <WalletWordFields
      numbers={[1, 2]}
      words={words}
      setWord={(index, word) => setWords((list) => Object.assign([...list], {[index]: word}))}
      wordlist={() => WORDLIST}
      onWords={() => {}}
      onSubmit={() => {}}
      canSubmit={() => false}
    />
  ), container);

  const [first, second] = container.querySelectorAll('input');
  first.focus();
  first.value = typed;
  first.dispatchEvent(new Event('input', {bubbles: true}));
  const options = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
  return {
    words,
    first,
    second,
    options,
    press: (key: string) => first.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})),
    picked: () => options().find((option) => option.getAttribute('aria-selected') === 'true')
  };
}

describe('the suggestions under a word field', () => {
  it('take the first with Enter until another one is picked', () => {
    const field = mount('ab');
    expect(field.options().map((option) => option.textContent)).toEqual(['abandon', 'ability', 'able']);
    expect(field.picked()!.textContent).toBe('abandon');
    expect(field.first.getAttribute('aria-activedescendant')).toBe(field.picked()!.id);

    field.press('Enter');
    expect(field.words()[0]).toBe('abandon');
    expect(document.activeElement).toBe(field.second);
  });

  it('take the one Down and Up moved to, round the end', () => {
    const field = mount('ab');
    field.press('ArrowDown');
    field.press('ArrowDown');
    expect(field.picked()!.textContent).toBe('able');
    expect(field.first.getAttribute('aria-activedescendant')).toBe(field.picked()!.id);

    field.press('ArrowDown');
    expect(field.picked()!.textContent).toBe('abandon');
    field.press('ArrowUp');
    expect(field.picked()!.textContent).toBe('able');

    field.press('Tab');
    expect(field.words()[0]).toBe('able');
    expect(document.activeElement).toBe(field.second);
  });

  it('start over at the first when the word typed changes', () => {
    const field = mount('ab');
    field.press('ArrowDown');
    expect(field.picked()!.textContent).toBe('ability');

    field.first.value = 'abo';
    field.first.dispatchEvent(new Event('input', {bubbles: true}));
    expect(field.options().map((option) => option.textContent)).toEqual(['about', 'above']);
    expect(field.picked()!.textContent).toBe('about');

    field.press('ArrowDown');
    field.press(' ');
    expect(field.words()[0]).toBe('above');
  });

  it('let Tab go on from a word typed in full that starts other words too', () => {
    const field = mount('act');
    expect(field.options().map((option) => option.textContent)).toEqual(['act', 'action', 'actor']);
    expect(field.press('Tab')).toBe(true);
    expect(field.words()[0]).toBe('act');
  });
});

describe('a pasted secret phrase', () => {
  it('splits at whitespace, commas and semicolons, lowercased', () => {
    expect(parseWalletPastedWords('Abandon,ability; able\n\tabout  above')).toEqual(PHRASE_WORDS.slice(0, 5));
  });

  it('drops bullets, dashes and quotes around a word', () => {
    expect(parseWalletPastedWords('• abandon\n- ability\n— "able"\n«about»\n* \'above\'')).toEqual(PHRASE_WORDS.slice(0, 5));
  });

  it('drops every way of numbering a word', () => {
    expect(parseWalletPastedWords('1. abandon 2) ability 3: able (4) about [5] above 6 absent')).toEqual(PHRASE_WORDS.slice(0, 6));
    expect(parseWalletPastedWords('1.abandon 2)ability 3:able (4)about [5]above')).toEqual(PHRASE_WORDS.slice(0, 5));
  });

  it('puts a complete numbered list read row by row from two columns back in order', () => {
    const rows: string[] = [];
    for(let i = 0; i < 6; ++i) rows.push(`${i + 1}. ${PHRASE_WORDS[i]}   ${i + 7}. ${PHRASE_WORDS[i + 6]}`);
    expect(parseWalletPastedWords(rows.join('\n'))).toEqual(PHRASE_WORDS);
  });

  it('keeps the order of a list it cannot sort without guessing', () => {
    const gap = PHRASE_WORDS.map((word, i) => `${i === 3 ? 13 : 12 - i}. ${word}`).join(' ');
    expect(parseWalletPastedWords(gap)).toEqual(PHRASE_WORDS);
    const twice = '1. 2. ' + PHRASE_WORDS.slice(1).map((word, i) => `${i + 3}. ${word}`).join(' ') + ' abandon';
    expect(parseWalletPastedWords(twice)[0]).toBe('ability');
    expect(parseWalletPastedWords('2. ability 1. abandon')).toEqual(['ability', 'abandon']);
  });

  it('gives nothing for text with no words', () => {
    expect(parseWalletPastedWords('  • — 1. ;; ,  ')).toEqual([]);
  });
});
