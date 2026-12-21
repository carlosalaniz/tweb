import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import ctx from '@environment/ctx';
import mapSetNewest from '@helpers/mapSetNewest';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';

import {
  CodeHighlighterMessage,
  CodeHighlighterRequest,
  CodeHighlighterResponse,
  CodeHighlighterTask
} from '@/codeHighlighterShared';

/**
 * Code is detected and tokenized in a worker: a sender's code may make a grammar's patterns backtrack for as long as it
 * likes (libprisma, Telegram's apps' highlighter, bounds its regex searches per byte for this; Prism has no bound), and
 * that must cost the page nothing.
 */

const CODE_CACHE_LIMIT = 64;
const CODE_LANGUAGE_DETECTION_SAMPLE_LIMIT = 16_384;
// * a highlight's HTML is several times its code (a JSON array of 32 KB made 1.6 MB, 15 KB of JavaScript over 256 KB):
// * the highlights kept hold this much of it together, the oldest let go of first
const CODE_HIGHLIGHT_KEEP_BUDGET = 16 * 1024 * 1024;
// * a request the worker spends longer on holds it: the worker is replaced, and that request is answered with nothing
const CODE_WORKER_REQUEST_TIMEOUT = 5000;
// * a message being sent waits for its detections: past this it goes without them, whatever the worker is busy with
const CODE_LANGUAGE_DETECTION_DEADLINE = 5000;

type PendingRequest = {
  request: CodeHighlighterRequest,
  promise: CancellablePromise<CodeHighlighterResponse>
};

export type CodeHighlight = {
  html: string,
  language: string
};

/** The answers kept (the latest of them, `weight` all together), and the requests on their way, one for each key */
type Answers<T> = {kept: Map<string, T>, asked: Map<string, Promise<T>>, weight: number};
const detections: Answers<string | undefined> = {kept: new Map(), asked: new Map(), weight: 0};
const highlights: Answers<CodeHighlight | undefined> = {kept: new Map(), asked: new Map(), weight: 0};
// * in the order sent: the worker answers its highlights in that order, a detection as soon as it gets it
const pending = new Map<number, PendingRequest>();
let worker: Worker | undefined;
// * what the worker has loaded: until then what needs it waits for the network, and is not timed
let workerLoaded: {worker?: boolean, prism?: boolean} = {};
let requestId = 0;
let timed: PendingRequest | undefined, timeout: number | undefined;

/** Whether the worker has loaded the code `request` needs */
function canRun(request: CodeHighlighterRequest) {
  return request.type === 'detect' ? workerLoaded.worker : workerLoaded.prism;
}

/** Times the oldest request the worker can be on now */
function timeHead() {
  clearTimeout(timeout);
  timed = undefined;
  for(const entry of pending.values()) {
    if(canRun(entry.request)) {
      const head = timed = entry;
      timeout = ctx.setTimeout(() => replaceWorker(head), CODE_WORKER_REQUEST_TIMEOUT);
      break;
    }
  }
}

/** Without a response the request got no answer, and fails: it may be asked again */
function settle(id: number, response?: CodeHighlighterResponse) {
  const request = pending.get(id);
  if(!request) return;

  pending.delete(id);
  if(response && !response.failed) request.promise.resolve(response);
  else request.promise.reject(new Error('no answer'));
  if(request === timed) timeHead();
}

function settleAll() {
  [...pending.keys()].forEach((id) => settle(id));
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  workerLoaded = {};
}

/** What failed takes its requests with it, with no answer: the next request starts another worker */
function dropWorker() {
  stopWorker();
  settleAll();
}

function replaceWorker(stuck: PendingRequest) {
  stopWorker();
  // * an answer of nothing, kept: asked again, it would hold the next worker as well
  settle(stuck.request.id, {id: stuck.request.id});
  const rest = [...pending.values()];
  if(!rest.length) return;

  const newWorker = getWorker();
  if(!newWorker) {
    dropWorker();
    return;
  }

  rest.forEach(({request}) => newWorker.postMessage(request));
}

