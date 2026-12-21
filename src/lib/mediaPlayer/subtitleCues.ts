import lastItem from '@helpers/array/lastItem';
import getRms from '@helpers/audio/getRms';
import {joinWords, type TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';

export const SUBTITLE_OVERLAP = 1.5;
const HOLD = 1.5;
const LINE_LENGTH = 42;
const FRAME = TINYASR_SAMPLE_RATE / 10;

function power(pcm: Float32Array, start: number, length: number) {
  return getRms(pcm, start, start + length) ** 2;
}

function quietest(pcm: Float32Array, at: number, limit: number, width: number) {
  let best = Infinity, cut = at;
  for(let i = at; i + width <= limit; i += FRAME) {
    const energy = power(pcm, i, width);
    if(energy < best) {
      best = energy;
      cut = i + width / 2;
    }
  }
  return {cut, best};
}

// Forcing a short first segment through continuous speech cost 3–8 points of WER
// on FLEURS. Use a 200 ms pause at least 15 dB below the opening instead.
export function subtitleOpening(pcm: Float32Array) {
  const {cut, best} = quietest(pcm, 3 * TINYASR_SAMPLE_RATE, Math.min(pcm.length, 5 * TINYASR_SAMPLE_RATE), 2 * FRAME);
  if((best + 1e-12) * 10 ** 1.5 <= power(pcm, 0, cut) + 1e-12) return cut / TINYASR_SAMPLE_RATE;
}

// Two decodes can place the same word on opposite sides of a timestamp. Split the audio
// itself, in the quietest 100 ms of the overlap, so the two recognizers never hear it twice.
export function subtitleCut(pcm: Float32Array, at: number) {
  const limit = Math.min(pcm.length, at + SUBTITLE_OVERLAP * TINYASR_SAMPLE_RATE);
  return quietest(pcm, at, limit, FRAME).cut;
}

export type SubtitleLine = {
  text: string,
  steps: {start: number, text: string}[],
  until: number
};

export function lastVisibleSubtitleWord({steps}: SubtitleLine, index: number) {
  const spoken = steps[index];
  let last = index;
  while(last < index + 2 && steps[last + 1]?.start <= spoken.start + 1) ++last;
  return last;
}

// Each step is self-contained: seeking straight into a line must reveal exactly
// the same words as playing through it, without replaying earlier cue events.
export function subtitleLines(words: TinyAsrWord[], start: number, end: number) {
  const lines: SubtitleLine[] = [];
  const sentence: TinyAsrWord[] = [];
  const flush = () => {
    if(!sentence.length) return;
    // Balance the whole sentence in advance. A greedy break can leave a single
    // word on screen for the entire next line.
    const text = joinWords(sentence);
    const target = text.length / Math.ceil(text.length / LINE_LENGTH);
    let boundary = 0, offset = 0, from = 0;
    let line: SubtitleLine | undefined;
    for(const word of sentence) {
      if(offset && !word.join) ++offset;
      if(!line || offset + word.text.length / 2 > boundary) {
        line = {text: '', steps: [], until: 0};
        lines.push(line);
        boundary += target;
        from = offset;
      }
      offset += word.text.length;
      line.text = text.slice(from, offset);
      line.steps.push({start: word.start, text: line.text});
      line.until = Math.max(line.until, word.end + HOLD);
    }
    sentence.length = 0;
  };

  for(const word of words) {
    const at = start + Math.max(0, word.start);
    if(!word.text || at >= end) continue;
    const until = Math.max(at, start + word.end);
    const last = lastItem(sentence);
    if(last && (at <= last.start || (word.join && /^\p{P}+$/u.test(word.text)))) {
      last.text = joinWords([last, word]);
      last.end = Math.max(last.end, until);
      continue;
    }
    if(last && (at >= last.end + HOLD || /[.!?。！？؟]$/u.test(last.text))) flush();
    sentence.push({...word, start: at, end: until});
  }
  flush();
  return lines;
}
