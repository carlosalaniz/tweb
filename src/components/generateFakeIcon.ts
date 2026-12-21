import {_i18n, LangPackKey} from '@lib/langPack';

export function generateWarningBadge(langKey: Extract<LangPackKey, 'ScamMessage' | 'FakeMessage' | 'SpamBadge'>) {
  const span = document.createElement('span');
  span.classList.add('badge-fake');
  _i18n(span, langKey);
  return span;
}

/** Puts `badge` after what `container` holds, or takes it away; returns the badge shown, if any */
export function toggleWarningBadge(
  container: HTMLElement,
  badge: HTMLElement | undefined,
  marked: boolean,
  langKey: Parameters<typeof generateWarningBadge>[0]
) {
  if(!!badge === marked) {
    return badge;
  }

  if(marked) {
    container.append(badge = generateWarningBadge(langKey));
    return badge;
  }

  badge?.remove();
}

export default function generateFakeIcon(isScam?: boolean) {
  return generateWarningBadge(isScam ? 'ScamMessage' : 'FakeMessage');
}
