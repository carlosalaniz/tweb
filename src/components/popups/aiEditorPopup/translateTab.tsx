import A11yButton from '@components/a11yButton';
import {AutoHeight} from '@components/autoHeight';
import Scrollable from '@components/scrollable2';
import {I18nTsx} from '@helpers/solid/i18n';
import classNames from '@helpers/string/classNames';
import type {AiComposeTone} from '@layer';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createSignal, Show} from 'solid-js';
import styles from './bodyContent.module.scss';
import {chooseByUser, takeSavedSendStyle, useAiEditorPopupContext, useAiEditorRequest} from './context';
import {Divider, Original, Result, Tone, ToneButtons, ToneChoiceProps, useTransitionGroupWhenMeasured} from './parts';
import {useAiEditorTones, useKeptToneChoice} from './tones';
import {previewStyles} from '@components/popups/previewCard';
import {getAiSendStyleTab} from '@components/chat/aiSendStyles';
import {getEnhanceLanguageNameElement} from '@components/chat/dictation/enhance/styles';


/** The styles a translation can be made in, under the languages: tdesktop's and iOS's language picker has them */
const TranslateStyles = (props: ToneChoiceProps<AiComposeTone | undefined>) => (
  <Scrollable class={classNames(styles.tonesList, styles.translateStyles)} axis='x' relative>
    <Tone
      icon='flag'
      name={<I18nTsx key='AiEditor.StyleNeutral' />}
      selected={!props.chosen}
      onClick={() => props.onChoose(undefined)}
    />
    <ToneButtons tones={props.tones} chosen={props.chosen} onChoose={props.onChoose} />
  </Scrollable>
);

export const TranslateTab = (props: {
  isAppearing: boolean;
}) => {
  const {usePeerTranslation, pickLanguage, HotReloadGuard} = useHotReloadGuard();
  const context = useAiEditorPopupContext();
  const {peerId, text: originalText} = context;

  const peerTranslation = usePeerTranslation(peerId);

  const savedTranslation = takeSavedSendStyle(context, (style) => getAiSendStyleTab(style) === 'translate');
  const [emojify, setEmojify] = createSignal(!!savedTranslation?.emojify);
  const [language, setLanguage] = createSignal<TranslatableLanguageISO>(
    (savedTranslation?.translateTo as TranslatableLanguageISO) || peerTranslation.language()
  );
  const tones = useAiEditorTones(context);
  const [tone, setTone] = createSignal<AiComposeTone>();
  const keptToneChoice = useKeptToneChoice(tones, savedTranslation, tone, setTone);

  const {Wrapper, onMeasured} = useTransitionGroupWhenMeasured();

  const request = () => ({
    text: originalText,
    translateTo: language(),
    ...keptToneChoice.request(),
    emojify: emojify()
  });
  useAiEditorRequest(context, request);

  // * a style chosen under the languages keeps the language, as in tdesktop. The picker is a popup of its own, out of
  // * this one's providers
  const onLanguageClick = async() => {
    let lang: TranslatableLanguageISO;
    try {
      lang = await pickLanguage(false, undefined, (close) => (
        <Show when={tones.state() === 'ready'}>
          <HotReloadGuard>
            <TranslateStyles tones={tones.list} chosen={tone()} onChoose={(chosen) => {
              chooseByUser(context, () => {
                keptToneChoice.cancel();
                setTone(chosen);
              });
              close();
            }} />
          </HotReloadGuard>
        </Show>
      ));
    } catch{
      return;
    }

    chooseByUser(context, () => {
      setLanguage(lang);
      peerTranslation.setLanguage(lang);
    });
  };

  const languageName = () => {
    const name = getEnhanceLanguageNameElement(language());
    const chosen = tone();
    return chosen ? <I18nTsx key='AiEditor.LanguageWithStyle' args={[name, <span dir='auto'>{chosen.title}</span>]} /> : name;
  };

  return (
    <AutoHeight outerClass={styles.tabContent}>
      <Wrapper>
        <Original isAppearing={props.isAppearing} text={originalText} onMeasured={onMeasured} />
        <Divider />
        <Result
          isAppearing={props.isAppearing}
          overrideTitle={
            <I18nTsx
              class={previewStyles.resultTitle}
              key='AiEditor.TranslateTo'
              args={[
                <A11yButton as='span' ripple class={previewStyles.resultLanguage} onClick={onLanguageClick}>
                  {/* * the ripple's element is in this one too: what changes takes a place of its own */}
                  <span>{languageName()}</span>
                </A11yButton>
              ]}
            />
          }
          emojify={emojify()}
          onEmojify={() => chooseByUser(context, () => setEmojify(!emojify()))}
          composeMessageWithAiArgs={request()}
        />
      </Wrapper>
    </AutoHeight>
  );
};
