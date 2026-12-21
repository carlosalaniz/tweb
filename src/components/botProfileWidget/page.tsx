import type {BotProfileWidget, User, UserFull} from '@layer';
import type {WidgetHost} from 'widget-sandbox/host/widget-host';
import styles from '@components/botProfileWidget/page.module.scss';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import ButtonIcon from '@components/buttonIcon';
import Button from '@components/buttonTsx';
import toastError from '@components/toastError';
import Modes from '@config/modes';
import getUserStatusString from '@components/wrappers/getUserStatusString';
import {observeResize} from '@components/resizeObserver';
import idleController from '@helpers/idleController';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import {onAppWindowChange} from '@helpers/appWindow';
import type Scrollable from '@components/scrollable';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import themeController from '@helpers/themeController';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {i18n} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {handleWidgetAction} from '@lib/widgetSandbox/actions';
import {copyWidgetText, createWidgetRequestHandler, getWidgetData, getWidgetViewer} from '@lib/widgetSandbox/messageWidget';
import {getWidgetSource} from '@lib/widgetSandbox/payload';
import {checkLiveWidgets, getWidgetHostDefaults, LiveWidget, prepareWidget, registerLiveWidget, widgetReducedMotion} from '@lib/widgetSandbox/runtime';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import {reachPoint} from '@components/widgetSandbox/staging';
import showFrozenPopup from '@components/popups/frozen';
import {useIsFrozen} from '@stores/appState';
import {pollProfileWidget} from '@lib/widgetSandbox/publicData';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {createProfileWidgetStorage} from '@lib/widgetSandbox/storage';
import {getWidgetTheme} from '@lib/widgetSandbox/theme';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {Accessor, createEffect, createMemo, createSignal, JSX, on, onCleanup, onMount, Show, untrack} from 'solid-js';

type PageAction = 'restart' | 'start' | 'openApp';

// between the header row and what the widget draws below it
const HEADER_GAP = 8;

type PageDefinition = Pick<BotProfileWidget, 'payload'> & {canQuery: boolean, backgroundQuery: boolean};

// a new page is a new widget or new rights; a change of its data is handed to the running one
function sameDefinition(a: PageDefinition | undefined, b: PageDefinition | undefined) {
  if(a === b) return true;
  if(!a || !b || a.canQuery !== b.canQuery || a.backgroundQuery !== b.backgroundQuery) return false;
  return compareUint8Arrays(a.payload, b.payload);
}

/**
 * A bot's profile page drawn by its widget (`userFull.bot_profile_widget`): the column's width, at least its height
 * and at most the framework's page ceiling, scrolled with the column. The bot's name and the page's action (Start,
 * Restart, Open App — tdesktop's BotWidgetPage) lie over it on their own backings, and the widget is told how much of
 * it they cover (the content safe area).
 */
