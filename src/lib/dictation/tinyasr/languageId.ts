/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {getBases} from '@lib/dictation/tinyasr/catalog';
import {concatPcm, TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';

export const LID_STEPS = [1, 2, 5, 10];
// While listening, require a stronger answer to switch than to start (no ru / uk flip-flop).
export const LID_SWITCH_CONFIDENCE = 0.8;
export const LID_MIN_FINAL_SECONDS = 0.5;
export const LID_FINAL_CONFIDENCE = 0.6;
const LID_MAX_SAMPLES = 30 * TINYASR_SAMPLE_RATE;
export const LID_PAUSE_GROWTH = 0.1;
// Android looks every 700 ms (`LID_PERIOD`) once half a second of audio came since its last look; here by the audio itself, which is live
export const LID_PERIOD = 0.7;
const NOT_SPEECH = new Set(['other', 'nospeech']);

export function getLidMinConfidence(speechSeconds: number) {
  if(speechSeconds < 1) return 2;
  if(speechSeconds < 2) return 0.85;
  if(speechSeconds < 5) return 0.75;
  if(speechSeconds < 10) return 0.6;
  return 0.5;
}

export function getChosenLidOptions(modelIds: string[], languages: string[]) {
  const bases = getBases(languages);
  return bases.length > 1 ? {modelIds, candidates: bases, allowed: bases} : undefined;
}

export function getLidAllowedLanguages(candidates: string[], installed: {languages: string[]}[]) {
  const bases = getBases(candidates);
  const out = [...bases];
  for(const model of installed) {
    const modelBases = getBases(model.languages);
    const sibling = bases.some((base) => base !== 'en' && modelBases.includes(base));
    for(const base of modelBases) {
      if(out.includes(base)) continue;
      if(base === 'en' || !sibling) out.push(base);
    }
  }

  return out;
}

export type LidVerdict = {lang: string, p: number, sure: boolean};

export function getLidVerdict(
  probabilities: Map<string, number> | null | undefined,
  minP: number,
  accepts: (lang: string) => boolean = () => true
): LidVerdict | undefined {
  let lang: string | undefined, p = -1;
  probabilities?.forEach((value, key) => {
    if(value > p) {
      lang = key;
      p = value;
    }
  });

  return lang === undefined ? undefined : {lang, p, sure: !NOT_SPEECH.has(lang) && p >= minP && accepts(lang)};
}

// Like the mobile clients' routeAmong, ignore the long tail, including zeroes left by tinylid_restrict.
function likelyLanguage(probabilities: Map<string, number>, accepts: (lang: string) => boolean) {
  let lang: string | undefined, best = 0;
  probabilities.forEach((p, key) => {
    if(p >= 0.1 && p > best && !NOT_SPEECH.has(key) && accepts(key)) {
      lang = key;
      best = p;
    }
  });
  return lang;
}

// In continuous speech the quietest tenth can itself be speech. Trimming then leaves just a loud
// syllable and its padding. Retry only with some evidence of speech and a full clip that fits TinyLID.
function canCheckOriginal(samples: number, speechSeconds: number) {
  return speechSeconds > 0 && samples >= 2 * TINYASR_SAMPLE_RATE && samples <= LID_MAX_SAMPLES &&
    samples - speechSeconds * TINYASR_SAMPLE_RATE >= FRAME;
}

const FRAME = 480;
const PAD_FRAMES = Math.round(0.2 / 0.03);

function frameDb(energy: number) {
  return 10 * Math.log10(energy / FRAME + 1e-12);
}

/**
 * Which 30 ms frames are speech: louder than the microphone's own noise floor (the quietest tenth, +12 dB, at least
 * -55 dBFS), with 200 ms around them.
 */
function findSpeech(db: Float32Array, frames: number) {
  const keep = new Uint8Array(frames);
  let kept = 0;
  if(!frames) return {keep, kept};
  const floor = db.slice(0, frames).sort()[Math.floor(frames * 0.1)];
  const threshold = Math.max(floor + 12, -55);
  for(let f = 0; f < frames; ++f) {
    if(db[f] <= threshold) continue;
    for(let g = Math.max(0, f - PAD_FRAMES); g <= Math.min(frames - 1, f + PAD_FRAMES); ++g) keep[g] = 1;
  }

  for(let f = 0; f < frames; ++f) kept += keep[f];
  return {keep, kept};
}

export function trimToSpeech(pcm: Float32Array) {
  const frames = Math.floor(pcm.length / FRAME);
  const db = new Float32Array(frames);
  for(let f = 0; f < frames; ++f) {
    let energy = 0;
    for(let i = f * FRAME; i < (f + 1) * FRAME; ++i) energy += pcm[i] * pcm[i];
    db[f] = frameDb(energy);
  }

  const {keep, kept} = findSpeech(db, frames);
  const out = new Float32Array(kept * FRAME);
  let o = 0;
  for(let f = 0; f < frames; ++f) {
    if(!keep[f]) continue;
    out.set(pcm.subarray(f * FRAME, (f + 1) * FRAME), o);
    o += FRAME;
  }

  return out;
}

const DB_FLOOR = -120;
const DB_BINS = 4 * 130;

const MAX_SPEECH_FRAMES = Math.floor(LID_MAX_SAMPLES / FRAME);

type TrackFrame = {pcm: Float32Array, db: number, speech?: boolean};

class SpeechTrack {
  public samples = 0;
  private histogram = new Uint32Array(DB_BINS);
  private measured = 0;
  private floor = Infinity;
  private frame = new Float32Array(FRAME);
  private inFrame = 0;
  private energy = 0;
  private fresh: TrackFrame[] = [];
  private tail: TrackFrame[] = [];
  private padAfter = 0;
  private speechFrames: Float32Array[] = [];
  private original: Float32Array[] | undefined = [];

  public push(chunk: Float32Array) {
    this.samples += chunk.length;
    if(this.samples > LID_MAX_SAMPLES) this.original = undefined;
    for(let i = 0; i < chunk.length;) {
      const take = Math.min(FRAME - this.inFrame, chunk.length - i);
      for(let j = 0; j < take; ++j) {
        const sample = chunk[i + j];
        this.frame[this.inFrame + j] = sample;
        this.energy += sample * sample;
      }

      i += take;
      this.inFrame += take;
      if(this.inFrame < FRAME) continue;
      const db = frameDb(this.energy);
      this.histogram[Math.min(DB_BINS - 1, Math.max(0, Math.floor((db - DB_FLOOR) * 4)))]++;
      ++this.measured;
      this.fresh.push({pcm: this.frame, db});
      this.original?.push(this.frame);
      this.frame = new Float32Array(FRAME);
      this.inFrame = 0;
      this.energy = 0;
    }
  }

  private getFloor() {
    const index = Math.floor(this.measured * 0.1);
    let count = 0, floor = DB_FLOOR;
    for(let bin = 0; bin < DB_BINS; ++bin) {
      count += this.histogram[bin];
      if(count > index) {
        floor = DB_FLOOR + bin / 4;
        break;
      }
    }

    // The noise floor can only fall because a long stretch of speech would otherwise raise it.
    return this.floor = Math.min(this.floor, floor);
  }

  public measure() {
    if(this.fresh.length) {
      const threshold = Math.max(this.getFloor() + 12, -55);
      for(const frame of this.fresh) {
        this.tail.push(frame);
        if(frame.db > threshold) {
          for(let i = Math.max(0, this.tail.length - 1 - PAD_FRAMES); i < this.tail.length; ++i) this.tail[i].speech = true;
          this.padAfter = PAD_FRAMES;
        } else if(this.padAfter > 0) {
          frame.speech = true;
          --this.padAfter;
        }
      }

      this.fresh = [];
      // A later loud frame can still make the last PAD_FRAMES count as speech.
      while(this.tail.length > PAD_FRAMES) {
        const frame = this.tail.shift()!;
        if(frame.speech && this.speechFrames.length < MAX_SPEECH_FRAMES) this.speechFrames.push(frame.pcm);
      }
    }

    let kept = this.speechFrames.length;
    for(const frame of this.tail) if(frame.speech) ++kept;
    return {kept: Math.min(kept, MAX_SPEECH_FRAMES)};
  }

  public speech(limit: number) {
    const frames = [...this.speechFrames, ...this.tail.filter((frame) => frame.speech).map((frame) => frame.pcm)];
    return concatPcm(frames.slice(0, Math.floor(limit / FRAME)));
  }

  public untrimmed() {
    return concatPcm([...(this.original ?? []), this.frame.subarray(0, this.inFrame)]);
  }
}

export type Predict = (speech: Float32Array) => Map<string, number> | null;

export class LanguageDecider {
  private audio = new SpeechTrack();
  private step = 0;
  private nextLookAt = LID_PERIOD * TINYASR_SAMPLE_RATE;
  private lookedAt = 0;
  private answeredAt = 0;
  private last: LidVerdict | undefined;
  public confirmed = false;

  constructor(
    public language: string,
    private predict: Predict,
    private accepts: (lang: string) => boolean = () => true
  ) {}

  public get settled() {
    return this.step >= LID_STEPS.length;
  }

  public get done() {
    return this.settled && this.answeredAt * TINYASR_SAMPLE_RATE >= MAX_SPEECH_FRAMES * FRAME;
  }

  private take(verdict: LidVerdict | undefined) {
    if(!verdict?.sure) return;
    if(this.confirmed && (verdict.lang === this.language || verdict.p < LID_SWITCH_CONFIDENCE)) return;
    this.confirmed = true;
    return this.language = verdict.lang;
  }

  private predictSpeech() {
    return this.predict(this.audio.speech(LID_MAX_SAMPLES));
  }

  public push(chunk: Float32Array): string | undefined {
    this.audio.push(chunk);
    const {samples} = this.audio;
    const stepDue = !this.settled && samples >= LID_STEPS[this.step] * TINYASR_SAMPLE_RATE;
    const lookDue = samples >= this.nextLookAt;
    if(!stepDue && !lookDue) return;

    const seconds = this.audio.measure().kept * FRAME / TINYASR_SAMPLE_RATE;
    const atStep = !this.settled && seconds >= LID_STEPS[this.step];
    if(!atStep && !lookDue) return;

    this.nextLookAt = samples + LID_PERIOD * TINYASR_SAMPLE_RATE;
    const grown = seconds >= LID_STEPS[0] && seconds - this.answeredAt >= LID_PAUSE_GROWTH;
    const asks = grown && (!this.confirmed || seconds - this.lookedAt < LID_PAUSE_GROWTH);
    this.lookedAt = seconds;
    if(!atStep && !asks) return;

    this.answeredAt = seconds;
    while(!this.settled && LID_STEPS[this.step] <= seconds) ++this.step;
    this.last = getLidVerdict(this.predictSpeech(), getLidMinConfidence(seconds), this.accepts);
    return this.take(this.last);
  }

  public finish(): string | undefined {
    this.step = LID_STEPS.length;
    if(this.confirmed && this.last && this.last.p >= LID_FINAL_CONFIDENCE) {
      this.confirmed = this.last.lang === this.language;
      return;
    }

    const seconds = this.audio.measure().kept * FRAME / TINYASR_SAMPLE_RATE;
    let fallback: string | undefined;
    if(!this.confirmed && seconds >= LID_MIN_FINAL_SECONDS) {
      const probabilities = this.predictSpeech();
      const verdict = getLidVerdict(probabilities, LID_FINAL_CONFIDENCE, this.accepts);
      if(!probabilities || !verdict || verdict.lang === 'nospeech') return;
      if(verdict.sure) return this.take(verdict);
      if(verdict.p >= LID_FINAL_CONFIDENCE) return;
      fallback = likelyLanguage(probabilities, this.accepts);
    }

    // An early confident answer can lose its lead as more speech arrives. At stop a majority on the
    // original audio can correct it, but only a confident answer should seed the next recording.
    this.confirmed = false;
    if(canCheckOriginal(this.audio.samples, seconds)) {
      const verdict = getLidVerdict(this.predict(this.audio.untrimmed()), 0.5, this.accepts);
      if(verdict?.sure && verdict.p > 0.5) {
        this.confirmed = verdict.p >= LID_FINAL_CONFIDENCE;
        fallback = verdict.lang;
      }
    }
    if(fallback && fallback !== this.language) return this.language = fallback;
  }
}

export const FILE_LID_HEAD_SECONDS = 90;

export type FileLanguageDecision = {route: 'language', lang: string} | {route: 'default'} | {route: 'none', lang: string};

export function getFileLidSpeech(pcm: Float32Array) {
  const speech = trimToSpeech(pcm.subarray(0, FILE_LID_HEAD_SECONDS * TINYASR_SAMPLE_RATE))
  .subarray(0, LID_MAX_SAMPLES);
  return {speech, seconds: speech.length / TINYASR_SAMPLE_RATE};
}

export function decideFileLanguage(
  probabilities: Map<string, number> | null | undefined,
  speechSeconds: number,
  routes: (lang: string) => boolean
): FileLanguageDecision {
  if(!probabilities?.size || speechSeconds < LID_MIN_FINAL_SECONDS) return {route: 'default'};
  const verdict = getLidVerdict(probabilities, LID_FINAL_CONFIDENCE, routes);
  if(!verdict || verdict.lang === 'nospeech') return {route: 'default'};
  const {lang: top, p, sure} = verdict;
  const lang = sure ? top : p < LID_FINAL_CONFIDENCE && likelyLanguage(probabilities, routes);
  if(lang) return {route: 'language', lang};
  // With many languages installed none may stand out. A leading one we have is no verdict, not a refusal.
  return routes(top) ? {route: 'default'} : {route: 'none', lang: top};
}

export async function detectFileLanguage(
  pcm: Float32Array,
  predict: (audio: Float32Array) => MaybePromise<Map<string, number> | undefined>,
  routes: (lang: string) => boolean,
  previousLanguage?: string
): Promise<FileLanguageDecision & {confirmed?: boolean}> {
  const {speech, seconds} = getFileLidSpeech(pcm);
  const probabilities = seconds >= LID_MIN_FINAL_SECONDS ? await predict(speech) : undefined;
  const decision = decideFileLanguage(probabilities, seconds, routes);
  if(decision.route === 'language' && (probabilities?.get(decision.lang) ?? 0) >= LID_FINAL_CONFIDENCE) {
    return {...decision, confirmed: true};
  }

  // Even a confident "other" is common on the last few words of a sentence cut between video segments.
  if(previousLanguage && routes(previousLanguage)) return {route: 'language', lang: previousLanguage};
  if((seconds < LID_MIN_FINAL_SECONDS || decision.route !== 'default') && canCheckOriginal(pcm.length, seconds)) {
    const raw = getLidVerdict(await predict(pcm), LID_FINAL_CONFIDENCE, routes);
    if(raw?.sure) return {route: 'language', lang: raw.lang, confirmed: true};
  }
  return decision;
}
