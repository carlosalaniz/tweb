import contextMenuController from '@helpers/contextMenuController';
import Modes from '@config/modes';
import {attachClickEvent, isKeyboardClick} from '@helpers/dom/clickEvent';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import {FloatingMenuDirection, getMenuMountTarget, positionFloatingMenu} from '@helpers/positionMenu';
import {doubleRaf} from '@helpers/schedulers';

export type FloatingButtonMenuDirection = FloatingMenuDirection;

export type AttachFloatingButtonMenuOptions = {
  element: HTMLElement;
  triggerEvent: keyof HTMLElementEventMap | Array<keyof HTMLElementEventMap>;
  direction: FloatingButtonMenuDirection;
  level: number;
  offset?: [number, number];
  createMenu: () => HTMLElement | Promise<HTMLElement>;
  canOpen?: (event: Event) => boolean;
  onClose?: () => void;
};

export default function attachFloatingButtonMenu({
  element,
  triggerEvent,
  direction,
  level,
  offset = [0, 0],
  createMenu,
  canOpen = () => true,
  onClose: onCloseArg
}: AttachFloatingButtonMenuOptions) {
  const triggerEvents = Array.isArray(triggerEvent) ? triggerEvent : [triggerEvent];
  let opened = false;
  let hovered = false;
  let requestId = 0;

  const listener = (event: Event): void => void (async() => {
    const activatedWithKeyboard = event.type === 'keydown' || isKeyboardClick(event);
    hovered = true;
    if(opened && activatedWithKeyboard) contextMenuController.focusAdditionalMenu(element);
    if(opened || !canOpen(event)) return;
    const currentRequestId = ++requestId;

    const triggerBcr = element.getBoundingClientRect();

    let menu: HTMLElement | undefined;
    try {
      menu = await createMenu();
    } catch{}

    if(
      !menu ||
      opened ||
      currentRequestId !== requestId ||
      (!hovered && !activatedWithKeyboard) ||
      !canOpen(event) ||
      !contextMenuController.isOpened()
    ) {
      return;
    }

    opened = true;

    const onClose = async() => {
      opened = false;
      onCloseArg?.();
    };

    getMenuMountTarget(element).append(menu);

    positionFloatingMenu(triggerBcr, menu, direction, offset);

    await doubleRaf();
    if(currentRequestId !== requestId || !contextMenuController.isOpened()) {
      opened = false;
      menu.remove();
      return;
    }

    contextMenuController.addAdditionalMenu(menu, element, level, onClose, activatedWithKeyboard);
  })();

  const onMouseLeave = () => {
    hovered = false;
    ++requestId;
  };

  triggerEvents.forEach((event) => element.addEventListener(event, listener));
  const hoverTriggered = triggerEvents.includes('mouseenter');
  const detachActivation = Modes.a11y && hoverTriggered && !triggerEvents.includes('click') ?
    attachClickEvent(element, listener) :
    undefined;
  if(hoverTriggered) {
    element.addEventListener('mouseleave', onMouseLeave);
    if(Modes.a11y) element.addEventListener('keydown', onKeyDown);
  }

  return () => {
    ++requestId;
    triggerEvents.forEach((event) => element.removeEventListener(event, listener));
    element.removeEventListener('mouseleave', onMouseLeave);
    element.removeEventListener('keydown', onKeyDown);
    detachActivation?.();
  };

  function onKeyDown(e: KeyboardEvent) {
    // * a submenu opens at the inline end: ArrowLeft opens it in RTL
    if(e.key !== getInlineArrowKeys().next && e.key !== 'Enter' && e.key !== ' ') {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    listener(e);
  }
}
