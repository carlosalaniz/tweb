// @vitest-environment ./src/tests/domEnv.ts
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import I18n from '@lib/langPack';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

const KEY = 'PluralCountTest' as any;

describe('plural form of a formatted count', () => {
  beforeAll(() => applyCachedLangPack('ru', {
    [KEY]: {one_value: 'ONE', few_value: 'FEW', many_value: 'MANY', other_value: 'OTHER'}
  }));

  const form = (count: number | string) => I18n.format(KEY, true, [count]);

  test('a number and its plain digits', () => {
    expect(form(1)).toBe('ONE');
    expect(form('21')).toBe('ONE');
    expect(form('3')).toBe('FEW');
  });

  test('digits split into groups are one number', () => {
    expect(form(numberThousandSplitter(21001))).toBe('ONE');
    expect(form('12,000')).toBe('MANY');
  });

  test('a shortened count means what it says', () => {
    expect(form('1K')).toBe('MANY');
    expect(form('-1K')).toBe('MANY');
    expect(form('2.1M')).toBe('MANY');
  });

  test('a fraction is not read as a whole number of its digits', () => {
    expect(form('1.50')).toBe('OTHER');
    expect(form('51.00')).toBe('OTHER');
    expect(form(51)).toBe('ONE');
    expect(form('8.05T')).toBe('MANY');
  });
});
