import type {RichText} from '@layer';

// The host page wires each button's action because the same rich text can render in different surfaces.
const buttons = new WeakMap<HTMLElement, RichText.textButton>();

export const RICH_TEXT_BUTTON_ATTRIBUTE = 'data-rich-button';
export const RICH_TEXT_BUTTON_SELECTOR = `[${RICH_TEXT_BUTTON_ATTRIBUTE}]`;

export function setRichTextButton(element: HTMLElement, button: RichText.textButton) {
  element.setAttribute(RICH_TEXT_BUTTON_ATTRIBUTE, '');
  buttons.set(element, button);
}

export function getRichTextButton(element: HTMLElement) {
  return buttons.get(element);
}

/** `richButtonStyle.link` makes a callback button (or a disabled one) of the text a link of it, as tdesktop: other types ignore it */
export function isRichTextButtonLink(button: RichText.textButton) {
  return !!button.style?.pFlags.link && (
    button.type._ === 'inlineButtonTypeCallback' ||
    button.type._ === 'inlineButtonTypeDisabled'
  );
}
