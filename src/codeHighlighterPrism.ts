import Prism from '@vendor/prism';
import type {TokenStream} from 'prismjs';
import {escapeHtmlTextOpenings} from '@helpers/string/encodeEntities';
import {extendDiffGrammar, getCodeLanguage, highlightEmbeddedCode, tokenizeCode} from '@/codeHighlighterEmbedded';

Prism.hooks.add('wrap', (env) => {
  env.classes.forEach((className, i, arr) => {
    arr[i] = 'prism-' + className;
  });
});

extendDiffGrammar(Prism);

function findLanguage(names: string[]) {
  for(const name of names) {
    const language = getCodeLanguage(Prism, name);
    if(language) return language;
  }
}

// * Prism.util.encode, but a no-break space stays one, as Telegram's apps keep it: what is shown is what is copied. Prism
// * is this worker's own, and its grammars' hooks (Markdown's code fences) highlight through it too
function encode(tokens: TokenStream): TokenStream {
  if(tokens instanceof Prism.Token) return new Prism.Token(tokens.type, encode(tokens.content), tokens.alias);
  if(Array.isArray(tokens)) return tokens.map(encode) as TokenStream;
  return escapeHtmlTextOpenings(tokens);
}
Prism.util.encode = encode;

export default function highlightCode(code: string, names: string[], embeddedNames?: string[]) {
  const language = findLanguage(names);
  if(!language) return;
  const tokens = tokenizeCode(Prism, code, language);
  // * the diff grammar is the one that marks code of another language in it
  if(language.grammar === Prism.languages.diff) {
    highlightEmbeddedCode(Prism, tokens, embeddedNames && findLanguage(embeddedNames));
  }
  return Prism.Token.stringify(Prism.util.encode(tokens), language.name);
}
