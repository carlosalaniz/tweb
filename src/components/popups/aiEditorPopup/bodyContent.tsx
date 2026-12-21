import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import {AutoHeight} from '@components/autoHeight';
import Button from '@components/buttonTsx';
import SelectedEffect from '@components/chat/selectedEffect';
import SendContextMenu from '@components/chat/sendContextMenu';
import {IconTsx} from '@components/iconTsx';
import showScheduleSendingPopup from '@components/popups/scheduleSendingPopup';
import {usePopupContext} from '@components/popups/indexTsx';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import Space from '@components/space';
import debounce from '@helpers/schedulers/debounce';
import classNames from '@helpers/string/classNames';
import createMiddleware from '@helpers/solid/createMiddleware';
import {I18nTsx} from '@helpers/solid/i18n';
import {useObserveResize} from '@hooks/useObserveResize';
import rootScope from '@lib/rootScope';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createEffect, createMemo, createSignal, JSX, Match, on, onMount, Show, Switch} from 'solid-js';
import {
  AiSendStyle,
  getAiSendStyleOfRequest,
  getAiSendStyleTab,
  isSameAiSendStyle
} from '@components/chat/aiSendStyles';
import {HeightTransition} from '@helpers/solid/heightTransition';
import {getEnhanceLanguageNameElement} from '@components/chat/dictation/enhance/styles';
import createOptimisticSave from '@helpers/createOptimisticSave';
import {findAiComposeToneByKey} from '@appManagers/utils/aiTones/getAiComposeToneKey';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Section from '@components/section';
import {Transition} from 'solid-transition-group';
import {AiEditorSendOptions} from './aiEditorPopup';
import styles from './bodyContent.module.scss';
import {chooseByUser, useAiEditorPopupContext} from './context';
import {FixTab} from './fixTab';
import {CopyResultButton, Tabs, useIsAppearing} from './parts';
import {StyleTab} from './styleTab';
import {TranslateTab} from './translateTab';
import {useAiEditorTones} from './tones';


type TabKey = ReturnType<typeof getAiSendStyleTab>;

const SendStyleSummary = (props: {style: AiSendStyle}) => {
  const asked = (): JSX.Element => {
    const {style} = props;
    if(style.proofRead) return <I18nTsx key='AiEditor.AlwaysUse.Summary.Fix' />;
    const tone = style.toneNameOrId && <span dir='auto'>{style.toneTitle || style.toneNameOrId}</span>;
    let asked: JSX.Element = tone;
    if(style.translateTo) {
      const language = getEnhanceLanguageNameElement(style.translateTo);
      asked = tone ? <I18nTsx key='AiEditor.AlwaysUse.Summary.StyledLanguage' args={[tone, language]} /> : language;
    }

    if(!style.emojify) return asked;
    return asked ?
      <I18nTsx key='AiEditor.AlwaysUse.Summary.WithEmoji' args={[asked]} /> :
      <I18nTsx key='Emoji' />;
  };

  return <I18nTsx key='AiEditor.AlwaysUse.Summary' args={[asked()]} />;
};

