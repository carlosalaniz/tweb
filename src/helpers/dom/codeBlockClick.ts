/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import findUpClassName from '@helpers/dom/findUpClassName';
import makeIcon from '@components/icon';
import I18n, {LangPackKey} from '@lib/langPack';

export type CodeBlockClickTarget = {
  code: HTMLElement,
  container: HTMLElement | null,
  isWrapToggle: boolean
};

export function createCodeHeaderButton(icon: Icon, className: string, label: LangPackKey) {
  const button = document.createElement('button');
  button.type = 'button';
  button.contentEditable = 'false';
  button.classList.add(
    'code-header-button',
    'hover-primary-effect',
    className
  );
  button.setAttribute('aria-label', I18n.format(label, true));
  const iconElement = makeIcon(icon);
  iconElement.setAttribute('aria-hidden', 'true');
  button.append(iconElement);
  return button;
}

export function getCodeBlockClickTarget(target: EventTarget): CodeBlockClickTarget | null {
  const container = findUpClassName(target, 'code-header') && findUpClassName(target, 'code');
  const code = container?.querySelector<HTMLElement>('.code-code') || findUpClassName(target, 'monospace-text');
  if(!code) {
    return null;
  }
  return {code, container: container || null, isWrapToggle: !!findUpClassName(target, 'code-header-toggle-wrap')};
}

export function toggleCodeBlockWrap({code, container}: CodeBlockClickTarget) {
  if(!container) {
    return;
  }
  const present = container.classList.toggle('is-scrollable');
  code.classList.toggle('no-scrollbar', present);
}
