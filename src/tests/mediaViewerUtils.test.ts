// @vitest-environment ./src/tests/domEnv.ts
import getMediaViewerClipPath, * as clipPathModule from '@components/mediaViewer/clipPath';
import getMediaViewerDocumentSize from '@components/mediaViewer/documentSize';
import runJump from '@components/mediaViewer/jumpMessage';
import {applyMediaFlightStyle, getMediaFlightOrigin, getMediaFlightStyle} from '@components/mediaViewer/mediaFlight';
import shouldSnapshotImage, {SnapshotImageSource} from '@components/mediaViewer/shouldSnapshotImage';
import getShownVideo from '@components/mediaViewer/shownVideo';
import createSlideMenu from '@components/mediaViewer/slideMenu';
import snapshotRenderedMedia from '@components/mediaViewer/snapshotRenderedMedia';
import getMediaViewerSnapshotSize from '@components/mediaViewer/snapshotSize';
import {forgetLoadedURL, markLoadedURL} from '@helpers/dom/loadedUrlCache';
import type {MyDocument} from '@appManagers/appDocsManager';

describe('getMediaViewerClipPath', () => {
  test('masks only a chat-input overlap', () => {
    const clipPath = getMediaViewerClipPath({
      visibleRect: {
        rect: {top: 100, right: 500, bottom: 700, left: 100},
        overflow: {top: false, right: false, bottom: true, left: false}
      },
      viewportWidth: 800,
      viewportHeight: 760
    });

    expect(clipPath).toBe('inset(0px 0px 60px 0px)');
  });

  test('does not use the thumbnail edges on unclipped sides', () => {
    const clipPath = getMediaViewerClipPath({
      visibleRect: {
        rect: {top: 80, right: 620, bottom: 500, left: 140},
        overflow: {top: true, right: false, bottom: false, left: false}
      },
      viewportWidth: 800,
      viewportHeight: 760
    });

    expect(clipPath).toBe('inset(80px 0px 0px 0px)');
  });

  test('supports clipping on multiple ancestor sides', () => {
    const clipPath = getMediaViewerClipPath({
      visibleRect: {
        rect: {top: 40, right: 760, bottom: 710, left: 30},
        overflow: {top: true, right: true, bottom: true, left: true}
      },
      viewportWidth: 800,
      viewportHeight: 760
    });

    expect(clipPath).toBe('inset(40px 40px 50px 30px)');
  });
});

describe('getMediaViewerDocumentSize', () => {
  const makeDocument = (overrides: Partial<MyDocument>): MyDocument => ({
    _: 'document',
    id: 1,
    access_hash: 1,
    file_reference: [],
    date: 0,
    mime_type: 'image/jpeg',
    size: 1,
    dc_id: 1,
    attributes: [],
    pFlags: {},
    type: 'photo',
    ...overrides
  } as MyDocument);

  test('uses the rotated document dimensions when the thumbnail exposes EXIF orientation', () => {
    const document = makeDocument({
      w: 5712,
      h: 4284,
      thumbs: [
        {_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array()},
        {_: 'photoSize', type: 'm', w: 240, h: 320, size: 1}
      ]
    });

    expect(getMediaViewerDocumentSize(document)).toEqual({width: 4284, height: 5712});
  });

  test('keeps matching document and thumbnail orientation unchanged', () => {
    const document = makeDocument({
      w: 4284,
      h: 5712,
      thumbs: [{_: 'photoSize', type: 'm', w: 240, h: 320, size: 1}]
    });

    expect(getMediaViewerDocumentSize(document)).toBeUndefined();
  });

  test('ignores an unrelated thumbnail aspect ratio', () => {
    const document = makeDocument({
      w: 1920,
      h: 1080,
      thumbs: [{_: 'photoSize', type: 'm', w: 240, h: 320, size: 1}]
    });

    expect(getMediaViewerDocumentSize(document)).toBeUndefined();
  });

  test('does not change video document dimensions', () => {
    const document = makeDocument({
      type: 'video',
      w: 1920,
      h: 1080,
      thumbs: [{_: 'photoSize', type: 'm', w: 240, h: 320, size: 1}]
    });

    expect(getMediaViewerDocumentSize(document)).toBeUndefined();
  });
});

