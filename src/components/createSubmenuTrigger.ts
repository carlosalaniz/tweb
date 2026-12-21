import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {getMiddleware, Middleware, MiddlewareHelper} from '@helpers/middleware';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {i18n} from '@lib/langPack';
import {ButtonMenuItemOptionsVerifiable, isButtonMenuItemDisabled} from '@components/buttonMenu';
import attachFloatingButtonMenu, {FloatingButtonMenuDirection} from '@components/floatingButtonMenu';
import Icon from '@components/icon';


let submenuHelperIdSeed = 0;

export type CreateSubmenuArgs = {
  middleware: Middleware;
};

type CreateSubmenuTriggerArgs<T> = {
  options: Pick<ButtonMenuItemOptionsVerifiable, 'text' | 'regularText' | 'icon' | 'verify' | 'separator' | 'separatorDown' | 'onClose'> & T;
  createSubmenu: (args: CreateSubmenuArgs) => MaybePromise<HTMLElement>;
  direction?: FloatingButtonMenuDirection;
  level?: number;
};

export default function createSubmenuTrigger<T = {}>({
  options,
  createSubmenu,
  level = 2,
  direction = 'right-start'
}: CreateSubmenuTriggerArgs<T>) {
  let
    suppressHover = false,
    currentMiddleware: MiddlewareHelper | undefined,
    detachTriggerListeners: (() => void) | undefined
  ;

  const onOpen = () => {
    const element = menuBtnOptions.element;
    if(!element) return;
    // Menu item nodes are reused by several context-menu implementations.
    // Re-opening must replace the prior hover/keyboard listeners instead of
    // stacking another async submenu creator on the same trigger.
    detachTriggerListeners?.();
    currentMiddleware?.destroy();
    const middlewareHelper = currentMiddleware = getMiddleware();

    element.classList.add('submenu-trigger');
    element.setAttribute('aria-haspopup', 'menu');
    element.setAttribute('aria-expanded', 'false');

    // ButtonMenuItem already stops the click. Stopping it in capture would also
    // block the trigger's own click when there was no preceding hover.
    detachTriggerListeners = attachFloatingButtonMenu({
      element,
      direction,
      createMenu: async() => {
        const menu = await createSubmenu({middleware: middlewareHelper.get()});
        menu.classList.add('btn-menu-submenu');
        return menu;
      },
      offset: [-5, -5],
      level,
      triggerEvent: ['mouseenter', CLICK_EVENT_NAME],
      canOpen: (event) => !(suppressHover && event.type === 'mouseenter') && !isButtonMenuItemDisabled(element),
      onClose: onClose
    });
  };

  const onClose = async() => {
    currentMiddleware?.destroy();
    suppressHover = true;
    await pause(200);
    suppressHover = false;
  };

  const menuBtnOptions: ButtonMenuItemOptionsVerifiable & T = {
    ...options,
    keepOpen: true,

    get regularText() {
      const content = document.createElement('span');
      content.classList.add('submenu-label');
      const text = document.createElement('span');
      text.classList.add('submenu-label-text');
      const regularText = options.regularText;
      if(regularText !== undefined) {
        text.append(regularText);
      } else if(options.text) {
        text.append(i18n(options.text));
      }
      content.append(text, Icon('arrowhead', 'submenu-label-arrow'));
      return content;
    },
    onClick: noop,
    onOpen,
    onClose,
    dispose: () => {
      detachTriggerListeners?.();
      detachTriggerListeners = undefined;
      currentMiddleware?.destroy();
      currentMiddleware = undefined;
    },
    id: submenuHelperIdSeed++
  };

  delete menuBtnOptions.text;

  return menuBtnOptions;
}
