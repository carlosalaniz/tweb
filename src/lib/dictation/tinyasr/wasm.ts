/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {TinyAsrEvent, TinyAsrWord} from '@lib/dictation/tinyasr/events';
import type {ThreadPool} from '@lib/dictation/tinyasr/threadControl';

/** C APIs of the two wasm modules. Memory may grow on any call, so a view of it is taken anew after each one; a JSON string a call returns belongs to the object until its next call, so it is decoded at once. The threaded builds import shared memory: a SharedArrayBuffer, which TextDecoder does not take, so strings are copied out first. */

type Pointer = number;

export type TinyAsrExports = {
  memory?: WebAssembly.Memory,
  tinyasr_version(): number,
  tinyasr_alloc(n: number): Pointer,
  tinyasr_dealloc(p: Pointer, n: number): void,
  tinyasr_clock(): number,
  tinyasr_load(asr: Pointer, asrLength: number, vad: Pointer, vadLength: number, err: Pointer, errLength: number): Pointer,
  tinyasr_free(models: Pointer): void,
  tinyasr_lang_count(models: Pointer): number,
  tinyasr_lang(models: Pointer, i: number): Pointer,
  tinyasr_set_parallel_for(models: Pointer, parallelFor: Pointer, user: Pointer, threads: number): void,
  tinyasr_session_new(models: Pointer, langs: Pointer, startLang: Pointer, clock: number, beam: number, lowCpu: number): Pointer,
  tinyasr_session_push(session: Pointer, pcm: Pointer, n: number): Pointer,
  tinyasr_session_finish(session: Pointer): Pointer,
  tinyasr_session_free(session: Pointer): void,
  tinyasr_file_new(models: Pointer, pcm: Pointer, n: number, langs: Pointer, beam: number): Pointer,
  tinyasr_file_lang(file: Pointer): Pointer,
  tinyasr_file_next(file: Pointer): Pointer,
  tinyasr_file_free(file: Pointer): void,
  tinyasr_web_parallel_for?(): Pointer
};

type TinyLidExports = {
  memory?: WebAssembly.Memory,
  tinylid_alloc(n: number): Pointer,
  tinylid_dealloc(p: Pointer, n: number): void,
  tinylid_load(model: Pointer, length: number): Pointer,
  tinylid_num_languages(model: Pointer): number,
  tinylid_language(model: Pointer, i: number): Pointer,
  tinylid_predict(model: Pointer, audio: Pointer, n: number, sampleRate: number, exact: number, probs: Pointer): number,
  tinylid_predict_parallel: TinyLidExports['tinylid_predict'],
  tinylid_web_set_threads?(model: Pointer, threads: number): void,
  tinylid_restrict(model: Pointer, probs: Pointer, langs: Pointer, out: Pointer): number
};

export const TINYASR_API_VERSION = 9;
const ERROR_LENGTH = 256;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function readCString(memory: WebAssembly.Memory, p: Pointer) {
  if(!p) return null;
  const bytes = new Uint8Array(memory.buffer);
  let end = p;
  while(bytes[end]) ++end;
  return textDecoder.decode(bytes.slice(p, end));
}

type Allocation = {p: Pointer, n: number};

export class TinyAsrWasm {
  public readonly exports: TinyAsrExports;
  public readonly memory: WebAssembly.Memory;

  constructor(instance: WebAssembly.Instance, memory?: WebAssembly.Memory, private threads = 1) {
    this.exports = instance.exports as unknown as TinyAsrExports;
    const resolvedMemory = memory || this.exports.memory;
    if(!resolvedMemory) throw new Error('tinyasr: no wasm memory');
    this.memory = resolvedMemory;
    const version = this.exports.tinyasr_version();
    if(version !== TINYASR_API_VERSION) {
      throw new Error(`tinyasr ${version}, the glue speaks ${TINYASR_API_VERSION}`);
    }
  }