export const AiEditorPopupBodyContent = () => {
  const context = useAiEditorPopupContext();
  const {
    peerId,
    isScheduled,
    onApply,
    onApplyRichMessage,
    onSend,
    onSendRichMessage,
    canSendWhenOnline,
    savedSendStyle,
    onSaveSendStyle,
    actionPending,
    primaryActionSignal: [primaryAction],
    resultTextSignal: [resultText],
    resultRichMessageSignal: [resultRichMessage],
    requestSignal: [request]
  } = context;
  const popup = usePopupContext()!;
  const middleware = popup.middlewareHelper.get();
  const isActive = () => !popup.destroyed && middleware();
  const {toastNew, I18n} = useHotReloadGuard();

  const [effect, setEffect] = createSignal<DocId>();
  const [schedulePending, setSchedulePending] = createSignal(false);
  const hasResult = () => !!(resultRichMessage() || resultText());
  const canSendResult = () => hasResult() && !actionPending() && !schedulePending();

  const prepareSendResult = () => {
    if(!isActive() || !canSendResult()) return;
    const richMessage = resultRichMessage();
    const text = resultText();
    const selectedEffect = effect();
    if(!richMessage && (!text || !onSend)) return;
    return (options?: AiEditorSendOptions) => {
      if(!isActive()) return;
      if(richMessage && onSendRichMessage) {
        return onSendRichMessage(richMessage, {...options, effect: selectedEffect});
      }
      if(text && onSend) return onSend(text, {...options, effect: selectedEffect});
    };
  };
  const sendResult = (options?: AiEditorSendOptions) => prepareSendResult()?.(options);

  const openScheduleAndSend = async() => {
    const send = prepareSendResult();
    if(!send) return;
    setSchedulePending(true);
    try {
      const online = await canSendWhenOnline?.();
      if(!isActive()) return;
      showScheduleSendingPopup({
        canSendWhenOnline: online,
        onPick: (timestamp, repeatPeriod, silent) => send({
          scheduleDate: timestamp,
          scheduleRepeatPeriod: repeatPeriod,
          silent
        })
      });
    } catch{
      if(isActive()) toastNew({langPackKey: 'Error.AnError'});
    } finally {
      setSchedulePending(false);
    }
  };

  const handleSendClick = () => {
    if(!canSendResult()) return;
    if(isScheduled) {
      openScheduleAndSend();
      return;
    }
    sendResult();
  };

  const tones = useAiEditorTones(context);
  // * nothing for a prompt, which the server keeps for no chat, or while nothing is chosen
  const sendStyle = createMemo(() => {
    const args = request();
    const tone = args?.toneNameOrId ? findAiComposeToneByKey(tones.list, args.toneNameOrId) : undefined;
    // * the kept tone named as the chat's style names it until the list has it
    const keptTitle = args?.toneNameOrId === savedSendStyle?.toneNameOrId ? savedSendStyle?.toneTitle : undefined;
    return getAiSendStyleOfRequest(args, tone?.title ?? keptTitle);
  }, undefined, {equals: (a, b) => isSameAiSendStyle(a, b) && a?.toneTitle === b?.toneTitle});

  const [alwaysUse, setAlwaysUse] = createSignal(!!savedSendStyle);
  let keptSendStyle = savedSendStyle;
  // * the latest save decides: refused, the switch shows what the chat keeps
  const saveSendStyle = createOptimisticSave<AiSendStyle | undefined>(async(style) => {
    return (await onSaveSendStyle?.(style)) || Promise.reject();
  }, (confirmed) => {
    if(!isActive()) return;
    keptSendStyle = confirmed;
    setAlwaysUse(!!confirmed);
  });
  const keepSendStyle = (style: AiSendStyle | undefined) => {
    if(!isActive()) return;
    const shown = keptSendStyle;
    keptSendStyle = style;
    saveSendStyle(style, shown);
  };
  const onAlwaysUseChange = (on: boolean) => keepSendStyle(on ? sendStyle() : undefined);
  // * while on, the chat follows what the user chooses, never nothing: only the switch turns it off (tdesktop, iOS)
  createEffect(on(sendStyle, (style) => {
    if(context.choosingByUser && alwaysUse() && style && !isSameAiSendStyle(style, keptSendStyle)) keepSendStyle(style);
  }, {defer: true}));

  const [activeTab, setActiveTab] = createSignal<TabKey>(getAiSendStyleTab(savedSendStyle));
  let switchedTab = false;
  const onTabChange = (key: TabKey) => chooseByUser(context, () => {
    switchedTab = true;
    setActiveTab(key);
  });
  const [hasTransition, setHasTransition] = createSignal(false);

  const [scrollableEl, setScrollableEl] = createSignal<HTMLDivElement>();
  const [scrollableContentEl, setScrollableContentEl] = createSignal<HTMLDivElement>();
  let scrollableContextRef!: ScrollableContextValue;

  const updateScrollable = debounce(() => {
    scrollableContextRef?.onSizeChange();
  }, 100, false, true);

  useObserveResize(() => scrollableContentEl()!, updateScrollable);
  useObserveResize(() => scrollableEl()!, updateScrollable);

  return (
    <div class={styles.bodyContent}>
      <Tabs
        items={[
          {label: 'Translate', icon: 'premium_translate', key: 'translate'},
          {label: 'AiEditor.Style', icon: 'edit_stars', key: 'style'},
          {label: 'AiEditor.Fix', icon: 'search_check', key: 'fix'}
        ]}
        activeKey={activeTab()}
        onTabChange={onTabChange}
      />
      <Space amount='0.5rem' />
      <Scrollable
        tabIndex={0}
        ref={setScrollableEl}
        class={styles.scrollable}
        relative
        withBorders='both'
        contextRef={(value) => void (scrollableContextRef = value)}
      >
        <div class={styles.scrollableContent}> {/* Need a separate wrapper for padding */}
          <AutoHeight
            ref={setScrollableContentEl}
            outerClass={styles.autoHeight}
            hasTransition={hasTransition()}
            overflowHidden
          >
            <Transition
              name='fade-2'
              onBeforeExit={(el) => {
                el.classList.add(styles.exit);
                setHasTransition(true);
              }}
              onAfterExit={() => setHasTransition(false)}
              onBeforeEnter={() => setHasTransition(true)}
              onAfterEnter={() => setHasTransition(false)}
            >
              <Switch>
                <Match when={activeTab() === 'translate'}>
                  {(_) => {
                    const isAppearing = switchedTab ? useIsAppearing(hasTransition) : () => false;
                    return <div><TranslateTab isAppearing={isAppearing()} /></div>
                  }}
                </Match>
                <Match when={activeTab() === 'style'}>
                  <div><StyleTab /></div>
                </Match>
                <Match when={activeTab() === 'fix'}>
                  {(_) => {
                    const isAppearing = switchedTab ? useIsAppearing(hasTransition) : () => false;
                    return <div><FixTab isAppearing={isAppearing()} /></div>
                  }}
                </Match>
              </Switch>
            </Transition>
          </AutoHeight>
          <HeightTransition>
            {/* * only for what the chat can keep, as in tdesktop and iOS */}
            <Show when={onSaveSendStyle && !!sendStyle()}>
              <div class='overflow-hidden'>
                <Section class={styles.alwaysUse} caption='AiEditor.AlwaysUse.Footer' noShadow>
                  <Row disabled={actionPending() || schedulePending()}>
                    <Row.CheckboxFieldToggle>
                      <CheckboxFieldTsx
                        toggle
                        signal={[alwaysUse, setAlwaysUse]}
                        disabled={actionPending() || schedulePending()}
                        onChange={onAlwaysUseChange}
                      />
                    </Row.CheckboxFieldToggle>
                    <Row.Title><I18nTsx key='AiEditor.AlwaysUse' /></Row.Title>
                    <Show when={sendStyle()} keyed>
                      {(style) => <Row.Subtitle><SendStyleSummary style={style} /></Row.Subtitle>}
                    </Show>
                  </Row>
                </Section>
              </div>
            </Show>
          </HeightTransition>
        </div>
      </Scrollable>
      <Space amount='0.5rem' />
      <div class={styles.footerButtons}>
        <CopyResultButton />
        <Button
          class={styles.applyButton}
          primaryFilled
          disabled={actionPending() || schedulePending() || (primaryAction()?.disabled() ?? !hasResult())}
          onClick={() => {
            const action = primaryAction();
            if(action) {
              action.onClick();
              return;
            }
            const richMessage = resultRichMessage();
            const text = resultText();
            if(richMessage && onApplyRichMessage) {
              onApplyRichMessage(richMessage, request());
            } else if(text) {
              onApply(text, request());
            }
          }}
        >
          <I18nTsx key={primaryAction()?.langKey || 'Apply'} />
        </Button>
        <Show when={onSend || onSendRichMessage} keyed>
          {(_send) => {
            let sendButton!: HTMLElement;

            const withEffects = () => peerId.isUser() && peerId !== rootScope.myId;

            if(!isScheduled) {
              onMount(() => {
                const sendMenu = new SendContextMenu({
                  onSilentClick: () => sendResult({silent: true}),
                  onScheduleClick: openScheduleAndSend,
                  onSendWhenOnlineClick: () => sendResult({scheduleDate: SEND_WHEN_ONLINE_TIMESTAMP}),
                  onOpen: canSendResult,
                  openSide: 'top-left',
                  onContextElement: sendButton,
                  middleware: createMiddleware().get(),
                  canSendWhenOnline,
                  withEffects,
                  effect: () => effect() ?? '',
                  onEffect: setEffect
                });

                sendMenu.setPeerParams({peerId, isPaid: false});
              });
            }

            return (
              // The selected effect badge overflows the button, which clips its
              // own content, so it lives in this wrapper alongside the button
              <div class={styles.sendButtonWrapper}>
                <Button
                  ref={sendButton}
                  class={styles.roundButton}
                  primaryFilled
                  disabled={!canSendResult()}
                  aria-label={I18n.format('Send', true)}
                  onClick={handleSendClick}
                >
                  <IconTsx class={classNames(styles.roundButtonIcon, 'icon-mirror')} icon='logo' />
                </Button>
                <Show when={!isScheduled}>
                  <SelectedEffect effect={() => effect() ?? ''} />
                </Show>
              </div>
            );
          }}
        </Show>
      </div>
    </div>
  );
};
