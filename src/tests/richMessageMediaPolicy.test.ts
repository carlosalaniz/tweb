// @vitest-environment ./src/tests/domEnv.ts
const apiManagerProxyMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  invokeVoid: vi.fn()
}));

vi.mock('@environment/videoSupport', () => ({IS_MOV_SUPPORTED: false}));
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxyMocks}));

import prepareRichMediaUpload from '@components/chat/inputEditor/prepareRichMediaUpload';
import {
  canShowAttachMenuAction,
  isRichMessageAttachMenuActionAllowed,
  type RichMessageAttachMenuAction
} from '@components/chat/inputEditor/attachMenuPolicy';
import {
  canStartRichMediaUpload,
  clipboardHasFile,
  clipboardHasMatchingFile,
  dragEventHasFiles,
  getAttachRichMediaTarget,
  isRichMediaInsertSelectionCurrent,
  shouldInsertRichMediaFiles,
  shouldPreventDefaultFilePaste
} from '@components/chat/inputEditor/mediaPaste';
import {validateRichMessage} from '@appManagers/utils/richMessage/validateRichMessage';
import {
  canAddMultipleRichMessageMedia,
  getRichMessageMediaFileType,
  getRichMessageMediaRequiredRight,
  groupRichMessageMediaEntries,
  isVisualRichMessageMimeType,
  normalizeRichMessageMediaFile
} from '@helpers/files/richMessageMediaInsertPolicy';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';

function mockAudioMetadata(duration: number, eventName: 'error' | 'loadedmetadata') {
  const createElement = document.createElement.bind(document);
  return vi.spyOn(document, 'createElement').mockImplementation((
    tagName: string,
    options?: ElementCreationOptions
  ) => {
    const element = createElement(tagName, options);
    if(tagName.toLowerCase() !== 'audio') return element;
    Object.defineProperty(element, 'duration', {configurable: true, value: duration});
    vi.spyOn(element as HTMLAudioElement, 'load').mockImplementation(() => {});
    queueMicrotask(() => element.dispatchEvent(new Event(eventName)));
    return element;
  });
}

function clipboardEvent(items: Array<{
  file?: File,
  kind: string,
  type: string
}>) {
  return {
    clipboardData: {
      items: {
        ...items.map(({file, kind, type}) => ({
          getAsFile: (): File | null => file || null,
          kind,
          type
        })),
        length: items.length
      }
    }
  } as unknown as ClipboardEvent;
}

