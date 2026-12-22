import {Accessor, createEffect, createRenderEffect, JSX, on} from 'solid-js';
import I18n, {FormatterArgument, FormatterArguments, LangPackKey} from '@lib/langPack';
import {attachClassName} from '@helpers/solid/classname';
import {resolveElements} from '@solid-primitives/refs';

export function bindLocalizedAriaLabel(
  el: HTMLElement,
  getExplicitLabel: () => string | undefined,
  getKey: () => LangPackKey | undefined
) {
  let ariaLabelIntl: I18n.IntlElement;
  createRenderEffect(() => {
    const explicitLabel = getExplicitLabel();
    if(explicitLabel) {
      ariaLabelIntl?.update({key: undefined});
      el.setAttribute('aria-label', explicitLabel);
      return;
    }

    const key = getKey();
    if(key) {
      if(!ariaLabelIntl) {
        ariaLabelIntl = new I18n.IntlElement({element: el, key, property: 'aria-label'});
      } else {
        ariaLabelIntl.compareAndUpdate({key});
      }
    } else {
      ariaLabelIntl?.update({key: undefined});
      el.removeAttribute('aria-label');
    }
  });
}

/**
 * For a component that takes its name as a key (`ariaLabel`) or as a ready string (`aria-label`): what to call in the
 * element's `ref`. It owns the attribute then, so the JSX leaves `aria-label` out; without a key there is nothing to own.
 */
export function localizedAriaLabelRef(props: {ariaLabel?: LangPackKey, 'aria-label'?: string}) {
  return 'ariaLabel' in props ?
    (el: HTMLElement) => bindLocalizedAriaLabel(el, () => props['aria-label'], () => props.ariaLabel) :
    undefined;
}

export function I18nTsx(props: {
  key: LangPackKey,
  class?: string,
  args?: JSX.Element | (JSX.Element | FormatterArgument)[],
}) {
  const argsEls = resolveElements(() => props.args, it => it instanceof Node || typeof it === 'string');
  const args: Accessor<FormatterArguments> = () => argsEls.toArray()

  const el = new I18n.IntlElement({
    key: props.key,
    args: args()
  })

  attachClassName(el.element, () => props.class || '');

  createEffect(on(() => [props.key, args()] as const, ([key, args], _prev) => {
    el.update({key, args});
  }, {defer: true}))

  return el.element;
}
