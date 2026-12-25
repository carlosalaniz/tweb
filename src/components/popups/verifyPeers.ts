import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import confirmationPopup from '@components/confirmationPopup';
import InputField from '@components/inputField';
import showPickUserPopup from '@components/popups/pickUser';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type {BotVerifierSettings, ChatFull, MessageEntity, TextWithEntities, UserFull} from '@layer';
import type {LangPackKey} from '@lib/langPack';
import {wrapPopupDescription} from '@components/popups/peer';
import type {AppManagers} from '@lib/managers';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

type VerifyPhrases = {
  title: LangPackKey,
  about: LangPackKey,
  remove: LangPackKey
};

// tdesktop's bot_verification_description_length_limit default
const DESCRIPTION_LENGTH_LIMIT = 70;

async function getVerifyPhrases(peerId: PeerId, managers: AppManagers): Promise<VerifyPhrases> {
  if(peerId.isUser()) {
    return await managers.appUsersManager.isBot(peerId.toUserId()) ?
      {title: 'BotVerify.Bot', about: 'BotVerify.About.Bot', remove: 'BotVerify.Remove.Bot'} :
      {title: 'BotVerify.User', about: 'BotVerify.About.User', remove: 'BotVerify.Remove.User'};
  }

  return await managers.appPeersManager.isBroadcast(peerId) ?
    {title: 'BotVerify.Channel', about: 'BotVerify.About.Channel', remove: 'BotVerify.Remove.Channel'} :
    {title: 'BotVerify.Group', about: 'BotVerify.About.Group', remove: 'BotVerify.Remove.Group'};
}

// a refusal keeps the confirmation open (its callback answers false)
async function setVerification(botId: BotId, peerId: PeerId, managers: AppManagers, enabled: boolean, description?: TextWithEntities) {
  let done: boolean;
  try {
    done = await managers.appBotsManager.setCustomVerification(botId, peerId, enabled, description);
  } catch(err) {
    toastError(err as ApiError, 'bot verification error', managers);
    return false;
  }

  // a `false` is a refusal too (Telegram for Android's BotVerifySheet)
  if(!done) toastNew({langPackKey: 'Error.AnError'});
  return done;
}

async function confirmVerify(botId: BotId, peerId: PeerId, settings: BotVerifierSettings, managers: AppManagers) {
  const [phrases, appConfig, peerTitle] = await Promise.all([
    getVerifyPhrases(peerId, managers),
    managers.apiManager.getAppConfig(),
    wrapPeerTitle({peerId, onlyFirstName: peerId.isUser()})
  ]);
  // the confirmation opens over whatever account is shown: one switched away from has nobody to answer it
  if(isSessionLeaving(getManagersSession(managers))) return;

  // the verifier's own description goes unless the bot may set one for each peer
  let inputField: InputField | undefined, editor: ReturnType<typeof attachPlainMessageEditor> | undefined;
  if(settings.pFlags.can_modify_custom_description) {
    inputField = new InputField({
      label: 'DescriptionPlaceholder',
      maxLength: appConfig.bot_verification_description_length_limit ?? DESCRIPTION_LENGTH_LIMIT,
      canHaveFormatting: ['link']
    });
    editor = attachPlainMessageEditor(inputField.input);
    if(settings.custom_description) {
      // through the setter: the counter and the limit see it from the start
      inputField.value = settings.custom_description;
    }
  }

  const verify = async() => {
    let description: TextWithEntities | undefined;
    if(editor) {
      const {value: text, entities} = editor.getRichValue(true);
      description = {
        _: 'textWithEntities',
        text,
        // a verification's description may only link
        entities: entities.filter((entity): entity is MessageEntity.messageEntityTextUrl => entity._ === 'messageEntityTextUrl')
      };
    }

    if(!await setVerification(botId, peerId, managers, true, description)) return false;
    toastNew({langPackKey: 'BotVerify.Sent', langPackArguments: [await wrapPeerTitle({peerId, onlyFirstName: peerId.isUser()})]});
  };

  try {
    await confirmationPopup({
      titleLangKey: phrases.title,
      descriptionLangKey: 'BotVerify.Text',
      descriptionLangArgs: [peerTitle],
      inputField,
      content: inputField && wrapPopupDescription(phrases.about),
      button: {langKey: phrases.title, callback: verify}
    });
  } catch{} finally {
    editor?.destroy();
  }
}

async function confirmRemoveVerification(botId: BotId, peerId: PeerId, managers: AppManagers) {
  const phrases = await getVerifyPhrases(peerId, managers);
  if(isSessionLeaving(getManagersSession(managers))) return;
  try {
    await confirmationPopup({
      titleLangKey: 'BotVerify.RemoveTitle',
      descriptionLangKey: phrases.remove,
      button: {
        langKey: 'Remove',
        isDanger: true,
        callback: async() => {
          if(!await setVerification(botId, peerId, managers, false)) return false;
          toastNew({langPackKey: 'BotVerify.RemoveDone'});
        }
      }
    });
  } catch{}
}

// a verifier bot's owner picks a user, bot, group or channel: one this bot verifies already can have it taken
// back (tdesktop's MakeVerifyPeersBox)
export default function showVerifyPeersPopup(botId: BotId, settings: BotVerifierSettings, managers: AppManagers) {
  showPickUserPopup({
    titleLangKey: 'BotVerify.Title',
    // public peers found by search too (tdesktop's global search in the box)
    peerType: ['dialogs', 'contacts'],
    placeholder: 'Search',
    // the owner's own account may be verified too (Telegram for Android and iOS), named, not as Saved Messages
    meAsSaved: false,
    managers,
    filterPeerTypeBy: ['isUser', 'isChannel'],
    // the picker closes whatever comes: one left open would keep the failed peer selected for the next try
    onSelect: async([{peerId}]) => {
      let full: UserFull.userFull | ChatFull.channelFull;
      try {
        full = await managers.appProfileManager.getProfileByPeerId(peerId) as typeof full;
      } catch(err) {
        toastError(err as ApiError, 'verified peer error', managers);
        return;
      }

      if(full?.bot_verification && String(full.bot_verification.bot_id) === String(botId)) {
        confirmRemoveVerification(botId, peerId, managers);
      } else {
        confirmVerify(botId, peerId, settings, managers);
      }
    }
  });
}
