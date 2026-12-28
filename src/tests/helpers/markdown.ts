import type {MessageEntity} from '@layer';

/** Each entity as its type, its text and what else it carries: a link's address, a code block's language */
export const entityParts = (text: string, entities: MessageEntity[]) => entities.map((entity) => [
  entity._,
  text.substr(entity.offset!, entity.length!),
  ...('url' in entity ? [entity.url] : []),
  ...('language' in entity ? [entity.language] : [])
]);

/** Masked numbers with bold text after them, typed or sent: the text shown, `home` alone of it bold */
export const MASKS_BEFORE_BOLD = ['+7 *** ***-**-12 ', '+7 (***) ***-**-12, ', '8(916)***-**-** '];

/** Bold as tdesktop has it (a marker with no asterisk beside it), typed or sent: the text shown, its bold part */
export const BOLD_DASHES = [
  ['**-**', '-', '-'],
  ['a **--** b', 'a -- b', '--'],
  ['**-**-12', '--12', '-'],
  ['**-5**', '-5', '-5'],
  ['**!!!**', '!!!', '!!!']
];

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
  'if(a || b || c || d || e)',
  '+7 *** ***-**-12',
  '+7 (***) ***-**-12',
  '8(916)***-**-**',
  '****-****-****-1234',
  '***a***'
];
