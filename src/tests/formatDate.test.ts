// @vitest-environment ./src/tests/domEnv.ts
import {formatDate} from '@helpers/date';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {applyCachedLangPack, makeLangPackString} from '@/tests/helpers/localLangPack';

const englishDatePack = {
  langCode: 'en',
  strings: [
    makeLangPackString('formatDateAtTime', '%1$s at %2$s'),
    makeLangPackString('Privacy.Passkey.Created', 'Created %1$s')
  ]
};

describe('formatDate', () => {
  const date = new Date(2025, 11, 19, 14, 30);
  const sameYearToday = new Date(2025, 0, 1);
  const otherYearToday = new Date(2026, 0, 1);

  beforeEach(async() => {
    vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
    I18n.setTimeFormat('h23', false);
    await applyCachedLangPack(englishDatePack);
  });

  afterEach(async() => {
    document.body.replaceChildren();
    I18n.forceRTL(undefined);
    I18n.setTimeFormat(undefined!, false);
    await applyCachedLangPack(englishDatePack);
    vi.restoreAllMocks();
  });

  test('joins date and time via formatDateAtTime with shortMonth, today and textContent preserved', () => {
    const sameYear = formatDate(date, {today: sameYearToday, withTime: true});
    const inner = sameYear.querySelectorAll<HTMLElement>('.i18n');
    expect(sameYear.tagName).toBe('SPAN');
    expect(inner).toHaveLength(2);
    expect(inner[0].getAttribute('dir')).toBe('auto');
    expect(inner[1].getAttribute('dir')).toBe('auto');
    expect(sameYear.textContent).toBe(`${inner[0].textContent} at ${inner[1].textContent}`);
    expect(inner[0].textContent).toBe('December 19');
    expect(inner[1].textContent).toBe('14:30');

    const withYear = formatDate(date, {today: otherYearToday, withTime: true});
    expect(withYear.textContent).toBe('December 19, 2025 at 14:30');

    const shortMonth = formatDate(date, {today: sameYearToday, withTime: true, shortMonth: true});
    expect(shortMonth.textContent).toBe('Dec 19 at 14:30');

    const dateOnly = formatDate(date, {today: sameYearToday});
    expect(dateOnly.querySelectorAll('.i18n')).toHaveLength(0);
    expect(dateOnly.textContent).toBe('December 19');
  });

  test('updates outer connector and inner date/time cleanly across live language switches without losing inner elements', async() => {
    const el = formatDate(date, {today: sameYearToday, withTime: true});
    const nested = i18n('Privacy.Passkey.Created', [formatDate(date, {today: sameYearToday, withTime: true})]);
    document.body.append(el, nested);

    const [dateEl, timeEl] = Array.from(el.querySelectorAll<HTMLElement>('.i18n'));
    const [nestedOuter, nestedDateEl, nestedTimeEl] = Array.from(nested.querySelectorAll<HTMLElement>('.i18n'));
    expect(el.textContent).toBe('December 19 at 14:30');
    expect(nested.textContent).toBe('Created December 19 at 14:30');

    const checkLive = (connector: string, expectedOuterPrefix: string) => {
      expect(el.querySelectorAll('.i18n')).toHaveLength(2);
      expect(el.contains(dateEl)).toBe(true);
      expect(el.contains(timeEl)).toBe(true);
      expect(el.textContent).toBe(`${dateEl.textContent}${connector}${timeEl.textContent}`);
      expect(el.textContent).not.toContain(' at ');

      expect(nested.querySelectorAll('.i18n')).toHaveLength(3);
      expect(nested.contains(nestedOuter)).toBe(true);
      expect(nestedOuter.contains(nestedDateEl)).toBe(true);
      expect(nestedOuter.contains(nestedTimeEl)).toBe(true);
      expect(nested.textContent).toBe(`${expectedOuterPrefix}${nestedDateEl.textContent}${connector}${nestedTimeEl.textContent}`);
    };

    await applyCachedLangPack({
      langCode: 'ps',
      strings: [
        makeLangPackString('formatDateAtTime', '%1$s په %2$s'),
        makeLangPackString('Privacy.Passkey.Created', 'جوړ شوی %1$s')
      ]
    });
    checkLive(' په ', 'جوړ شوی ');

    await applyCachedLangPack({
      langCode: 'ckb',
      strings: [
        makeLangPackString('formatDateAtTime', '%1$s لە %2$s'),
        makeLangPackString('Privacy.Passkey.Created', 'دروستکرا %1$s')
      ]
    });
    checkLive(' لە ', 'دروستکرا ');

    await applyCachedLangPack({
      langCode: 'si',
      strings: [
        makeLangPackString('formatDateAtTime', '%1$s දින %2$s'),
        makeLangPackString('Privacy.Passkey.Created', 'සාදන ලදී %1$s')
      ]
    });
    checkLive(' දින ', 'සාදන ලදී ');

    // Untranslated formatDateAtTime in an RTL pack gets an LTR isolate, then unwraps cleanly when switching back.
    await applyCachedLangPack({
      langCode: 'ckb',
      strings: [
        makeLangPackString('formatDateAtTime', '%1$s at %2$s', true),
        makeLangPackString('Privacy.Passkey.Created', 'Created %1$s', true)
      ]
    });
    expect(el.querySelector(':scope > span[dir="ltr"]')).not.toBeNull();
    expect(el.contains(dateEl)).toBe(true);
    expect(el.contains(timeEl)).toBe(true);
    expect(el.textContent).toBe(`${dateEl.textContent} at ${timeEl.textContent}`);

    await applyCachedLangPack(englishDatePack);
    expect(el.querySelector(':scope > span[dir="ltr"]')).toBeNull();
    expect(el.querySelectorAll('.i18n')).toHaveLength(2);
    expect(el.contains(dateEl)).toBe(true);
    expect(el.contains(timeEl)).toBe(true);
    expect(el.textContent).toBe('December 19 at 14:30');
    expect(nested.textContent).toBe('Created December 19 at 14:30');
  });

  test('live timeFormat switch updates the inner time element inside formatDateAtTime', () => {
    const el = formatDate(date, {today: sameYearToday, withTime: true});
    document.body.append(el);
    expect(el.textContent).toBe('December 19 at 14:30');

    I18n.setTimeFormat('h12', true);
    expect(el.textContent).toBe('December 19 at 02:30 PM');

    I18n.setTimeFormat('h23', true);
    expect(el.textContent).toBe('December 19 at 14:30');
  });

  test('keeps formatDateAtTime for date-only overrideIntlOptions and single element for time overrides', () => {
    const dateOverride = formatDate(date, {
      today: sameYearToday,
      withTime: true,
      overrideIntlOptions: {weekday: 'short'}
    });
    expect(dateOverride.querySelectorAll('.i18n')).toHaveLength(2);
    expect(dateOverride.textContent).toBe('Fri, December 19 at 14:30');

    const timeOverride = formatDate(date, {
      today: sameYearToday,
      withTime: true,
      overrideIntlOptions: {hour: '2-digit', minute: '2-digit', second: '2-digit'}
    });
    expect(timeOverride.querySelectorAll('.i18n')).toHaveLength(0);
    expect(timeOverride.textContent).toContain('14:30:00');

    const clearedTime = formatDate(date, {
      today: sameYearToday,
      withTime: true,
      overrideIntlOptions: {hour: undefined, minute: undefined}
    });
    expect(clearedTime.querySelectorAll('.i18n')).toHaveLength(0);
    expect(clearedTime.textContent).toBe('December 19');

    const numberingOverride = formatDate(date, {
      today: sameYearToday,
      withTime: true,
      overrideIntlOptions: {numberingSystem: 'arab'}
    });
    expect(numberingOverride.querySelectorAll('.i18n')).toHaveLength(0);
    expect(numberingOverride.textContent).toContain('١٩');
    expect(numberingOverride.textContent).toContain('١٤:٣٠');
  });
});
