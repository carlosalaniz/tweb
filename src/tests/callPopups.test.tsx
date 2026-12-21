// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createRoot} from 'solid-js';
import {render} from 'solid-js/web';
import {LISTENER_LINK, SPEAKER_LINK} from '@/tests/helpers/groupCallInviteLinks';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  popupFactory: undefined as (() => any) | undefined,
  popupProps: undefined as any,
  onClose: undefined as (() => void) | undefined,
  hidden: 0,
  setCallRating: vi.fn(),
  showSharingPickerPopup: vi.fn(),
  footers: [] as any[],
  copyTextToClipboard: vi.fn(),
  toastNew: vi.fn(),
  sendText: vi.fn(),
  prepareStarsForPayment: vi.fn()
}));

vi.mock('@lib/langPack', () => {
  const format = (key: string, _plain?: boolean, args?: unknown[]) => args?.length ? `${key}:${args.join('|')}` : key;
  return {
    default: {format},
    i18n: (key: string, args?: unknown[]) => {
      const element = document.createElement('span');
      element.textContent = format(key, true, args);
      return element;
    }
  };
});

vi.mock('@components/wrappers/peerTitle', () => ({
  default: ({peerId}: {peerId?: PeerId}) => Promise.resolve(peerId !== undefined ? 'peer' + peerId : 'Peer')
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    get myId() { return MY_ID; },
    managers: {
      appCallsManager: {setCallRating: mocks.setCallRating}
    }
  }
}));

vi.mock('@components/iconTsx', () => ({
  IconTsx: (props: any) => <span data-icon={props.icon} />
}));

vi.mock('@components/stackedAvatars', () => ({
  StackedAvatarsTsx: (props: any) => (
    <span data-testid="stacked-avatars" data-peer-ids={props.peerIds.join(',')} data-size={props.avatarSize} />
  )
}));

vi.mock('@components/mediaHeader', () => {
  const MediaHeader = (props: any) => <div data-testid="media-header">{props.children}</div>;
  MediaHeader.Sticker = (props: any) => <div data-testid="sticker">{props.element}</div>;
  MediaHeader.Title = (props: any) => <div data-testid="title">{props.children}</div>;
  MediaHeader.Subtitle = (props: any) => <div data-testid="subtitle">{props.children}</div>;
  return {default: MediaHeader};
});

vi.mock('@components/checkboxFieldTsx', () => ({
  default: (props: any) => (
    <input
      type="checkbox"
      checked={props.checked}
      onChange={(event) => props.onChange?.(event.currentTarget.checked)}
    />
  )
}));

vi.mock('@components/inputField', () => ({
  default: class InputField {
    public container = document.createElement('div');
    public input = document.createElement('input');

    constructor(public options: {label?: string}) {
      if(options.label !== undefined) this.input.setAttribute('aria-label', options.label);
      this.container.append(this.input);
    }

    public get value() {
      return this.input.value;
    }
  }
}));

vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <label class={props.class} data-testid="problem">{props.children}</label>;
  Row.CheckboxField = (props: any) => props.children;
  Row.Title = (props: any) => <span>{props.children}</span>;
  return {default: Row};
});

vi.mock('@components/section', () => ({
  SectionName: (props: any) => <div ref={props.ref}>{props.children}</div>
}));

vi.mock('@components/popups/indexTsx', () => {
  const PopupElement = (props: any) => {
    mocks.popupProps = props;
    mocks.onClose = props.onClose;
    return <div>{props.children}</div>;
  };
  PopupElement.Header = (props: any) => <div>{props.children}</div>;
  PopupElement.CloseButton = () => <button data-testid="close" />;
  PopupElement.Title = (props: any) => <h2 data-testid="title">{props.title}</h2>;
  PopupElement.Scrollable = (props: any) => <div>{props.children}</div>;
  PopupElement.Body = (props: any) => <div>{props.children}</div>;
  PopupElement.Buttons = (props: any) => <div>{props.children}</div>;
  PopupElement.Button = (props: any) => (
    <button
      data-lang-key={props.langKey}
      disabled={props.disabled}
      onClick={(event) => {
        if(props.callback?.(event) !== false) {
          ++mocks.hidden;
        }
      }}
    >
      {props.langKey}
    </button>
  );
  PopupElement.Footer = (props: any) => <div>{props.children}</div>;
  PopupElement.FooterButton = (props: any) => (
    <button data-testid="footer-button" onClick={props.callback}>{props.children || props.langKey}</button>
  );

  return {
    default: PopupElement,
    createPopup: (factory: () => any) => {
      mocks.popupFactory = factory;
    }
  };
});

