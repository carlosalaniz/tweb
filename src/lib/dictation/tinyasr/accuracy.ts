import {readStoredChoice} from '@helpers/storedChoice';
import type {TinyAsrBeam} from '@lib/dictation/tinyasr/protocol';

export const ACCURACY_KEY = 'tweb-transcription-accuracy';
export const ACCURACY_LEVELS = ['fast', 'balanced', 'thorough'] as const;
export type AccuracyLevel = typeof ACCURACY_LEVELS[number];
export type RecognitionAccuracy = 'auto' | AccuracyLevel;

export function getRecognitionAccuracy() {
  return readStoredChoice<RecognitionAccuracy>(ACCURACY_KEY, ACCURACY_LEVELS, 'auto');
}

const beams: Record<RecognitionAccuracy, TinyAsrBeam | undefined> = {auto: undefined, fast: 1, balanced: 2, thorough: 4};

export function getRecognitionBeam() {
  return beams[getRecognitionAccuracy()];
}

export function accuracyLevelForBeam(beam: TinyAsrBeam) {
  return ACCURACY_LEVELS.find((level) => beams[level] === beam);
}
