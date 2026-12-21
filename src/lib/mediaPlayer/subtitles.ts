import {getTranscriptionErrorText} from '@components/audioTranscription';
import {animateValue, simpleEasing} from '@helpers/animateValue';
import lastItem from '@helpers/array/lastItem';
import createTextBackgroundPath, {type TextBackgroundLine} from '@helpers/createTextBackgroundPath';
import liteMode from '@helpers/liteMode';
import {escapeHtmlText} from '@helpers/string/encodeEntities';
import {getTranscriptionFailure, prepareFileTranscription} from '@lib/dictation/messageTranscription';
import {TinyAsrFileError, transcribeTinyAsrFile} from '@lib/dictation/tinyasr';
import type {TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import type {TranscriptionFailure} from '@lib/dictation/transcriptionTypes';
import {openSubtitleAudio, type SubtitleSource} from '@lib/mediaPlayer/subtitleAudio';
import {SUBTITLE_OVERLAP, lastVisibleSubtitleWord, subtitleLines, subtitleCut, subtitleOpening, type SubtitleLine} from '@lib/mediaPlayer/subtitleCues';
import {createSubtitleCaption} from '@lib/mediaPlayer/subtitlePosition';

const SEGMENT = 10;

type TimedLine = {line: SubtitleLine, cues: VTTCue[], previous?: SubtitleLine};

function measureSubtitleLines(rows: HTMLElement, size: DOMRectReadOnly, rolling: boolean) {
  const box = rows.getBoundingClientRect();
  if(!box.width || !box.height) return;
  const scale = size.width / box.width;
  const lines: TextBackgroundLine[] = [];
  let top: number | undefined;
  let line: TextBackgroundLine | undefined;
  for(const row of rows.children) {
    if(!row.firstElementChild) continue;
    for(const rect of row.firstElementChild.getClientRects()) {
      const left = (rect.left - box.left) * scale;
      const right = (rect.right - box.left) * scale;
      // Mixed-direction text can have several fragments on the same line.
      if(line && rect.top === top) {
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
      } else {
        top = rect.top;
        line = {left, right, height: 0};
        lines.push(line);
      }
    }
  }
  if(!lines.length) return;
  // The clipped lines above the window must not round the top edge inwards.
  const height = size.height / lines.length;
  const visible = lines.slice(rolling ? -3 : -2);
  for(const line of visible) line.height = height;
  return visible;
}

function createSubtitleBackground(stack: HTMLElement, signal: AbortSignal) {
  let edges: number[] | undefined;
  let height: number | undefined;
  let cancel: VoidFunction | undefined;
  signal.addEventListener('abort', () => cancel?.(), {once: true});
  return (size: DOMRectReadOnly, rolling: boolean, updating: boolean) => {
    const lines = measureSubtitleLines(stack, size, rolling);
    if(!lines) return;
    const last = lastItem(lines);
    if(!last) return;
    cancel?.();
    const sameLine = updating && height === size.height;
    height = size.height;
    stack.style.setProperty('--subtitle-offset', `${height - lines.length * last.height}px`);
    const draw = (positions: number[]) => {
      edges = positions;
      [last.left, last.right] = positions;
      const radius = Math.min(last.height * .22, ...lines.map(({left, right}) => (right - left) / 2));
      const path = createTextBackgroundPath(lines, radius);
      stack.style.setProperty('--subtitle-path', `path('${path.join(' ')}')`);
    };
    // Interpolating SVG arcs flips their sweep halfway, not when the
    // growing line actually overtakes its neighbour.
    const to = [last.left, last.right];
    if(sameLine && edges && liteMode.isAvailable('animations')) {
      cancel = animateValue(edges, to, 130, draw, {easing: simpleEasing});
    } else draw(to);
  };
}

function createSubtitleTrack(video: HTMLVideoElement, label: string, language: string, status: HTMLElement, signal: AbortSignal) {
  const element = video.ownerDocument.createElement('track');
  element.kind = 'captions';
  element.label = label;
  if(language) element.srclang = language;
  video.append(element);
  const track = element.track;
  // The video clock drives cue changes even while seeking or changing speed. The inline
  // copy clears our controls; the native player can only show the track itself.
  const layer = status.parentElement!;
  const caption = createSubtitleCaption(layer, signal);
  const stack = video.ownerDocument.createElement('div');
  stack.className = 'ckin__subtitle-rows';
  const drawBackground = createSubtitleBackground(stack, signal);
  const steps = new WeakMap<TextTrackCue, {row: TimedLine, index: number}>();
  const segments = new Map<number, {first: TimedLine, last: TimedLine}>();
  let current: TimedLine | undefined;
  let bottom: ReturnType<typeof makeRow> | undefined;
  let slide: Animation | undefined;
  let shift: Animation | undefined;
  let carried: {text: HTMLElement, left: number} | undefined;
  // When the widest row rolls off, the remaining words must stay where they were.
  let width = 0;
  let updating = false;
  const observer = new ResizeObserver(([entry]) => {
    // The removal is observed, and this runs again with the size the caption then has.
    if(bottom?.fit()) return;
    const oldWidth = width;
    width = entry.contentRect.width;
    if(!width) return;
    // The player clamps a dragged caption at either edge. Measure the carried
    // line's actual displacement rather than assuming half the width change.
    const dx = carried && width > oldWidth ? carried.left - carried.text.getBoundingClientRect().left : 0;
    carried = undefined;
    drawBackground(entry.contentRect, !!slide, updating);
    updating = false;
    if(Math.abs(dx) >= 1) {
      shift = stack.animate({translate: [`${dx}px`, '0px']}, {duration: 260, easing: 'ease-in-out'});
    }
  });
  // A new word can change the contour without resizing the reserved box.
  // Re-observing measures its fragments after layout, before the same paint.
  const redraw = () => {
    observer.unobserve(stack);
    observer.observe(stack);
  };
  let font = layer.style.getPropertyValue('--subtitle-font');
  const changes = new MutationObserver((records) => {
    const next = layer.style.getPropertyValue('--subtitle-font');
    if(next !== font || records.some(({type}) => type === 'childList')) redraw();
    font = next;
  });
  changes.observe(stack, {childList: true, subtree: true});
  changes.observe(layer, {attributeFilter: ['style']});
  video.ownerDocument.fonts.addEventListener('loadingdone', redraw, {signal});
  signal.addEventListener('abort', () => {
    slide?.cancel();
    shift?.cancel();
    changes.disconnect();
    observer.disconnect();
  }, {once: true});
  const makeRow = (line: SubtitleLine, index?: number) => {
    const row = video.ownerDocument.createElement('div');
    row.className = 'ckin__subtitle-line';
    row.dir = 'auto';
    row.dataset.line = line.text;
    const text = video.ownerDocument.createElement('span');
    text.className = 'ckin__subtitle-text';
    let spoken = -1;
    const show = (index = line.steps.length - 1) => {
      const last = lastVisibleSubtitleWord(line, index);
      while(text.childElementCount > last + 1 && text.lastElementChild) text.lastElementChild.remove();
      // Keep the preview nodes when they're spoken so an unfinished fade
      // continues from its current opacity, even at high playback rates.
      for(let i = Math.min(spoken, index) + 1; i <= last; ++i) {
        let word = text.children[i];
        if(!word) {
          word = video.ownerDocument.createElement('span');
          word.className = 'ckin__subtitle-word';
          word.textContent = line.steps[i].text.slice(line.steps[i - 1]?.text.length);
          text.append(word);
        }
        if(word.classList.toggle('ckin__subtitle-preview', i > index)) word.setAttribute('aria-hidden', 'true');
        else word.removeAttribute('aria-hidden');
      }
      spoken = index;
    };
    // A narrow player or a large font can wrap the coming words onto lines of their own,
    // and only two lines are shown: the word being spoken must stay one of them.
    // Reads every fragment (a long word can itself be broken over lines) before it removes anything.
    const fit = () => {
      const tops = Array.from(text.children).slice(Math.max(spoken, 0))
      .map((word) => Array.from(word.getClientRects(), (rect) => Math.round(rect.top)));
      let kept = tops.length;
      while(kept > 1 && new Set(tops.slice(0, kept).flat()).size > 2) --kept;
      for(let i = tops.length; i > kept; --i) text.lastElementChild?.remove();
      return kept < tops.length;
    };
    if(index === undefined) text.textContent = line.text;
    else show(index);
    row.append(text);
    return {row, text, show, fit};
  };
  const render = () => {
    const activeCue = track.mode === 'hidden' ? track.activeCues?.[0] : undefined;
    const step = activeCue && steps.get(activeCue);
    updating = !!step && current === step.row && !video.ownerDocument.hidden;
    if(step && current === step.row && bottom) {
      bottom.show(step.index);
      return;
    }
    const continues = step && step.row.previous && current?.line === step.row.previous;
    const rollingFrom = continues && !video.paused && !video.seeking &&
      !video.ownerDocument.hidden && liteMode.isAvailable('motion') ? bottom : undefined;
    carried = rollingFrom ? {text: rollingFrom.text, left: rollingFrom.text.getBoundingClientRect().left} : undefined;
    shift?.cancel();
    if(slide) {
      slide.onfinish = null;
      slide.cancel();
      slide = undefined;
      if(stack.childElementCount > 2) stack.firstElementChild?.remove();
    }
    if(!step) {
      current = undefined;
      caption.style.minWidth = '';
      stack.remove();
      stack.replaceChildren();
      return;
    }
    const {line, previous} = step.row;
    caption.style.minWidth = continues && width ? `min(90%, ${width}px)` : '';
    current = step.row;
    const next = makeRow(line, step.index);
    if(!stack.parentElement) caption.append(stack);
    if(rollingFrom) {
      const outgoing = rollingFrom.row.previousElementSibling;
      outgoing?.setAttribute('aria-hidden', 'true');
      // At high playback rates the last word of the old line can arrive in the same frame.
      rollingFrom.show();
      stack.append(next.row);
      slide = stack.animate({transform: ['translateY(1lh)', 'translateY(0)']}, {duration: 140, easing: 'ease-out'});
      slide.onfinish = () => {
        slide = undefined;
        if(outgoing) outgoing.remove();
        else redraw();
      };
    } else if(previous) stack.replaceChildren(makeRow(previous).row, next.row);
    else stack.replaceChildren(next.row);
    bottom = next;
  };
  // A seek can fill two neighbouring segments in either order. Join the rows
  // across that cut just as within a segment, but never across a silence.
  const link = (before: TimedLine | undefined, after: TimedLine | undefined) => {
    if(!before || !after || before.line.until <= after.cues[0].startTime) return;
    const lastCue = lastItem(before.cues);
    if(lastCue) lastCue.endTime = after.cues[0].startTime;
    after.previous = before.line;
    const prefix = escapeHtmlText(before.line.text) + '\n';
    for(const cue of after.cues) cue.text = prefix + cue.text;
    if(current === after) stack.prepend(makeRow(before.line).row);
  };
  const begin = (index: number, start: number, end: number) => {
    const before = segments.get(index - 1)?.last;
    const rows: TimedLine[] = [];
    // A seek or a dictation can interrupt a file between two final phrases.
    const rollback = () => {
      if(before && rows[0]?.previous) {
        const lastCue = lastItem(before.cues);
        if(lastCue) lastCue.endTime = before.line.until;
      }
      for(const row of rows) {
        for(const cue of row.cues) track.removeCue(cue);
      }
      rows.length = 0;
    };
    const onWords = (words: TinyAsrWord[], attempt: AbortSignal) => {
      const lines = subtitleLines(words, start, end);
      if(!lines.length) return;
      if(!rows.length) attempt.addEventListener('abort', rollback, {once: true});
      for(const line of lines) {
        const row: TimedLine = {line, cues: []};
        line.steps.forEach(({start, text}, i) => {
          const until = line.steps[i + 1]?.start ?? line.until;
          const cue = new VTTCue(start, until, escapeHtmlText(text));
          row.cues.push(cue);
          steps.set(cue, {row, index: i});
        });
        link(lastItem(rows) ?? before, row);
        for(const cue of row.cues) track.addCue(cue);
        rows.push(row);
      }
    };
    const finish = () => {
      const last = lastItem(rows);
      if(!last) return;
      link(last, segments.get(index + 1)?.first);
      segments.set(index, {first: rows[0], last});
    };
    // An error shown in the caption's place must not share it with the phrase before, still held on screen.
    const endHold = () => {
      const lastCue = before && lastItem(before.cues);
      if(lastCue) lastCue.endTime = Math.min(lastCue.endTime, start);
    };
    return {onWords, finish, rollback, endHold};
  };
  const native = () => {
    track.mode = 'showing';
    render();
  };
  const inline = () => {
    track.mode = 'hidden';
    render();
  };
  const fullscreen = 'webkitDisplayingFullscreen' in video && video.webkitDisplayingFullscreen;
  if(fullscreen || video.ownerDocument.pictureInPictureElement === video) native();
  else inline();
  track.addEventListener('cuechange', render, {signal});
  video.addEventListener('webkitbeginfullscreen', native, {signal});
  video.addEventListener('webkitendfullscreen', inline, {signal});
  video.addEventListener('enterpictureinpicture', native, {signal});
  video.addEventListener('leavepictureinpicture', inline, {signal});
  signal.addEventListener('abort', () => {
    track.mode = 'disabled';
    element.remove();
    caption.remove();
  }, {once: true});
  // Not `track.cues`: it is null once a native player has switched the track off.
  return {begin, hasCues: () => segments.size > 0};
}

export async function startSubtitles({video, source, getDuration, label, language, explicit, signal, status, ready, fail, cancel}: {
  video: HTMLVideoElement,
  source: SubtitleSource,
  getDuration: () => number,
  label: string,
  language: string,
  // False when a remembered choice turns captions on: the models download only if automatic downloads
  // allow it, and a failure to get ready ends quietly.
  explicit: boolean,
  signal: AbortSignal,
  status: HTMLElement,
  ready: () => void,
  fail: (message: HTMLElement) => void,
  cancel: () => void
}) {
  const onError = (error: unknown) => {
    if(signal.aborted) return;
    const failure = getTranscriptionFailure(error);
    fail(getTranscriptionErrorText(failure === 'aborted' ? {reason: 'failed'} : failure));
  };
  try {
    const open = () => openSubtitleAudio(source, signal);
    const prepare = () => prepareFileTranscription(signal, undefined, language, explicit);
    // A click finds out what the video has before any model is downloaded for it. A remembered
    // choice reads nothing of the video until the models are there.
    const [read, plan] = explicit ?
      [await open(), await prepare()] as const :
      await prepare().then(async(plan) => [await open(), plan] as const).catch(() => [] as const);
    signal.throwIfAborted();
    if(!read || !plan) return cancel();

    const {begin, hasCues} = createSubtitleTrack(video, label, language, status, signal);
    const done = new Map<number, {failure?: TranscriptionFailure, language?: string}>();
    const cuts = new Map<number, number>([[0, 0]]);
    let first = SEGMENT;
    const baseTime = (index: number) => index ? first + (index - 1) * SEGMENT : 0;
    let displayed: number | undefined;
    let task: AbortController | undefined;
    let loading: number | undefined;
    let skipped: number | undefined;
    signal.addEventListener('abort', () => task?.abort(), {once: true});

    const generate = async(index: number, signal: AbortSignal) => {
      const duration = getDuration();
      const base = baseTime(index);
      const pcm = await read(base, Math.min(baseTime(index + 1) + SUBTITLE_OVERLAP, duration), signal);
      signal.throwIfAborted();
      const sample = (time: number) => Math.round((time - base) * TINYASR_SAMPLE_RATE);
      const boundary = (i: number) => {
        const time = baseTime(i);
        if(time >= duration) return duration;
        let cut = cuts.get(i);
        if(cut === undefined) {
          cut = base + subtitleCut(pcm, sample(time)) / TINYASR_SAMPLE_RATE;
          cuts.set(i, cut);
        }
        return cut;
      };
      const start = boundary(index);
      // Once a seek has established any later cut, the grid must stay put.
      const opening = !index && cuts.size === 1 && duration > SEGMENT ? subtitleOpening(pcm) : undefined;
      const previousLanguage = done.get(index - 1)?.language;
      const recognize = async(end: number) => {
        const segment = begin(index, start, end);
        try {
          const {confirmedLanguage} = await transcribeTinyAsrFile(pcm.subarray(sample(start), sample(end)), {
            ...plan, signal, previousLanguage, onWords: segment.onWords
          });
          signal.throwIfAborted();
          segment.finish();
          return {language: confirmedLanguage || previousLanguage};
        } catch(error) {
          segment.rollback();
          const result = getTranscriptionFailure(error);
          if(result === 'aborted' || (result.reason !== 'language' && result.reason !== 'no-speech')) throw error;
          if(result.reason === 'language') segment.endHold();
          return {language: previousLanguage, failure: result};
        }
      };
      // A few words can sound like an unsupported language. Retry with full context.
      let result = opening && video.currentTime < opening ? await recognize(opening) : undefined;
      if(opening && result && !result.failure) {
        first = opening;
        cuts.set(1, first);
      } else {
        result = await recognize(boundary(index + 1));
      }
      done.set(index, {language: result.language, failure: result.failure?.reason === 'language' ? result.failure : undefined});
      if(!hasCues() && baseTime(done.size) >= duration && !Array.from(done.values()).some(({failure}) => failure)) {
        throw new TinyAsrFileError('no-speech');
      }
    };

    const position = () => {
      const time = video.currentTime;
      const index = time < first ? 0 : 1 + Math.floor((time - first) / SEGMENT);
      return time < (cuts.get(index) ?? baseTime(index) + SUBTITLE_OVERLAP) ? index - 1 : index;
    };
    const update = () => {
      if(video.seeking) return;
      const duration = getDuration();
      if(!duration) return ready();
      const current = position();
      if(done.has(current) || baseTime(current) >= duration) {
        if(displayed !== current) {
          displayed = current;
          const failure = done.get(current)?.failure;
          if(failure) status.replaceChildren(getTranscriptionErrorText(failure));
          else if(status.firstChild) status.replaceChildren();
          ready();
        }
      } else if(displayed !== undefined) {
        displayed = undefined;
        if(status.firstChild) status.replaceChildren();
      }
      const candidate = done.has(current) ? current + 1 : current;
      const start = baseTime(candidate) >= duration || done.has(candidate) || (candidate === skipped && candidate !== current) ?
        undefined : candidate;
      if(start === loading) return;
      task?.abort();
      loading = start;
      if(start === undefined) return;
      const {signal} = task = new AbortController();
      generate(start, signal).then(() => {
        if(!signal.aborted) update();
      }, (error) => {
        if(signal.aborted) return;
        const failure = getTranscriptionFailure(error);
        // A seek back can have left this task reading ahead of where playback is now.
        if(start === position() || (failure !== 'aborted' && failure.reason === 'no-speech')) return onError(error);
        // The captions on screen are fine. The segment read ahead is asked for again when playback gets to it.
        skipped = start;
        loading = undefined;
        update();
      });
    };
    video.addEventListener('timeupdate', update, {signal});
    video.addEventListener('seeked', update, {signal});
    video.addEventListener('durationchange', update, {signal});
    update();
  } catch(error) {
    onError(error);
  }
}
