import {lastVisibleSubtitleWord, subtitleLines, subtitleCut, subtitleOpening} from '@lib/mediaPlayer/subtitleCues';

test('only a sustained pause after speech shortens the opening, even for a quiet recording', () => {
  const pcm = new Float32Array(11 * 16000);
  expect(subtitleOpening(pcm)).toBeUndefined();
  pcm.fill(.005);
  pcm.fill(0, 3 * 16000, 3.1 * 16000);
  expect(subtitleOpening(pcm)).toBeUndefined();
  pcm.fill(.0001, 4 * 16000, 4.2 * 16000);
  expect(subtitleOpening(pcm)).toBe(4.1);
});

test('a sentence rolls to the next line, which builds one word at a time and clears during silence', () => {
  const lines = subtitleLines([
    {text: 'One.', start: 0.1, end: 0.5},
    {text: 'Two', start: 0.8, end: 1.1},
    {text: 'three', start: 1.2, end: 1.6},
    {text: 'Four', start: 5, end: 5.2}
  ], 0, 10);
  expect(lines.map(({text}) => text)).toEqual(['One.', 'Two three', 'Four']);
  expect(lines[1].steps).toEqual([{start: 0.8, text: 'Two'}, {start: 1.2, text: 'Two three'}]);
  expect(lines[0].until).toBeGreaterThan(0.8);
  expect(lines[1].until).toBeLessThan(5);
});

test('a long sentence splits before the last word without revealing the next line early', () => {
  const words = 'This is the first line, this is the last line.'.split(' ').map((text, i) => ({
    text, start: i / 2, end: i / 2 + 0.4
  }));
  const lines = subtitleLines(words, 10, 20);
  expect(lines.map(({text}) => text)).toEqual(['This is the first line,', 'this is the last line.']);
  expect(lines[1].steps[0]).toEqual({start: 12.5, text: 'this'});
  expect(lastVisibleSubtitleWord(lines[0], 4)).toBe(4);
});

test('a preview stops after two words or a second and leaves the spoken text alone', () => {
  const [line] = subtitleLines('One two three four five'.split(' ').map((text, i) => ({
    text, start: i === 4 ? 2 : i / 4, end: i === 4 ? 2.2 : i / 4 + .2
  })), 10, 20);
  expect(line.steps[lastVisibleSubtitleWord(line, 0)].text).toBe('One two three');
  expect(line.steps[lastVisibleSubtitleWord(line, 2)].text).toBe('One two three four');
  expect(line.steps[lastVisibleSubtitleWord(line, 3)].text).toBe('One two three four');
  expect(line.steps[2].text).toBe('One two three');
});

test('a word spanning the boundary stays whole; seeking into the overlap finds the same pause', () => {
  const pcm = new Float32Array(12 * 16000).fill(0.5);
  pcm.fill(0, 168000, 169600);
  const cut = subtitleCut(pcm, 160000);
  expect(cut).toBeGreaterThan(168000);
  expect(cut).toBeLessThan(169600);
  expect(subtitleCut(pcm.subarray(160000), 0)).toBe(cut - 160000);
});

test('a cue uses the absolute video clock and keeps punctuation joined at the end of the video', () => {
  const [line] = subtitleLines([
    {text: 'مرحبا', start: 0.25, end: 0.5},
    {text: '!', join: true, start: 0.5, end: 0.6},
    {text: 'Next', start: 0.75, end: 1}
  ], 10.5, 11.25);
  expect(line.steps).toEqual([{start: 10.75, text: 'مرحبا!'}]);
});

test('joined script streams without spaces or empty cues for simultaneous tokens', () => {
  const [line] = subtitleLines([
    {text: '你', start: 0, end: 0.1},
    {text: '好', join: true, start: 0, end: 0.2},
    {text: '世界', join: true, start: 0.25, end: 0.4}
  ], 5, 6);
  expect(line.steps).toEqual([{start: 5, text: '你好'}, {start: 5.25, text: '你好世界'}]);
  expect(lastVisibleSubtitleWord(line, 0)).toBe(1);
});