describe('rich-message media preparation', () => {
  let createObjectURL: ReturnType<typeof vi.spyOn>;
  let revokeObjectURL: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:rich-audio');
    revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  test('prepares a supported audio file even when only metadata is needed', async() => {
    mockAudioMetadata(42.9, 'loadedmetadata');
    const file = new File(['audio'], 'track.mp3', {type: 'audio/mpeg'});

    await expect(prepareRichMediaUpload(file)).resolves.toMatchObject({
      file,
      duration: 42
    });
    expect(createObjectURL).toHaveBeenCalledWith(file);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rich-audio');
  });

  test('uploads an accepted audio file with zero duration when the browser cannot decode it', async() => {
    mockAudioMetadata(Number.NaN, 'error');
    const file = new File(['audio'], 'track.flac', {type: 'audio/flac'});

    await expect(prepareRichMediaUpload(file)).resolves.toMatchObject({
      file,
      duration: 0
    });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rich-audio');
  });

  test('rejects a generic document before creating a preview URL', async() => {
    const file = new File(['pdf'], 'notes.pdf', {type: 'application/pdf'});

    await expect(prepareRichMediaUpload(file)).rejects.toThrow(
      'RICH_MESSAGE_MEDIA_TYPE_UNSUPPORTED'
    );
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});

describe('rich-message media insert policy', () => {
  test('keeps replace single-file while add and normal insertion allow multiple files', () => {
    expect(canAddMultipleRichMessageMedia(false)).toBe(false);
    expect(canAddMultipleRichMessageMedia(true)).toBe(true);
    expect(canAddMultipleRichMessageMedia()).toBe(true);
  });

  test.each([
    ['image/jpeg', true],
    ['image/png', true],
    ['video/mp4', true],
    ['video/quicktime', true],
    ['audio/mpeg', false],
    ['application/pdf', false]
  ])('classifies %s as visual=%s', (mimeType, expected) => {
    expect(isVisualRichMessageMimeType(mimeType)).toBe(expected);
  });

  test.each([
    ['image/jpeg', 'photo'],
    ['image/gif', 'video'],
    ['video/mp4', 'video'],
    ['video/quicktime', 'video'],
    ['audio/mpeg', 'audio'],
    ['audio/mp3', 'audio'],
    ['audio/flac', 'audio'],
    ['audio/x-flac', 'audio'],
    ['video/ogg', 'document'],
    ['audio/wav', 'document'],
    ['application/pdf', 'document'],
    ['text/plain', 'document']
  ] as const)('classifies %s as rich media type %s', (mimeType, expected) => {
    expect(getRichMessageMediaFileType(mimeType)).toBe(expected);
  });

  test.each([
    ['audio/x-aac', 'track.aac', 'audio', 'send_audios'],
    ['application/ogg', 'track.oga', 'audio', 'send_audios'],
    ['application/octet-stream', 'track.opus', 'audio', 'send_audios'],
    ['image/jpeg', 'photo.jpg', 'photo', 'send_photos'],
    ['image/gif', 'animation.gif', 'video', 'send_gifs'],
    ['video/mp4', 'video.mp4', 'video', 'send_videos'],
    ['application/pdf', 'track.mp3.pdf', 'document', 'send_docs']
  ] as const)(
    'classifies %s/%s as %s with %s permission',
    (mimeType, fileName, expectedType, expectedRight) => {
      expect(getRichMessageMediaFileType(mimeType, fileName)).toBe(expectedType);
      expect(getRichMessageMediaRequiredRight(mimeType, fileName))
      .toBe(expectedRight);
    }
  );

  test.each([
    ['image/jpeg', 'photo.jpg', 'document', 'send_docs'],
    ['video/mp4', 'video.mp4', 'document', 'send_docs'],
    ['application/zip', 'archive.zip', 'document', 'send_docs'],
    ['audio/mpeg', 'track.mp3', 'audio', 'send_audios']
  ] as const)('classifies %s/%s attached as a file as %s with %s permission', (mimeType, fileName, expectedType, expectedRight) => {
    expect(getRichMessageMediaFileType(mimeType, fileName, true)).toBe(expectedType);
    expect(getRichMessageMediaRequiredRight(mimeType, fileName, true)).toBe(expectedRight);
  });

  test('normalizes extension-only audio and preserves misleading or Ogg video MIME types', () => {
    const file = new File(['audio'], 'track.opus', {
      lastModified: 123,
      type: 'application/x-custom-audio'
    });
    const normalized = normalizeRichMessageMediaFile(file);

    expect(normalized).not.toBe(file);
    expect(normalized.name).toBe(file.name);
    expect(normalized.type).toBe('audio/ogg');
    expect(normalized.lastModified).toBe(123);

    const image = new File(['image'], 'misleading.mp3', {type: 'image/jpeg'});
    expect(normalizeRichMessageMediaFile(image)).toBe(image);

    for(const name of ['movie.ogv', 'movie.ogg', 'misleading.opus']) {
      const oggVideo = new File(['OggS'], name, {type: 'video/ogg'});
      expect(normalizeRichMessageMediaFile(oggVideo)).toBe(oggVideo);
      expect(getRichMessageMediaFileType(oggVideo.type, oggVideo.name)).toBe('document');
      expect(getRichMessageMediaRequiredRight(oggVideo.type, oggVideo.name)).toBe('send_docs');
    }
  });

  test('keeps audio and files standalone and splits contiguous visual runs at the collage limit', () => {
    const mixed = [
      {id: 1, type: 'photo' as const},
      {id: 2, type: 'video' as const},
      {id: 3, type: 'audio' as const},
      {id: 4, type: 'document' as const},
      {id: 5, type: 'document' as const},
      {id: 6, type: 'photo' as const},
      {id: 7, type: 'video' as const}
    ];
    expect(groupRichMessageMediaEntries(mixed).map((group) => (
      group.map(({id}) => id)
    ))).toEqual([[1, 2], [3], [4], [5], [6, 7]]);

    const oversized = Array.from({length: MESSAGES_ALBUM_MAX_SIZE * 2 + 1}, (_, index) => ({
      id: index + 1,
      type: index % 2 ? 'video' as const : 'photo' as const
    }));
    expect(groupRichMessageMediaEntries(oversized).map((group) => group.length))
    .toEqual([MESSAGES_ALBUM_MAX_SIZE, MESSAGES_ALBUM_MAX_SIZE, 1]);
    expect(groupRichMessageMediaEntries(oversized).flat()).toEqual(oversized);
  });
});

describe('rich-message media paste and drop routing', () => {
  const target = {from: 4, to: 4};

  test('routes Attach photo/video into the expanded rich editor at the saved selection', () => {
    expect(getAttachRichMediaTarget(true, target)).toBe(target);
    expect(getAttachRichMediaTarget(false, target)).toBeUndefined();
    expect(getAttachRichMediaTarget(true, undefined)).toBeUndefined();
  });

  test('keeps an explicit media-item Add or Replace action valid while collapsed', () => {
    const itemAction = {
      action: 'add' as const,
      activeIndex: 0,
      from: 0,
      to: 2
    };

    expect(canStartRichMediaUpload(false)).toBe(false);
    expect(canStartRichMediaUpload(true)).toBe(true);
    expect(canStartRichMediaUpload(false, itemAction)).toBe(true);
  });

  test('invalidates a saved media target only when the document revision changes', () => {
    expect(isRichMediaInsertSelectionCurrent({
      from: 4,
      revision: 7,
      to: 4
    }, 7)).toBe(true);
    expect(isRichMediaInsertSelectionCurrent({
      from: 4,
      revision: 7,
      to: 4
    }, 8)).toBe(false);
    expect(isRichMediaInsertSelectionCurrent({from: 4, to: 4}, 8)).toBe(true);
  });

  test('takes any file into the editor at the captured target', () => {
    const image = new File(['image'], 'image.png', {type: 'image/png'});
    const audio = new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'});
    const document = new File(['document'], 'notes.txt', {type: 'text/plain'});

    expect(shouldInsertRichMediaFiles([image, audio], target)).toBe(true);
    expect(shouldInsertRichMediaFiles([image, document], target)).toBe(true);
    expect(shouldInsertRichMediaFiles([document], target)).toBe(true);
    expect(shouldInsertRichMediaFiles([image], undefined)).toBe(false);
    expect(shouldInsertRichMediaFiles([], target)).toBe(false);
  });

  test('distinguishes a media clipboard item from a text-only ProseMirror paste', () => {
    const image = new File(['image'], 'image.png', {type: 'image/png'});
    const matchesMedia = (file: File | null, mimeType: string) => (
      file?.type.startsWith('image/') || mimeType.startsWith('image/')
    );

    expect(clipboardHasMatchingFile(clipboardEvent([
      {file: image, kind: 'file', type: image.type}
    ]), matchesMedia)).toBe(true);
    expect(clipboardHasMatchingFile(clipboardEvent([
      {kind: 'string', type: 'text/plain'}
    ]), matchesMedia)).toBe(false);
    expect(clipboardHasFile(clipboardEvent([
      {
        file: new File(['pdf'], 'notes.pdf', {type: 'application/pdf'}),
        kind: 'file',
        type: 'application/pdf'
      }
    ]))).toBe(true);
    expect(clipboardHasFile(clipboardEvent([
      {kind: 'string', type: 'text/plain'}
    ]))).toBe(false);
  });

  test('prevents the browser from also inserting a handled clipboard file into contenteditable', () => {
    const image = new File(['image'], 'image.png', {type: 'image/png'});
    const imagePaste = clipboardEvent([
      {file: image, kind: 'file', type: image.type}
    ]);
    const textPaste = clipboardEvent([
      {kind: 'string', type: 'text/plain'}
    ]);

    expect(shouldPreventDefaultFilePaste(imagePaste, true)).toBe(true);
    expect(shouldPreventDefaultFilePaste(textPaste, true)).toBe(false);
    expect(shouldPreventDefaultFilePaste(imagePaste, false)).toBe(false);
  });

  test('recognizes a Files drag even when its MIME list is unavailable', () => {
    const event = {
      dataTransfer: {types: ['Files']}
    } as unknown as DragEvent;
    const textEvent = {
      dataTransfer: {types: ['text/plain']}
    } as unknown as DragEvent;

    expect(dragEventHasFiles(event)).toBe(true);
    expect(dragEventHasFiles(textEvent)).toBe(false);
  });
});

describe('rich-message Attach menu policy', () => {
  test.each<RichMessageAttachMenuAction>([
    'visualMedia',
    'audio',
    'document',
    'location',
    'groupCollage',
    'groupSlideshow'
  ])('allows the rich-message action %s', (action) => {
    expect(isRichMessageAttachMenuActionAllowed(action)).toBe(true);
    expect(canShowAttachMenuAction(action, true)).toBe(true);
  });

  test.each<RichMessageAttachMenuAction>([
    'editMedia',
    'giftPremium',
    'sendMoney',
    'poll',
    'standaloneChecklist',
    'article',
    'attachBot'
  ])('hides the standalone action %s while the editor is expanded', (action) => {
    expect(isRichMessageAttachMenuActionAllowed(action)).toBe(false);
    expect(canShowAttachMenuAction(action, true)).toBe(false);
  });

  test('defaults unknown expanded-editor actions to hidden', () => {
    expect(canShowAttachMenuAction(undefined, true)).toBe(false);
    expect(canShowAttachMenuAction(undefined, false)).toBe(true);
  });

  test('does not filter the ordinary collapsed Attach menu', () => {
    const actions: RichMessageAttachMenuAction[] = [
      'visualMedia',
      'audio',
      'document',
      'poll',
      'standaloneChecklist',
      'attachBot'
    ];

    expect(actions.every((action) => canShowAttachMenuAction(action, false)))
    .toBe(true);
  });

  test('accepts an editor checklist as a rich-message list block', () => {
    const result = validateRichMessage([{
      _: 'pageBlockList',
      items: [{
        _: 'pageListItemText',
        pFlags: {checkbox: true},
        text: {_: 'textPlain', text: 'Task'}
      }, {
        _: 'pageListItemText',
        pFlags: {checkbox: true, checked: true},
        text: {_: 'textPlain', text: 'Done'}
      }]
    }]);

    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });
});
