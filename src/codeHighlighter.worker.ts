import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import graphql from 'highlight.js/lib/languages/graphql';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

import createSerializedQueue from '@helpers/createSerializedQueue';
import {
  CodeHighlighterMessage,
  CodeHighlighterRequest,
  getCodeLanguageHint
} from '@/codeHighlighterShared';

const languages = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  go,
  graphql,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  php,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml
};

for(const language in languages) {
  hljs.registerLanguage(language, languages[language as keyof typeof languages]);
}

function detect(code: string) {
  let language = getCodeLanguageHint(code);
  if(!language) {
    try {
      language = hljs.highlightAuto(code).language;
    } catch(error) {
      console.error('Code language detection error', error);
    }
  }

  return language;
}

const post = (message: CodeHighlighterMessage) => self.postMessage(message);

let prism: Promise<typeof import('@/codeHighlighterPrism')>;

// * not asked again once it failed: the client then starts another worker, as a module that failed to load stays failed
// * for the worker that asked for it (Firefox)
function loadPrism() {
  return prism ??= import('@/codeHighlighterPrism').then((module) => {
    post({loaded: 'prism'});
    return module;
  });
}

async function highlight(request: Extract<CodeHighlighterRequest, {type: 'highlight'}>): Promise<CodeHighlighterMessage> {
  let highlightCode: typeof import('@/codeHighlighterPrism').default;
  try {
    highlightCode = (await loadPrism()).default;
  } catch(error) {
    console.error('Code highlighter: Prism did not load', error);
    return {id: request.id, failed: true};
  }

  try {
    return {id: request.id, html: highlightCode(request.code, request.language, request.embedded)};
  } catch(error) {
    console.error('Code highlighting error', error);
    return {id: request.id};
  }
}

// * a code-split build's Prism chunk imports shared code back from this file, and Chrome then evaluates the worker's
// * script a second time (it was started by a URL with a query: the flags makeWorkerURL hands over): only the first
// * evaluation takes messages
const STARTED = Symbol.for('tweb.codeHighlighter.worker');
const scope = self as typeof self & {[STARTED]?: true};
if(!scope[STARTED]) {
  scope[STARTED] = true;
  // * Prism reads this as it loads: it highlights nothing by itself and leaves the worker's messages alone
  Object.assign(self, {Prism: {manual: true, disableWorkerMessageHandler: true}});

  // * highlights one at a time, in order: the client takes the oldest one it waits for as the one that holds the
  // * worker. A detection does not wait for Prism to load: a message being sent waits for it
  const queue = createSerializedQueue();
  self.addEventListener('message', (event: MessageEvent<CodeHighlighterRequest>) => {
    const request = event.data;
    if(request.type === 'detect') {
      post({id: request.id, language: detect(request.code)});
    } else {
      void queue.enqueue(async() => post(await highlight(request)));
    }
  });

  post({loaded: 'worker'});
}