describe('a jump of the media viewer', () => {
  function make(message: any) {
    const state = {latest: true, closing: false};
    const opened: any[] = [];
    const jump = () => runJump({
      isLatest: () => state.latest,
      isClosing: () => state.closing,
      getMessage: async() => message,
      open: (message) => opened.push(message)
    });
    return {state, jump, opened};
  }

  test('opens the message while it is the latest jump and the viewer is open', async() => {
    const {jump, opened} = make({mid: 5});
    await jump();
    expect(opened).toEqual([{mid: 5}]);
  });

  test.each([
    ['the viewer was closed', (state: {latest: boolean, closing: boolean}) => state.closing = true],
    ['a later jump was asked for', (state: {latest: boolean, closing: boolean}) => state.latest = false]
  ])('is dropped when %s while the message was read', async(_, change) => {
    const {jump, state, opened} = make({mid: 5});
    const promise = jump();
    change(state);
    await promise;
    expect(opened).toEqual([]);
  });

  test('is dropped when the message is gone', async() => {
    const {jump, opened} = make(undefined);
    await jump();
    expect(opened).toEqual([]);
  });

  test('opens before anything queued behind the answer runs, with nothing awaited between the checks and the slide', async() => {
    const message = {mid: 5};
    const answer = Promise.resolve(message);
    let closing = false;
    const closingAtOpen: boolean[] = [];
    const promise = runJump({
      isLatest: () => true,
      isClosing: () => closing,
      getMessage: () => answer,
      open: () => closingAtOpen.push(closing)
    });
    void answer.then(() => closing = true);
    await promise;
    expect(closingAtOpen).toEqual([false]);
  });
});

describe('shouldSnapshotImage', () => {
  const makeImage = (src: string, overrides?: Partial<SnapshotImageSource>): SnapshotImageSource => ({
    complete: true,
    currentSrc: '',
    naturalWidth: 320,
    src,
    ...overrides
  });

  test('reuses a blob URL the worker still keeps alive', () => {
    const url = 'blob:snapshot/alive';
    markLoadedURL(url);

    expect(shouldSnapshotImage(makeImage(url))).toBe(false);
  });

  test('snapshots a decoded image whose blob URL was dropped', () => {
    const url = 'blob:snapshot/evicted';
    markLoadedURL(url);
    forgetLoadedURL(url);

    expect(shouldSnapshotImage(makeImage(url))).toBe(true);
  });

  test('reads the resolved currentSrc first', () => {
    const url = 'blob:snapshot/current';
    markLoadedURL('blob:snapshot/attribute');

    expect(shouldSnapshotImage(makeImage('blob:snapshot/attribute', {currentSrc: url}))).toBe(true);
  });

  test('reuses non-object URLs, which are never revoked', () => {
    expect(shouldSnapshotImage(makeImage('data:image/png;base64,AAAA'))).toBe(false);
    expect(shouldSnapshotImage(makeImage('https://example.com/photo.jpg'))).toBe(false);
  });

  test('keeps the URL copy when there is no bitmap to snapshot', () => {
    const url = 'blob:snapshot/pending';

    expect(shouldSnapshotImage(makeImage(url, {complete: false}))).toBe(false);
    expect(shouldSnapshotImage(makeImage(url, {naturalWidth: 0}))).toBe(false);
  });
});

describe('the video the media viewer shows', () => {
  function makeMover() {
    const mover = document.createElement('div');
    const aspecter = document.createElement('div');
    mover.append(aspecter);
    return {mover, aspecter};
  }

  test('is the player\'s while it stands in the current mover', () => {
    const {mover, aspecter} = makeMover();
    const playerWrapper = document.createElement('div');
    const video = document.createElement('video');
    playerWrapper.append(video);
    aspecter.append(playerWrapper);

    expect(getShownVideo(mover, video)).toBe(video);
  });

  test('is never the previous slide\'s player while the next one comes in', () => {
    const previous = makeMover();
    const previousVideo = document.createElement('video');
    previous.aspecter.append(previousVideo);
    const next = makeMover();

    expect(getShownVideo(next.mover, previousVideo)).toBeUndefined();

    const nextVideo = document.createElement('video');
    next.aspecter.append(nextVideo);
    expect(getShownVideo(next.mover, previousVideo)).toBe(nextVideo);
  });

  test('is the mover\'s own one when there is no player (a GIF)', () => {
    const {mover, aspecter} = makeMover();
    const video = document.createElement('video');
    aspecter.append(video);

    expect(getShownVideo(mover, undefined)).toBe(video);
    expect(getShownVideo(undefined, undefined)).toBeUndefined();
  });
});

