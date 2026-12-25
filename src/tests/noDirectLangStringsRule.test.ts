import {describe, expect, test} from 'vitest';
import {createOxlintRuleTester, markedLines} from '@/tests/helpers/oxlintRule';

const reportedLines = createOxlintRuleTester('no-direct-lang-strings', '.ts');

describe('tweb/no-direct-lang-strings', () => {
  test('reports dot, bracket, and destructured reads of I18n.strings', () => {
    const source = `
declare const I18n: any;
export function bad(key: string) {
  const has = I18n.strings.has(key); // reported
  const entry = I18n.strings.get('Updates.Button.Updating'); // reported
  const bracket = I18n['strings'].has('Updates.Button.Updating'); // reported
  const tpl = I18n[\`strings\`].get('Updates.Button.Updating'); // reported
  const {strings} = I18n; // reported
  const {'strings': named} = I18n; // reported
  const {['strings']: computed} = I18n; // reported
  const {[\`strings\`]: computedTpl} = I18n; // reported
  let assigned: any;
  ({strings: assigned} = I18n); // reported
  return has && entry && bracket && tpl && strings && named && computed && computedTpl && assigned;
}
`;
    expect(reportedLines(source)).toEqual(markedLines(source));
  });

  test('allows normal I18n helpers and unrelated strings properties', () => {
    const source = `
declare const I18n: any, i18n: any, pack: {strings: Map<string, string>}, prop: string;
export function good() {
  const a = i18n('Updates.Button.Updating');
  const b = I18n.format('Updates.Button.Updating', true);
  const c = new I18n.IntlElement({key: 'Updates.Button.Updating'});
  const d = pack.strings.has('foo');
  const e = I18n[prop];
  return [a, b, c, d, e];
}
`;
    expect(reportedLines(source)).toEqual([]);
  });
});
