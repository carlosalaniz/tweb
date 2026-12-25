import type {MessageEntity} from '@layer';

/** Each entity as its type, its text and what else it carries: a link's address, a code block's language */
export const entityParts = (text: string, entities: MessageEntity[]) => entities.map((entity) => [
  entity._,
  text.substr(entity.offset!, entity.length!),
  ...('url' in entity ? [entity.url] : []),
  ...('language' in entity ? [entity.language] : [])
]);

/** Text that is no Markdown, typed or sent */
export const LITERAL_MARKDOWN = [
  'a**b**c snake__case__name',
  'src/__tests__/a.ts',
  'src/**/*.ts, test/**/*.ts',
  'src/**.js, lib/**.js',
  '**/*.ts, **/*.js',
  '**/*.js,**/*.ts',
  '**/a/**/b',
  '\'**/.git/**\', \'**/a/**/b/**\'',
  '["**/node_modules", "**/.claude"]',
  '/** a */ b(); /** c */',
  'if(a || b || c || d || e)'
];