describe('a menu of the media viewer', () => {
  function makeViewer() {
    const viewer = {
      id: 1,
      target: {mid: 1} as {mid: number},
      page(mid: number) {
        ++viewer.id;
        viewer.target = {mid};
      }
    };
    const slideMenu = createSlideMenu(() => ({id: viewer.id, target: viewer.target}));
    return {viewer, slideMenu};
  }

  test('acts on the slide it was opened on, while that one is shown', () => {
    const {viewer, slideMenu} = makeViewer();
    const toggle = slideMenu.toggle();
    expect(slideMenu.target()).toBeUndefined();

    toggle.onOpenBefore();
    toggle.onOpen();
    expect(toggle.canOpen()).toBe(true);
    expect(slideMenu.target()).toBe(viewer.target);

    viewer.page(2);
    expect(slideMenu.target()).toBeUndefined();
  });

  test('is dropped when the slide changes while it is still opening', () => {
    const {viewer, slideMenu} = makeViewer();
    const toggle = slideMenu.toggle();
    toggle.onOpenBefore();
    viewer.page(2);
    toggle.onOpen();
    expect(toggle.canOpen()).toBe(false);
    expect(slideMenu.target()).toBeUndefined();
  });

  test('shown again as it closes, keeps the slide it was built on', () => {
    const {viewer, slideMenu} = makeViewer();
    const toggle = slideMenu.toggle();
    toggle.onOpenBefore();
    toggle.onOpen();

    viewer.page(2);
    // When ButtonMenuToggle reuses a closing menu, it calls onOpenBefore without rebuilding the items or calling onOpen.
    toggle.onOpenBefore();
    expect(slideMenu.target()).toBeUndefined();
  });

  test('of another toggle, built on the slide shown, acts on it', () => {
    const {viewer, slideMenu} = makeViewer();
    const first = slideMenu.toggle(), second = slideMenu.toggle();
    first.onOpenBefore();
    first.onOpen();
    viewer.page(2);

    second.onOpenBefore();
    second.onOpen();
    expect(second.canOpen()).toBe(true);
    expect(slideMenu.target()).toEqual({mid: 2});
  });
});

describe('snapshotRenderedMedia', () => {
  // * no 2D context here, so the snapshot hands back the element it would have copied: which one it picked
  const makeContainer = (...children: HTMLElement[]) => {
    const container = document.createElement('div');
    container.append(...children);
    return container;
  };

  const makePoster = () => {
    const image = document.createElement('img');
    image.className = 'media-photo';
    image.src = 'https://example.com/poster.jpg';
    return image;
  };

  const makeVideo = (readyState: number) => {
    const video = document.createElement('video');
    video.className = 'media-video';
    Object.defineProperty(video, 'readyState', {value: readyState});
    return video;
  };

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('takes the frame a playing video shows over its poster, even with the poster after it', () => {
    const video = makeVideo(HTMLMediaElement.HAVE_CURRENT_DATA);
    const container = makeContainer(video, makePoster());

    expect(snapshotRenderedMedia(container, {width: 100, height: 100})).toBe(video);
  });

  test('takes the poster while the video has no frame yet', () => {
    const poster = makePoster();
    const container = makeContainer(makeVideo(HTMLMediaElement.HAVE_METADATA), poster);

    expect(snapshotRenderedMedia(container, {width: 100, height: 100})).toBe(poster);
  });

  test('takes the poster even when an unready video comes after it', () => {
    const poster = makePoster();
    const container = makeContainer(poster, makeVideo(HTMLMediaElement.HAVE_NOTHING));

    expect(snapshotRenderedMedia(container, {width: 100, height: 100})).toBe(poster);
  });

  test('takes the last drawn element when there is no video', () => {
    const poster = makePoster();
    const container = makeContainer(document.createElement('img'), poster);

    expect(snapshotRenderedMedia(container, {width: 100, height: 100})).toBe(poster);
  });
});

describe('getMediaViewerSnapshotSize', () => {
  test('uses a capped device pixel ratio for a displayed thumbnail', () => {
    expect(getMediaViewerSnapshotSize({
      width: 320,
      height: 180,
      sourceWidth: 4000,
      sourceHeight: 2250,
      devicePixelRatio: 3
    })).toEqual({width: 640, height: 360});
  });

  test('does not upscale a small source', () => {
    expect(getMediaViewerSnapshotSize({
      width: 640,
      height: 360,
      sourceWidth: 320,
      sourceHeight: 180,
      devicePixelRatio: 2
    })).toEqual({width: 320, height: 180});
  });

  test('caps the backing canvas area', () => {
    const size = getMediaViewerSnapshotSize({
      width: 3840,
      height: 2160,
      sourceWidth: 7680,
      sourceHeight: 4320,
      devicePixelRatio: 2
    });

    expect(size.width * size.height).toBeLessThanOrEqual(1_501_000);
    expect(size.width / size.height).toBeCloseTo(16 / 9, 2);
  });

  test('preserves source aspect ratio for an object-fit crop', () => {
    const size = getMediaViewerSnapshotSize({
      width: 320,
      height: 320,
      sourceWidth: 1920,
      sourceHeight: 1080,
      devicePixelRatio: 2
    });

    expect(size.width / size.height).toBeCloseTo(16 / 9, 2);
    expect(size.height).toBe(640);
  });
});

