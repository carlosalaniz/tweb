export type CodeHighlighterTask = {
  type: 'detect',
  code: string
} | {
  type: 'highlight',
  code: string,
  /** the names of the language: the first one Prism has a grammar for is taken */
  language: string[],
  /** the names of the language of the code that `language` embeds, as a diff's ("diff-js") */
  embedded?: string[]
};

export type CodeHighlighterRequest = CodeHighlighterTask & {id: number};

export type CodeHighlighterResponse = {
  id: number,
  language?: string,
  html?: string,
  /** no answer (Prism did not load): the client may ask again, of another worker */
  failed?: true
};

/** an answer, or word that the worker has started (it detects) or has loaded Prism (it highlights) */
export type CodeHighlighterMessage = CodeHighlighterResponse | {loaded: 'worker' | 'prism'};

const LANGUAGE_HINTS: Array<[language: string, pattern: RegExp]> = [
  ['php', /<\?php\b/],
  ['rust', /(?:^|\n)\s*(?:fn\s+main\s*\(|use\s+(?:crate|std)::|let\s+mut\b)|\b(?:println|eprintln)!\s*\(/],
  ['go', /(?:^|\n)\s*package\s+main\b|(?:^|\n)\s*func\s+\w+\s*\(|\bfmt\.(?:Print|Printf|Println)\s*\(/],
  ['cpp', /#include\s*<[^>]+>|\bstd::|\b(?:cout|cin)\s*(?:<<|>>)/],
  ['csharp', /(?:^|\n)\s*using\s+System\s*;|\bConsole\.(?:Write|WriteLine)\s*\(/],
  ['java', /\bpublic\s+static\s+void\s+main\s*\(|\bSystem\.out\.print(?:ln)?\s*\(/],
  ['typescript', /(?:^|\n)\s*(?:interface\s+\w+|type\s+\w+\s*=|enum\s+\w+)|\b(?:const|let|var)\s+\w+\s*:\s*[A-Za-z_$]/],
  ['javascript', /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=|=>|\bconsole\.(?:log|warn|error)\s*\(/],
  ['python', /(?:^|\n)\s*(?:def|from|import)\s+[A-Za-z_]|(?:^|\n)\s*class\s+\w+\s*(?:\([^)]*\))?\s*:|\bprint\s*\([^;{}]*\)\s*$/m],
  ['sql', /(?:^|\n)\s*(?:SELECT|WITH|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+(?:TABLE|INDEX)|ALTER\s+TABLE)\b/i],
  ['bash', /^#!\s*\/[^\n]*\b(?:ba|z|k)?sh\b|(?:^|\n)\s*(?:export\s+\w+=|echo\s+\$|(?:ba|z|k)?sh\s+)/],
  ['xml', /<\/?(?:html|body|head|div|span|script|style|svg|[A-Za-z][\w:-]*\s+[\w:-]+=)[^>]*>/i]
];

export function getCodeLanguageHint(code: string) {
  for(const [language, pattern] of LANGUAGE_HINTS) {
    if(pattern.test(code)) return language;
  }
}

/**
 * File extensions that are no language name, in the same table as the names (libprisma's): a diff's file names, and a
 * sender's "diff-rs", find their language by them
 */
export const FILE_EXTENSIONS: {[extension: string]: string} = Object.assign(Object.create(null), {
  rs: 'rust',
  h: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  inl: 'cpp',
  ipp: 'cpp',
  mm: 'objectivec',
  mts: 'typescript',
  cts: 'typescript',
  mjs: 'javascript',
  cjs: 'javascript',
  pyi: 'python',
  htm: 'html',
  xaml: 'xml',
  csproj: 'xml',
  vcxproj: 'xml',
  props: 'xml',
  targets: 'xml',
  resx: 'xml',
  resw: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  xslt: 'xml',
  config: 'xml',
  manifest: 'xml',
  appxmanifest: 'xml',
  nuspec: 'xml',
  plist: 'xml',
  zsh: 'bash',
  ksh: 'bash',
  ps1: 'powershell',
  psm1: 'powershell',
  bat: 'batch',
  cmd: 'batch',
  mk: 'makefile',
  pl: 'perl',
  pm: 'perl',
  rake: 'ruby',
  gemspec: 'ruby',
  jl: 'julia',
  fs: 'fsharp',
  fsx: 'fsharp',
  ex: 'elixir',
  exs: 'elixir',
  erl: 'erlang',
  hrl: 'erlang',
  clj: 'clojure',
  cljs: 'clojure',
  cljc: 'clojure',
  edn: 'clojure',
  ml: 'ocaml',
  mli: 'ocaml',
  sv: 'verilog',
  svh: 'verilog',
  vhd: 'vhdl',
  styl: 'stylus',
  gql: 'graphql',
  proto: 'protobuf',
  tf: 'hcl',
  tfvars: 'hcl',
  htaccess: 'apacheconf'
});