function getWorker() {
  if(worker || typeof(Worker) === 'undefined') return worker;

  try {
    worker = new Worker(new URL('./codeHighlighter.worker.ts', import.meta.url), {type: 'module'});
  } catch(error) {
    console.error('Code highlighter worker failed', error);
    return;
  }

  worker.addEventListener('message', (event: MessageEvent<CodeHighlighterMessage>) => {
    const message = event.data;
    if('loaded' in message) {
      workerLoaded[message.loaded] = true;
      timeHead();
    } else {
      settle(message.id, message);
      // * Prism did not load, and a module that failed to load stays failed for the worker that asked for it (Firefox)
      if(message.failed) dropWorker();
    }
  });
  worker.addEventListener('error', (error) => {
    console.error(
      'Code highlighter worker failed',
      error.message,
      error.filename,
      error.lineno,
      error
    );
    // * one that could not load offline loads once the network is back
    dropWorker();
  });

  return worker;
}

function requestWorker(task: CodeHighlighterTask): Promise<CodeHighlighterResponse> {
  const codeWorker = getWorker();
  if(!codeWorker) return Promise.reject(new Error('no worker'));

  const request: CodeHighlighterRequest = {...task, id: ++requestId};
  const promise = deferredPromise<CodeHighlighterResponse>();
  pending.set(request.id, {request, promise});
  // * the oldest one the worker can be on is timed already, unless this is it: what waits for the worker to load is
  // * timed once it has
  if(!timed && canRun(request)) timeHead();

  codeWorker.postMessage(request);
  return promise;
}

/**
 * What `ask` answers for `key`: the kept answer at once, else the request on its way, else a new one. An ask with no
 * answer is answered with nothing, and is not kept. The answers kept are 64 at most, and weigh `budget` at most together
 */
function keepAnswer<T>(
  answers: Answers<T>,
  key: string,
  ask: () => Promise<T>,
  weigh: (answer: T) => number = () => 0,
  budget = Infinity
): MaybePromise<T | undefined> {
  if(answers.kept.has(key)) {
    const answer = answers.kept.get(key);
    mapSetNewest(answers.kept, key, answer);
    return answer;
  }

  let asked = answers.asked.get(key);
  if(!asked) {
    answers.asked.set(key, asked = ask());
    forgetSettledRequest(answers.asked, key, asked);
    asked.then((answer) => {
      const weight = weigh(answer);
      if(weight > budget) return;
      answers.kept.set(key, answer);
      answers.weight += weight;
      for(const [oldKey, old] of answers.kept) {
        if(answers.kept.size <= CODE_CACHE_LIMIT && answers.weight <= budget) break;
        answers.kept.delete(oldKey);
        answers.weight -= weigh(old);
      }
    }, noop);
  }

  return asked.catch((): undefined => undefined);
}

/**
 * The language of `code` as the worker sees it, at once when it is known; nothing when the worker gave no answer, or
 * none in time. The worker's answer that comes later is kept all the same
 */
export function getCodeLanguage(code: string): MaybePromise<string | undefined> {
  const sample = code.slice(0, CODE_LANGUAGE_DETECTION_SAMPLE_LIMIT).trim();
  if(!sample) return;
  const answer = keepAnswer(
    detections,
    sample,
    () => requestWorker({type: 'detect', code: sample}).then((response) => response.language)
  );
  return answer instanceof Promise ? withTimeout(answer, CODE_LANGUAGE_DETECTION_DEADLINE) : answer;
}

export default function detectCodeLanguage(code: string) {
  return Promise.resolve(getCodeLanguage(code));
}

/** Fails when the worker gave no answer */
export function highlightCodeInWorker(code: string, language: string[], embedded?: string[]) {
  return requestWorker({type: 'highlight', code, language, embedded}).then((response) => response.html);
}

/** The highlight kept under `key`, else the one `highlight` makes: a bubble drawn again, or a block of the composer edited back, has it at once */
export function cacheCodeHighlight(key: string, highlight: () => Promise<CodeHighlight | undefined>) {
  return keepAnswer(highlights, key, highlight, (answer) => answer?.html.length ?? 0, CODE_HIGHLIGHT_KEEP_BUDGET);
}