  public alloc(n: number): Allocation {
    const p = this.exports.tinyasr_alloc(n);
    if(!p) throw new Error(`tinyasr: no memory for ${n} bytes`);
    return {p, n};
  }

  public free(allocation: Allocation | undefined) {
    if(allocation) this.exports.tinyasr_dealloc(allocation.p, allocation.n);
  }

  public view(allocation: Allocation) {
    return new Uint8Array(this.memory.buffer, allocation.p, allocation.n);
  }

  private languageTag(language: string) {
    // An empty filter lets TinyASR try every language; a comma makes it try several on each pass.
    if(!language || language.includes(',') || language.includes('\0')) throw new Error('tinyasr needs one language');
    const encoded = textEncoder.encode(language + '\0');
    const allocation = this.alloc(encoded.length);
    this.view(allocation).set(encoded);
    return allocation;
  }

  private readEvents(p: Pointer): TinyAsrEvent[] {
    const json = readCString(this.memory, p);
    return json ? JSON.parse(json) : [];
  }

  // tinyasr_load copies both inputs, so the caller can free the ASR buffer as soon as load returns.
  public load(asr: Allocation, vad: Uint8Array): Pointer {
    const vadAllocation = this.alloc(vad.length);
    const err = this.alloc(ERROR_LENGTH);
    try {
      this.view(vadAllocation).set(vad);
      this.view(err)[0] = 0;
      const models = this.exports.tinyasr_load(asr.p, asr.n, vadAllocation.p, vadAllocation.n, err.p, err.n);
      if(!models) {
        throw new Error(readCString(this.memory, err.p) || 'tinyasr could not load the model');
      }

      if(this.threads > 1) {
        if(!this.exports.tinyasr_web_parallel_for) throw new Error('tinyasr: no parallel_for export');
        this.exports.tinyasr_set_parallel_for(models, this.exports.tinyasr_web_parallel_for(), 0, this.threads);
      }

      return models;
    } finally {
      this.free(vadAllocation);
      this.free(err);
    }
  }

  public languages(models: Pointer) {
    const out: string[] = [];
    const count = this.exports.tinyasr_lang_count(models);
    for(let i = 0; i < count; ++i) {
      const lang = readCString(this.memory, this.exports.tinyasr_lang(models, i));
      if(lang) out.push(lang);
    }

    return out;
  }

  public freeModels(models: Pointer) {
    this.exports.tinyasr_free(models);
  }

  public newSession(models: Pointer, language: string, beam = 0, lowCpu = false): Pointer {
    const tag = this.languageTag(language);
    try {
      const session = this.exports.tinyasr_session_new(models, tag.p, tag.p, this.exports.tinyasr_clock(), beam, lowCpu ? 1 : 0);
      if(!session) throw new Error('tinyasr could not start a session');
      return session;
    } finally {
      this.free(tag);
    }
  }

  public push(session: Pointer, pcm: Float32Array) {
    if(!pcm.length) return [];
    const allocation = this.alloc(pcm.length * 4);
    try {
      new Float32Array(this.memory.buffer, allocation.p, pcm.length).set(pcm);
      return this.readEvents(this.exports.tinyasr_session_push(session, allocation.p, pcm.length));
    } finally {
      this.free(allocation);
    }
  }

  public finish(session: Pointer) {
    return this.readEvents(this.exports.tinyasr_session_finish(session));
  }

  public freeSession(session: Pointer) {
    this.exports.tinyasr_session_free(session);
  }

  /** `beam` 0: tinyasr's default (4); 1: greedy. `freeFile` when done. */
  public newFile(models: Pointer, pcm: Float32Array, language: string, beam = 0): Pointer {
    const tag = this.languageTag(language);
    let audio: Allocation | undefined;
    try {
      audio = this.alloc(Math.max(1, pcm.length) * 4);
      new Float32Array(this.memory.buffer, audio.p, pcm.length).set(pcm);
      const file = this.exports.tinyasr_file_new(models, audio.p, pcm.length, tag.p, beam);
      if(!file) throw new Error('tinyasr could not start a file');
      return file;
    } finally {
      this.free(audio);
      this.free(tag);
    }
  }