export default function BotProfileWidgetPage(props: {
  user: Accessor<User.user>,
  userFull: Accessor<UserFull.userFull>,
  scrollable: Scrollable,
  onShowProfile: () => void,
  onOpenApp: () => void,
  // below the bot's name, over the widget, and counted in what covers it (tdesktop's BotWidgetPage)
  warning?: JSX.Element
}) {
  const {rootScope, appSidebarRight} = useHotReloadGuard();
  const managers = bindManagersToSession(rootScope.managers);
  const botId = props.user().id as BotId;
  const peerId = botId.toPeerId(false);
  // the full user comes from a store that changes it in place: its fields are read to follow it
  const widget = () => props.userFull().bot_profile_widget;
  const definition = createMemo((): PageDefinition | undefined => {
    const current = widget();
    return current && {
      payload: current.payload,
      canQuery: !!current.pFlags.can_query,
      backgroundQuery: !!current.pFlags.background_query
    };
  }, undefined, {equals: sameDefinition});
  const [height, setHeight] = createSignal<number>();
  const [viewportHeight, setViewportHeight] = createSignal(props.scrollable.container.clientHeight);
  const [watching, setWatching] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  // out of sight the widget is paused and asks nothing, as the chat's widgets are: another tab over it in the column, the
  // column closed (hidden by a transform, which no observer sees), the window idle (another browser tab, the app behind)
  const [intersecting, setIntersecting] = createSignal(true);
  // the column may be built hidden (a profile filled before the column first opens): the widget starts once the page has
  // a size, as it runs its first layout then (tdesktop's refreshGeometry)
  const [laidOut, setLaidOut] = createSignal(false);
  const [columnShown, setColumnShown] = createSignal(true);
  const [windowIdle, setWindowIdle] = createSignal(idleController.isIdle);
  const inView = () => intersecting() && columnShown() && !windowIdle();
  let page!: HTMLDivElement, frame!: HTMLDivElement, chrome!: HTMLDivElement, actionBar: HTMLDivElement | undefined;
  let host: WidgetHost | undefined;
  const getPageTheme = () => getWidgetTheme(page, themeController.isNight() ? 'dark' : 'light');

  const action = createMemo((): PageAction | undefined => {
    if(props.userFull().pFlags.blocked) return 'restart';
    if(!definition()?.canQuery) return 'start';
    if(props.user().pFlags.bot_has_main_app) return 'openApp';
  });

  // what the header row and the action cover of the widget, from its edges (read on their resizes, not per frame)
  const [contentSafeArea, setContentSafeArea] = createSignal({top: 0, bottom: 0});
  const measureContentSafeArea = () => {
    setContentSafeArea({
      top: chrome.offsetHeight + HEADER_GAP,
      bottom: actionBar?.isConnected ? actionBar.offsetHeight : 0
    });
  };

  const unobserve = observeResize(props.scrollable.container, () => {
    const value = props.scrollable.container.clientHeight;
    setViewportHeight(value);
    host?.setViewportHeight(value);
  });
  onCleanup(unobserve);

  // the engines the chat's widgets share: hidden the longest past MAX_LIVE_WIDGETS, the page gives its engine back and
  // starts again once seen
  const [parked, setParked] = createSignal(false);
  const live: LiveWidget = {visible: undefined, lastVisibleAt: 0, park: () => setParked(true)};

  createEffect(on([definition, laidOut, parked], ([current, laidOut, parked]) => {
    if(!current || !laidOut || parked) return;
    let destroyed = false, created: WidgetHost | undefined;
    live.visible = untrack(inView);
    onCleanup(registerLiveWidget(live));
    setFailed(false);
    const storage = createProfileWidgetStorage(managers, botId);
    Promise.all([prepareWidget(storage), getWidgetSource(current)]).then(([{runtime, storage: stored, transport, engine}, html]) => {
      if(destroyed) return;
      const {canQuery, backgroundQuery} = current;
      created = host = runtime.createHost(frame, html, {
        ...getWidgetHostDefaults(),
        theme: getPageTheme(),
        contentSafeArea: untrack(contentSafeArea),
        viewportHeight: untrack(viewportHeight),
        visible: untrack(inView),
        storage: stored,
        transport,
        engine,
        data: getWidgetData(untrack(widget) ?? {}),
        // a page is in no chat; before Start it may not ask the bot anything, nor know who looks at it
        context: {
          surface: 'profile',
          canQuery,
          backgroundQuery,
          viewer: canQuery ? getWidgetViewer() : undefined
        },
        onRequest: canQuery ? createWidgetRequestHandler((data) => managers.appWidgetsManager.getProfileWidgetQueryAnswer(botId, data)) : undefined,
        onCopyText: copyWidgetText,
        onWatchPublicData: (on) => created === host && setWatching(on),
        onResize: (value) => created === host && setHeight(value),
        onAction: handleWidgetAction,
        onStorageCommit: (area, values) => storage.commit(area, values),
        // a point of the page out of the column's sight (below it, under its header) is brought into it for the query
        hitTestable: (x, y) => reachPoint(created?.element ?? frame.firstElementChild as HTMLElement, x, y, page),
        onDead: () => created === host && setWatching(false)
      });
    }).catch(() => !destroyed && setFailed(true));

    onCleanup(() => {
      destroyed = true;
      storage.flush();
      if(host === created) host = undefined;
      created?.destroy();
      setWatching(false);
    });
  }));

  createEffect(() => {
    const current = widget();
    if(current) {
      const data = getWidgetData(current);
      untrack(() => host?.setData(data));
    }
  });

  createEffect(on(contentSafeArea, (area) => host?.setContentSafeArea(area), {defer: true}));
  // the action gone (Start pressed, the bot now answering) takes its band with it: no resize tells of an element removed
  createEffect(on(() => !!action(), (shown) => !shown && measureContentSafeArea(), {defer: true}));
  subscribeOn(idleController)('change', setWindowIdle);
  onMount(() => {
    measureContentSafeArea();
    onCleanup(observeResize(chrome, measureContentSafeArea));
    // a page in the right column follows its toggle; the tab may be filled before it is put there
    const column = appSidebarRight.sidebarEl;
    const updateColumnShown = () => setColumnShown(!column.contains(page) || !column.inert);
    subscribeOn(rootScope)('right_sidebar_toggle', updateColumnShown);
    const observer = createAppWindowIntersectionObserver(([entry]) => {
      setIntersecting(entry.isIntersecting);
      updateColumnShown();
      if(entry.isIntersecting && !untrack(laidOut)) {
        setViewportHeight(props.scrollable.container.clientHeight);
        measureContentSafeArea();
        setLaidOut(true);
      }
    });
    observer.observe(page);
    onCleanup(() => observer.disconnect());
    // the app moved into Document PiP and back: the renderer follows the page's window, once the page is moved there
    // (right after the window changes, in the same task)
    onCleanup(onAppWindowChange(() => queueMicrotask(() => host?.rebind())));

    // the column's close and menu buttons lie over the widget too: each gets a backing of its own. What the profile's
    // scroll left on the column (its filled header, white buttons over a photo) is the plain profile's, not the page's
    const tab = page.closest('.tabs-tab');
    tab?.classList.remove('header-filled', 'need-white');
    tab?.classList.add(styles.hasPage);
    onCleanup(() => tab?.classList.remove(styles.hasPage));
  });

  // the theme a switch of night mode or of the app's theme gives the column, and the text size
  subscribeOn(rootScope)('theme_changed', () => {
    host?.setTheme(getPageTheme());
  });
  subscribeOn(rootScope)('settings_updated', ({key}) => {
    if(key === 'settings.messagesTextSize') host?.setTheme(getPageTheme());
  });

  createEffect(on(inView, (visible) => {
    live.visible = visible;
    if(visible) {
      live.lastVisibleAt = Date.now();
      setParked(false);
    }

    host?.setVisible(visible);
    if(!visible) checkLiveWidgets();
  }, {defer: true}));
  createEffect(on(widgetReducedMotion, (value) => host?.setReducedMotion(value), {defer: true}));

  // a page watching its shared state asks for it at the server's pace while it is in sight
  createEffect(() => {
    if(!watching() || !inView()) return;
    onCleanup(pollProfileWidget(() => managers.appWidgetsManager.pollProfileWidgetPublicData(botId)));
  });

  // one Start at a time: without the a11y layer the button is no <button> a pending click could disable
  let starting: Promise<void> | undefined;
  const onAction = () => {
    const kind = action();
    if(kind === 'openApp') {
      props.onOpenApp();
      return;
    }

    // a frozen account may write to the appeal bot only (canSendToPeer); startBot unblocks the bot first (Restart) and
    // sends the bare command, as tdesktop's page does (SendStartCommand, commandOnly)
    return starting ??= (async() => {
      if(useIsFrozen() && !await managers.appMessagesManager.canSendToPeer(peerId)) {
        showFrozenPopup();
        return;
      }

      await managers.appMessagesManager.startBot(botId);
    })().catch((err: ApiError) => {
      toastError(err, 'start bot error', managers);
    }).finally(() => starting = undefined);
  };

  // native buttons only with the a11y layer: one focused by a click would take the Enter meant for the chat's draft
  const profileButton = ButtonIcon('info', {ariaLabel: 'BotProfileWidget.ViewProfile', asDiv: !Modes.a11y});
  profileButton.classList.add(styles.profileButton);
  attachClickEvent(profileButton, () => props.onShowProfile());

  return (
    <div
      ref={page}
      class={styles.page}
      style={{height: Math.max(height() ?? 0, viewportHeight()) + 'px'}}
    >
      <div class={styles.topLine}>
        <div ref={chrome} class={styles.chrome}>
          <div class={styles.header}>
            <div class={styles.title}>
              <PeerTitleTsx peerId={peerId} withIcons />
              <div class={styles.status}>{getUserStatusString(props.user())}</div>
            </div>
            {profileButton}
          </div>
          {props.warning}
        </div>
      </div>
      <div ref={frame} class={styles.frame} />
      <Show when={failed()}>
        <div class={styles.failed}>{i18n('Widget.Failed')}</div>
      </Show>
      <div class={styles.spacer} />
      <div class={styles.actionLine}>
        <Show when={action()}>
          {(kind) => (
            <div
              ref={(element) => {
                actionBar = element;
                onCleanup(observeResize(element, measureContentSafeArea));
              }}
              class={styles.actionBar}
            >
              <Button
                ref={ensureButtonSemantics}
                class={styles.actionButton}
                as={Modes.a11y ? 'button' : 'div'}
                primaryFilled
                text={kind() === 'restart' ? 'BotUnblock' : kind() === 'start' ? 'BotStart' : 'BotProfileOpenApp'}
                onClick={onAction}
              />
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