describe('mediaFlight', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeElement(radius = '12px') {
    const el = document.createElement('div');
    el.style.borderTopLeftRadius = radius;
    el.style.borderTopRightRadius = radius;
    el.style.borderBottomRightRadius = radius;
    el.style.borderBottomLeftRadius = radius;
    document.body.append(el);
    return el;
  }

  test('computes uniform cover scale, crop and scaled corner radii for a cropped source', () => {
    const source = makeElement('12px');
    vi.spyOn(clipPathModule, 'getMediaSourceClip').mockReturnValue({});

    const origin = getMediaFlightOrigin({
      sourceElement: source,
      sourceRect: {left: 50, top: 50, right: 150, bottom: 150, width: 100, height: 100},
      targetRect: {left: 240, top: 200, right: 1040, bottom: 600, width: 800, height: 400},
      clip: true
    });

    expect(origin).toEqual({
      x: -540,
      y: -300,
      scale: 0.25,
      crop: {
        x: 200,
        y: 0,
        radii: [48, 48, 48, 48]
      },
      edges: undefined,
      fade: undefined
    });

    source.remove();
  });

  test('uses header fade mask instead of hard top edge when useFadeMask is enabled', () => {
    const source = makeElement('0px');
    vi.spyOn(clipPathModule, 'getMediaSourceClip').mockReturnValue({
      overflowElement: document.body,
      visibleRect: {rect: {top: 56, right: 200, bottom: 200, left: 0}, overflow: {top: true, right: false, bottom: false, left: false, vertical: 1, horizontal: 0}},
      insets: {top: 56, right: 0, bottom: 20, left: 0},
      fade: {top: 56, size: 24},
      canCloseInto: true
    });

    const origin = getMediaFlightOrigin({
      sourceElement: source,
      sourceRect: {left: 0, top: 40, right: 200, bottom: 240, width: 200, height: 200},
      targetRect: {left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400},
      clip: true,
      useFadeMask: true
    });

    expect(origin?.edges).toEqual({top: 0, right: 0, bottom: 20, left: 0});
    expect(origin?.fade).toEqual({top: 56, size: 24});

    const wrapper = document.createElement('div');
    applyMediaFlightStyle(wrapper, origin);
    expect(wrapper.classList.contains('is-faded')).toBe(true);
    expect(wrapper.style.getPropertyValue('--fade-top')).toBe('56px');
    expect(wrapper.style.getPropertyValue('--fade-size')).toBe('24px');
    expect(wrapper.style.getPropertyValue('--edge-top')).toBe('0px');
    expect(wrapper.style.getPropertyValue('--edge-bottom')).toBe('20px');

    applyMediaFlightStyle(wrapper);
    expect(wrapper.classList.contains('is-faded')).toBe(false);
    expect(wrapper.style.getPropertyValue('--fade-top')).toBe('');
    expect(wrapper.style.getPropertyValue('--origin-x')).toBe('');

    source.remove();
  });

  test('returns undefined when source cannot close into its overflow container or is hidden on open', () => {
    const source = makeElement();
    vi.spyOn(clipPathModule, 'getMediaSourceClip').mockReturnValue({
      overflowElement: document.body,
      visibleRect: null,
      insets: undefined,
      fade: undefined,
      canCloseInto: false
    });

    const rect = {left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100};
    expect(getMediaFlightOrigin({sourceElement: source, sourceRect: rect, targetRect: rect, clip: true, closing: true})).toBeUndefined();
    expect(getMediaFlightOrigin({sourceElement: source, sourceRect: rect, targetRect: rect, clip: true, closing: false})).toBeUndefined();

    source.remove();
  });

  test('formats target transform variables for zoomed and rotated flights', () => {
    const style = getMediaFlightStyle(undefined, {
      x: 10,
      y: -20,
      scale: 1.5,
      originRotation: 0,
      targetRotation: -90
    });

    expect(style).toEqual({
      '--target-x': '10px',
      '--target-y': '-20px',
      '--target-scale': '1.5',
      '--target-rot': '-90deg'
    });
  });
});