  public fileNext(file: Pointer): TinyAsrWord[] | null {
    const json = readCString(this.memory, this.exports.tinyasr_file_next(file));
    return json === null ? null : JSON.parse(json);
  }

  public fileLanguage(file: Pointer) {
    return readCString(this.memory, this.exports.tinyasr_file_lang(file));
  }

  public freeFile(file: Pointer) {
    this.exports.tinyasr_file_free(file);
  }
}

export class TinyLidWasm {
  private exports: TinyLidExports;
  private memory: WebAssembly.Memory;
  private model: Pointer;
  public readonly languages: string[] = [];

  constructor(instance: WebAssembly.Instance, model: Uint8Array, private pool?: ThreadPool) {
    this.exports = instance.exports as unknown as TinyLidExports;
    const resolvedMemory = pool?.memory ?? this.exports.memory;
    if(!resolvedMemory) throw new Error('tinylid: no wasm memory');
    this.memory = resolvedMemory;
    const allocation = this.exports.tinylid_alloc(model.length);
    if(!allocation) throw new Error('tinylid: no memory for the model');
    new Uint8Array(this.memory.buffer, allocation, model.length).set(model);
    this.model = this.exports.tinylid_load(allocation, model.length);
    this.exports.tinylid_dealloc(allocation, model.length);
    if(!this.model) throw new Error('tinylid could not load its model');
    if(pool) {
      if(!this.exports.tinylid_web_set_threads) throw new Error('tinylid: no set_threads export');
      this.exports.tinylid_web_set_threads(this.model, pool.threads);
    }

    const count = this.exports.tinylid_num_languages(this.model);
    for(let i = 0; i < count; ++i) {
      this.languages.push(readCString(this.memory, this.exports.tinylid_language(this.model, i)) ?? '');
    }
  }

  public static async instantiate(module: WebAssembly.Module, model: Uint8Array) {
    return new TinyLidWasm(await WebAssembly.instantiate(module, {}), model);
  }

  public stopThreads() {
    this.pool?.terminate();
    this.pool = undefined;
  }

  /** `allowed` (base codes): any other language gives its probability to its likeliest close allowed one (Ukrainian with only Russian: Russian), else to "other". */
  public predict(pcm: Float32Array, sampleRate: number, allowed?: string[]): Map<string, number> | null {
    const count = this.languages.length;
    const audio = this.exports.tinylid_alloc(pcm.length * 4);
    const probs = this.exports.tinylid_alloc(count * 4);
    const encoded = allowed?.length ? textEncoder.encode(allowed.join(',') + '\0') : undefined;
    const langs = encoded ? this.exports.tinylid_alloc(encoded.length) : 0;
    try {
      if(!audio || !probs || (encoded && !langs)) return null;
      new Float32Array(this.memory.buffer, audio, pcm.length).set(pcm);
      // On 1–2 s probes the cost of waking helpers can exceed the work they save.
      const predict = this.pool && pcm.length > 2 * sampleRate ? this.exports.tinylid_predict_parallel : this.exports.tinylid_predict;
      if(predict(this.model, audio, pcm.length, sampleRate, 0, probs) !== 0) return null;
      if(encoded) {
        new Uint8Array(this.memory.buffer, langs, encoded.length).set(encoded);
        if(this.exports.tinylid_restrict(this.model, probs, langs, probs) !== 0) return null;
      }

      const values = new Float32Array(this.memory.buffer, probs, count);
      return new Map(this.languages.map((lang, i) => [lang, values[i]]));
    } finally {
      this.exports.tinylid_dealloc(audio, pcm.length * 4);
      this.exports.tinylid_dealloc(probs, count * 4);
      if(encoded) this.exports.tinylid_dealloc(langs, encoded.length);
    }
  }
}
