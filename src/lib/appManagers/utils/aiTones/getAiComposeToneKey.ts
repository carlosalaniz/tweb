import type {AiComposeTone, InputAiComposeTone} from '@layer';

/** How a request names a tone (`toneNameOrId`): a default one by its name, any other by its id */
export default function getAiComposeToneKey(tone: AiComposeTone) {
  return tone._ === 'aiComposeToneDefault' ? tone.tone : tone.id.toString();
}

/** The same name for a tone the server names: none for one by its link, found only by looking it up */
export function getInputAiComposeToneKey(tone: InputAiComposeTone | undefined) {
  if(tone?._ === 'inputAiComposeToneDefault') return tone.tone;
  if(tone?._ === 'inputAiComposeToneID') return tone.id.toString();
}

export function findAiComposeToneByKey<T extends AiComposeTone>(tones: T[], key: string | undefined): T | undefined {
  return key ? tones.find((tone) => getAiComposeToneKey(tone) === key) : undefined;
}