vi.mock('@components/popups/pickUser', () => ({
  createCopyLinkFooter: (options: any) => {
    mocks.footers.push(options);
    return {footer: () => null as any, onChange: vi.fn()};
  },
  showSharingPickerPopup: mocks.showSharingPickerPopup
}));
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copyTextToClipboard}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({
  default: {prepareStarsForPayment: mocks.prepareStarsForPayment},
  PAYMENT_REJECTED: Symbol('rejected')
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: () => ({appMessagesManager: {sendText: mocks.sendText}})
}));

import showConferenceJoinPopup, {ConferenceJoinPopupOptions} from '@components/call/conferenceJoinPopup';
import showGroupCallInviteLinkBox from '@components/call/inviteLinkBox';
import showRateCallPopup, {
  composeCallRatingComment,
  getCallRatingProblems,
  RateCallPopupOptions
} from '@components/popups/rateCall';

const MY_ID = (1).toPeerId();

describe('conference join popup', () => {
  const INVITER = (101).toPeerId();
  const A = (201).toPeerId();
  const B = (202).toPeerId();
  const C = (203).toPeerId();
  const D = (204).toPeerId();

  let dispose: () => void;
  let container: HTMLElement;

  // Wrapped so that awaiting the render doesn't also await the popup's own
  // promise — that one only settles once the popup is answered.
  async function open(options: ConferenceJoinPopupOptions) {
    const promise = showConferenceJoinPopup(options);
    await vi.waitFor(() => expect(mocks.popupFactory).toBeTypeOf('function'));

    container = document.createElement('div');
    document.body.append(container);
    dispose = render(() => mocks.popupFactory!(), container);

    return {promise};
  }

  const text = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)?.textContent;

  beforeEach(() => {
    mocks.popupFactory = undefined;
    mocks.onClose = undefined;
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  it('leads with the call glyph, the title and who is inviting', async() => {
    const {promise} = await open({inviterPeerId: INVITER, participantPeerIds: []});

    expect(container.querySelector('[data-testid="sticker"] [data-icon]')!.getAttribute('data-icon')).toBe('phone_filled');
    expect(text('title')).toBe('ConferenceCall.Join.Title');
    expect(text('subtitle')).toBe(`ConferenceCall.Join.TextInviter:peer${INVITER}`);
    expect(text('footer-button')).toBe('ConferenceCall.Join.Button');
    expect(container.querySelector('[data-testid="stacked-avatars"]')).toBeNull();

    (container.querySelector('[data-testid="footer-button"]') as HTMLElement).click();
    await expect(promise).resolves.toBeUndefined();
  });

  it('falls back to the impersonal invite when there is no inviter to name', async() => {
    const {promise} = await open({participantPeerIds: []});
    expect(text('subtitle')).toBe('ConferenceCall.Join.Text');
    mocks.onClose!();
    await expect(promise).rejects.toBeUndefined();

    dispose();
    const {promise: second} = await open({inviterPeerId: MY_ID, participantPeerIds: []});
    expect(text('subtitle')).toBe('ConferenceCall.Join.Text');
    mocks.onClose!();
    await expect(second).rejects.toBeUndefined();
  });

  it('names up to three people who already joined, under their avatars', async() => {
    const {promise} = await open({inviterPeerId: INVITER, participantPeerIds: [A, B]});

    const avatars = container.querySelector('[data-testid="stacked-avatars"]')!;
    expect(avatars.getAttribute('data-peer-ids')).toBe(`${A},${B}`);
    expect(container.textContent).toContain(`ConferenceCall.Join.AlreadyTwo:peer${A}|peer${B}`);

    mocks.onClose!();
    await expect(promise).rejects.toBeUndefined();
  });

  it('counts the rest against the call’s full count, not the listed page', async() => {
    const {promise} = await open({
      inviterPeerId: INVITER,
      participantPeerIds: [A, B, C, D],
      participantsCount: 12
    });

    expect(container.querySelector('[data-testid="stacked-avatars"]')!.getAttribute('data-peer-ids'))
    .toBe(`${A},${B},${C}`);
    expect(container.textContent).toContain(`ConferenceCall.Join.AlreadyMany:10|peer${A}|peer${B}`);

    mocks.onClose!();
    await expect(promise).rejects.toBeUndefined();
  });
});

describe('call rating', () => {
  const CALL = {_: 'inputPhoneCall' as const, id: '1', access_hash: '2'};

  let container: HTMLElement;
  let dispose: () => void;

  function open(options: Partial<RateCallPopupOptions> = {}) {
    showRateCallPopup({call: CALL, ...options});
    container = document.createElement('div');
    document.body.append(container);
    dispose = render(() => mocks.popupFactory!(), container);
  }

  const stars = () => [...container.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input[type="radio"]')];
  const problems = () => [...container.querySelectorAll<HTMLElement>('[data-testid="problem"]')];
  const button = (langKey: string) => container.querySelector<HTMLButtonElement>(`button[data-lang-key="${langKey}"]`);
  const comment = () => container.querySelector<HTMLInputElement>('input[aria-label="VoipFeedbackCommentHint"]');

  function pickStars(value: number) {
    const star = stars()[value - 1];
    star.checked = true;
    star.dispatchEvent(new Event('change', {bubbles: true}));
  }

  function tickProblem(text: string) {
    const row = problems().find((row) => row.textContent === text)!;
    const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', {bubbles: true}));
  }

  beforeEach(() => {
    mocks.popupFactory = undefined;
    mocks.popupProps = undefined;
    mocks.hidden = 0;
    mocks.setCallRating.mockReset();
    mocks.setCallRating.mockResolvedValue(undefined);
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  describe('call rating comment', () => {
    it('lists the problems as hashtags under the comment, in the clients’ order', () => {
      expect(composeCallRatingComment(2, ['dropped', 'echo'], '  It was choppy  ')).toBe('It was choppy\n#echo #dropped');
      expect(composeCallRatingComment(1, ['silent_remote'])).toBe('#silent_remote');
      expect(composeCallRatingComment(3, [], 'Bad')).toBe('Bad');
      expect(composeCallRatingComment(3, [], '   ')).toBe('');
    });

    it('sends a good rating bare', () => {
      expect(composeCallRatingComment(4, ['echo'], 'fine')).toBe('');
      expect(composeCallRatingComment(5, ['noise'], 'great')).toBe('');
    });

    it('asks about the picture only for a video call', () => {
      const tags = (isVideo: boolean) => getCallRatingProblems(isVideo).map((problem) => problem.tag);
      expect(tags(false)).toEqual([
        'echo', 'noise', 'interruptions', 'distorted_speech', 'silent_local', 'silent_remote', 'dropped'
      ]);
      expect(tags(true)).toEqual([
        'distorted_video', 'pixelated_video',
        'echo', 'noise', 'interruptions', 'distorted_speech', 'silent_local', 'silent_remote', 'dropped'
      ]);
    });
  });

  describe('call rating popup', () => {
    it('offers five named stars as a radio group, and nothing to send yet', () => {
      open();

      expect(container.querySelector('[data-testid="title"]')!.textContent).toBe('CallMessageReportProblem');
      const group = container.querySelector('[role="radiogroup"]')!;
      expect(document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent).toBe('VoipRateCallAlert');
      expect(stars().map((star) => star.getAttribute('aria-label'))).toEqual([1, 2, 3, 4, 5].map((value) => `AccDescr.CallRatingStars:${value}`));
      expect(new Set(stars().map((star) => star.name)).size).toBe(1);
      expect(stars().some((star) => star.checked)).toBe(false);
      expect(mocks.popupProps.initialFocus()).toBe(stars()[0]);

      expect(button('Send')!.disabled).toBe(true);
      expect(problems()).toHaveLength(0);
      expect(comment()).toBeNull();
    });

    it('sends a good rating at once, with no comment', () => {
      open();
      pickStars(5);

      expect(problems()).toHaveLength(0);
      expect(button('Send')!.disabled).toBe(false);
      button('Send')!.click();

      expect(mocks.setCallRating).toHaveBeenCalledTimes(1);
      expect(mocks.setCallRating).toHaveBeenCalledWith(CALL, 5, '', undefined);
      expect(mocks.hidden).toBe(1);
    });

    it('asks what went wrong below four stars and sends it with the comment', () => {
      open();
      pickStars(2);

      expect(problems().map((row) => row.textContent)).toEqual([
        'RateCallEcho', 'RateCallNoise', 'RateCallInterruptions', 'RateCallDistorted',
        'RateCallSilentLocal', 'RateCallSilentRemote', 'RateCallDropped'
      ]);
      const group = container.querySelector('[role="group"]')!;
      expect(document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent).toBe('CallReportHint');

      tickProblem('RateCallDropped');
      tickProblem('RateCallEcho');
      comment()!.value = 'Lost them twice';
      button('Send')!.click();

      expect(mocks.setCallRating).toHaveBeenCalledWith(CALL, 2, 'Lost them twice\n#echo #dropped', undefined);
    });

    it('lists the video problems for a video call', () => {
      open({isVideo: true, rating: 2});

      expect(stars().map((star) => star.checked)).toEqual([false, true, false, false, false]);
      expect(mocks.popupProps.initialFocus()).toBe(stars()[1]);
      expect(problems().map((row) => row.textContent).slice(0, 2)).toEqual(['RateCallVideoDistorted', 'RateCallVideoPixelated']);
      expect(problems()).toHaveLength(9);
    });

    it('drops the problems when the rating goes back up, and keeps them for when it comes down', () => {
      open();
      pickStars(3);
      tickProblem('RateCallNoise');
      comment()!.value = 'Hiss';

      pickStars(4);
      expect(problems()).toHaveLength(0);
      pickStars(3);
      expect(comment()!.value).toBe('Hiss');

      pickStars(4);
      button('Send')!.click();
      expect(mocks.setCallRating).toHaveBeenCalledWith(CALL, 4, '', undefined);
    });

    it('sends nothing when dismissed', () => {
      open();
      pickStars(1);
      tickProblem('RateCallDropped');

      button('Cancel')!.click();
      mocks.popupProps.onClose?.();

      expect(mocks.hidden).toBe(1);
      expect(mocks.setCallRating).not.toHaveBeenCalled();
    });

    it('closes even when the server turns the rating down', async() => {
      const error = new Error('CALL_PEER_INVALID');
      mocks.setCallRating.mockRejectedValue(error);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      open({userInitiative: true});
      pickStars(5);

      button('Send')!.click();
      expect(mocks.hidden).toBe(1);
      expect(mocks.setCallRating).toHaveBeenCalledWith(CALL, 5, '', true);
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith('phone.setCallRating failed', error));
      consoleError.mockRestore();
    });
  });
});

describe('showGroupCallInviteLinkBox', () => {
  const LISTENER = LISTENER_LINK;
  const SPEAKER = SPEAKER_LINK;

  type PickerOptions = {onSelect: (chosen: {peerId: PeerId}[]) => Promise<void>};

  function open(links: {listener: string, speaker?: string}) {
    let picker: PickerOptions;
    mocks.showSharingPickerPopup.mockImplementation((options: PickerOptions) => {
      picker = options;
      return {finalize: () => picker.onSelect(chosen)};
    });
    let chosen: {peerId: PeerId}[] = [];
    showGroupCallInviteLinkBox(links);
    const footer = mocks.footers[mocks.footers.length - 1];

    let dispose: () => void;
    const option: HTMLElement = footer.option ? createRoot((d) => {
      dispose = d;
      return footer.option();
    }) : undefined;
    // * a checkbox out of the document fires no change
    if(option) document.body.append(option);

    return {
      footer,
      option,
      checkbox: option?.querySelector<HTMLInputElement>('input[type="checkbox"]'),
      choose: (peerIds: PeerId[]) => chosen = peerIds.map((peerId) => ({peerId})),
      dispose: () => {
        option?.remove();
        dispose?.();
      }
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.footers.length = 0;
    mocks.prepareStarsForPayment.mockResolvedValue(undefined);
  });

  it('offers no choice when there is only the listener link', () => {
    const box = open({listener: LISTENER});

    expect(box.option).toBeUndefined();
    expect(box.footer.copyLangKey).toBeUndefined();
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(LISTENER);
  });

  it('starts on the speaker link, ticked', () => {
    const box = open({listener: LISTENER, speaker: SPEAKER});

    expect(box.checkbox!.checked).toBe(true);
    expect(box.option.textContent).toContain('VoiceChat.InviteLink.CanSpeak');
    expect(box.footer.copyLangKey()).toBe('VoiceChat.InviteLink.CopySpeakerLink');
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenLastCalledWith(SPEAKER);
    box.dispose();
  });

  it('copies and sends the listener link once unticked', async() => {
    const box = open({listener: LISTENER, speaker: SPEAKER});
    box.checkbox!.click();

    expect(box.checkbox!.checked).toBe(false);
    expect(box.footer.copyLangKey()).toBe('VoiceChat.InviteLink.CopyListenerLink');
    box.footer.copy();
    expect(mocks.copyTextToClipboard).toHaveBeenLastCalledWith(LISTENER);

    box.choose([10 as PeerId]);
    box.footer.confirm();
    await vi.waitFor(() => expect(mocks.sendText).toHaveBeenCalledTimes(1));
    expect(mocks.sendText).toHaveBeenCalledWith(expect.objectContaining({peerId: 10, text: LISTENER}));
    box.dispose();
  });

  it('sends every chat of a batch the link ticked when Send was pressed', async() => {
    const box = open({listener: LISTENER, speaker: SPEAKER});
    box.choose([10 as PeerId, 11 as PeerId]);

    let release!: () => void;
    mocks.prepareStarsForPayment.mockImplementationOnce(() => new Promise<void>((resolve) => release = resolve));
    box.footer.confirm();
    box.checkbox!.click();
    release();

    await vi.waitFor(() => expect(mocks.sendText).toHaveBeenCalledTimes(2));
    expect(mocks.sendText.mock.calls.map(([options]) => options.text)).toEqual([SPEAKER, SPEAKER]);
    box.dispose();
  });
});
