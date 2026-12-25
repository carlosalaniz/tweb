import {createEffect, createMemo, createRoot, createSignal, on} from 'solid-js';
import animationIntersector from '@components/animationIntersector';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';
import trackSentMessage from '@components/trackSentMessage';
import {canUseInlineVideo, concealVideo, getVideoFocus, inlineVideoUnmount} from '@components/wrappers/mediaSpoiler';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import isSilentVideo from '@appManagers/utils/docs/isSilentVideo';
import Modes from '@config/modes';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {hasMouseMovedSinceDown, isKeyboardClick} from '@helpers/dom/clickEvent';
import createVideo from '@helpers/dom/createVideo';
import ensureButtonSemantics, {clearWrapperSemantics} from '@helpers/dom/ensureButtonSemantics';
import iconButtonLabel from '@helpers/dom/iconButtonLabel';
import {makeGridMediaAccessible} from '@helpers/dom/mediaPreviewAccessibility';
import {isMessageOrPeerSensitive} from '@helpers/isPeerSensitive';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, Middleware} from '@helpers/middleware';
import type {Document, Message, PageBlock, PageListItem, PageListOrderedItem} from '@layer';
import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {hlsInstancesByVideo} from '@lib/hls/hlsInstancesByVideo';
import apiManagerProxy from '@lib/apiManagerProxy';
import VideoPlayer from '@lib/mediaPlayer';
import rootScope from '@lib/rootScope';
import {usePageIgnoredRestrictionReasons} from '@stores/contentSettings';

// The viewer action and the playback controls must be siblings in the accessibility tree.
export function clearPreviewButton(host: HTMLElement) {
  if(host.getAttribute('role') !== 'button') return;
  clearWrapperSemantics(host);
}

// PiP can outlive the post. Keep only the media source and its URL pins until the window closes.
export function createInlineVideo(owner: Middleware, doc: Document.document) {
  const session = getAccountSession();
  const source = getMiddleware();
  const middleware = source.get();
  const video = createVideo({middleware, pip: true, pinSrc: true});
  const silent = isSilentVideo(doc);
  if(!silent) appMediaPlaybackController.watchInlineVideo(video, middleware);
  const destroy = () => {
    rootScope.removeEventListener('account_switched', destroy);
    video.removeEventListener('leavepictureinpicture', destroy);
    source.destroy();
  };
  owner.onClean(() => {
    animationIntersector.removeAnimationByPlayer(video);
    if(video.ownerDocument.pictureInPictureElement !== video || isSessionLeaving(session)) {
      destroy();
      return;
    }
    video.remove();
    video.addEventListener('leavepictureinpicture', destroy);
    rootScope.addEventListener('account_switched', destroy);
  });
  return {video, middleware, silent};
}

// The PiP window stays active even if the player controls have been disposed with the post.
function trackPipActivity(listeners: ListenerSetter, video: HTMLVideoElement) {
  const toggle = (active: boolean) => apiManagerProxy.invokeVoid('toggleUninteruptableActivity', {activity: 'InlineVideoPip', active});
  const update = () => toggle(!video.paused);
  listeners.add(video)('play', update);
  listeners.add(video)('pause', update);
  listeners.addCleanup(() => toggle(false));
  update();
}

// Copies of a document have no stable IDs. A new cover at any path may be the playing copy moved by an edit.
function videoSpoilers({media, rich_message}: Message.message, docId: DocId) {
  const paths = new Set<string>();
  type Block = PageBlock | PageListItem | PageListOrderedItem;
  const visit = (block: Block, path: string): void => {
    if(block._ === 'pageBlockVideo' && block.video_id === docId && block.pFlags.spoiler) paths.add(path);
    if(block._ === 'pageBlockCover') return visit(block.cover, path);
    const children: Block[] | undefined = 'blocks' in block ? block.blocks : 'items' in block ? block.items : undefined;
    children?.forEach((child, index) => visit(child, `${path}.${index}`));
  };
  if(media?._ === 'messageMediaDocument' && media.document?.id === docId && media.pFlags.spoiler) paths.add('media');
  rich_message?.blocks.forEach((block, index) => visit(block, `${index}`));
  return paths;
}

// An edit can replace the entire bubble, so the cover on its new video never reaches the old PiP source.
function watchPipEdits(listeners: ListenerSetter, video: HTMLVideoElement, initial: Message.message, docId: DocId) {
  const {peerId, mid, pFlags} = initial;
  const [current, setCurrent] = createSignal(initial, {equals: false});
  createRoot((dispose) => {
    listeners.addCleanup(dispose);
    const ignored = usePageIgnoredRestrictionReasons();
    const sensitive = createMemo(() => isMessageOrPeerSensitive(current(), ignored()));
    createEffect(on(sensitive, (covered) => {
      if(covered) concealVideo(video);
    }, {defer: true}));
    // A caption edit keeps the spoiler the user already revealed.
    createEffect(on(() => videoSpoilers(current(), docId), (paths, previous) => {
      if(!previous) return;
      for(const path of paths) {
        if(!previous.has(path)) return concealVideo(video);
      }
    }));
  });
  // An edit may already be in the mirror while the old bubble is still on screen.
  if(peerId !== undefined && mid !== undefined) {
    const latest = apiManagerProxy.getMessageByPeerOrScheduled(peerId, mid, pFlags.is_scheduled);
    if(latest?._ === 'message' && latest !== initial) setCurrent(latest);
  }
  listeners.add(rootScope)('message_edit', ({message}) => {
    if(message._ !== 'message' || message.peerId !== peerId || message.mid !== mid ||
      message.pFlags.is_scheduled !== pFlags.is_scheduled) return;
    setCurrent(message);
  });
}

export default function attachInlineVideo({video, host, middleware, spanTime, picture, doc, getMessage, manual, silent, toggleOnClick, observeVideo}: {
  video: HTMLVideoElement,
  host: HTMLElement,
  middleware: Middleware,
  spanTime: HTMLElement,
  picture?: HTMLElement,
  doc: Document.document,
  getMessage: () => Message.message,
  manual: boolean,
  silent: boolean,
  toggleOnClick?: boolean,
  observeVideo: VoidFunction
}) {
  const listeners = new ListenerSetter();
  const sending = getMessage()?.pFlags.is_outgoing && trackSentMessage(listeners, getMessage);
  const bubble = host.classList.contains('attachment') ? host.closest('.bubble') : undefined;
  let mutedIcon: HTMLElement | null | undefined;
  let player: VideoPlayer | undefined, releaseTimer: number | undefined;
  let state: 'manual' | 'loading' | 'ready' | 'failed' = manual ? 'manual' : 'loading';
  let requested = false;
  const updateLabel = () => {
    const label = iconButtonLabel(video.paused ? 'play_filled' : 'pause_filled');
    if(label) picture?.setAttribute('aria-label', label);
  };
  if(toggleOnClick) {
    listeners.add(video)('play', updateLabel);
    listeners.add(video)('pause', updateLabel);
  }

  const inPip = () => video.ownerDocument.pictureInPictureElement === video;

  const lockFullScreen = () => concealVideo(video);
  const leaveFullScreen = () => {
    rootScope.removeEventListener('app_locked', lockFullScreen);
    if(picture?.ariaHidden === 'true') {
      picture.removeAttribute('aria-hidden');
      ensureButtonSemantics(picture);
    }
  };
  const unmount = () => {
    clearTimeout(releaseTimer);
    if(!player) return;
    inlineVideoUnmount.delete(host);
    player.cancelFullScreen();
    leaveFullScreen();
    player.cleanup();
    player.unmount();
    player = undefined;
    bubble?.classList.remove('show-controls');
  };
  const release = () => {
    if(player && !player.isFullScreen() && !inPip() && !host.classList.contains('show-controls')) unmount();
  };
  const onHidden = () => {
    if(inPip() || player?.isFullScreen()) return;
    video.muted = true;
    if(!player) return;
    const active = getVideoFocus(host);
    if(active) {
      // Wait until focus has landed, including a menu restoring it to the player.
      listeners.add(active)('blur', onBlur, {once: true});
    } else {
      unmount();
    }
  };
  const onBlur = () => requestAnimationFrame(() => {
    if(player && !animationIntersector.isVisible(video)) onHidden();
  });
  const getPicture = (): HTMLElement => {
    if(!picture || !host.contains(picture)) {
      picture = (bubble || video.parentElement === host) ?
        host.querySelector<HTMLElement>('.media-photo') || video :
        video.parentElement || video;
      clearPreviewButton(host);
      makeGridMediaAccessible(picture, doc);
    }
    return picture;
  };
  const mount = () => {
    if(state !== 'ready' || player || !canUseInlineVideo(host)) return;
    const moveFocus = Modes.a11y && host.ownerDocument.activeElement === host;
    const currentPicture = getPicture();
    if(toggleOnClick) updateLabel();
    player = new VideoPlayer({
      inline: true,
      video,
      // Once hls.js plays the video (the viewer hands its source back), currentSrc is a MediaSource nothing can fetch.
      subtitleSource: silent ? undefined : hlsInstancesByVideo.has(video) ? getDocumentURL(doc) : video.currentSrc,
      container: host,
      duration: doc.duration,
      streamable: true,
      listenKeyboardEvents: 'fullscreen',
      onMenuToggle: (open) => {
        if(!open) player?.showControls();
      },
      onFullScreen: (active) => {
        if(active) {
          if(PasscodeLockScreenController.getIsLocked()) return lockFullScreen();
          rootScope.addEventListener('app_locked', lockFullScreen);
          // The picture can contain the video: inert would also disable click-to-pause.
          const activePicture = getPicture();
          activePicture.ariaHidden = 'true';
          activePicture.removeAttribute('tabindex');
        } else {
          leaveFullScreen();
        }
        player?.showControls();
      }
    });
    inlineVideoUnmount.set(host, unmount);
    player.addEventListener('toggleControls', (show) => {
      bubble?.classList.toggle('show-controls', show);
      clearTimeout(releaseTimer);
      if(!show) releaseTimer = window.setTimeout(release, 500);
    });
    player.showControls();
    if(moveFocus) currentPicture.focus({preventScroll: true});
  };

  // Native PiP can be opened even when the toolbar is unmounted.
  listeners.add(video)('enterpictureinpicture', () => {
    if(PasscodeLockScreenController.getIsLocked() || !canUseInlineVideo(host)) {
      concealVideo(video);
      return;
    }
    // Even locked animations pause when a replaced post leaves the DOM.
    animationIntersector.removeAnimationByPlayer(video);
    const pipListeners = appMediaPlaybackController.setPictureInPicture(video, true);
    pipListeners.add(rootScope)('app_locked', () => concealVideo(video));
    trackPipActivity(pipListeners, video);
    const message = sending ? sending.getMessage() : getMessage();
    if(message) watchPipEdits(pipListeners, video, message, doc.id);
  });
  listeners.add(video)('leavepictureinpicture', () => {
    video.autoplay = !video.paused;
    if(video.paused) video.muted = true;
    observeVideo();
    release();
  });
  listeners.add(video)('volumechange', () => {
    if(mutedIcon) mutedIcon.hidden = !silent && !video.muted && video.volume > 0;
    player?.volumeSelector.setVolume({volume: video.volume, muted: video.muted});
  });
  listeners.add(video)('pause', () => {
    // A scroll, overlay or tab switch may resume a preview. Sound needs a fresh gesture.
    if(video.paused && video.autoplay && !inPip() && !host.classList.contains('is-seeking')) video.muted = true;
  });
  listeners.add(host)('pointermove', (e) => {
    if(e.pointerType !== 'mouse') return;
    if(!player) mount();
    else if(IS_TOUCH_SUPPORTED) player.showControls();
  });
  if(Modes.a11y) listeners.add(host)('focusin', (e) => {
    if((e.target as HTMLElement).matches(':focus-visible')) mount();
  });
  const ownsClick = (e: MouseEvent) => (e.target as HTMLElement).closest('.ckin__controls') || player?.isFullScreen();
  let touchPress = false;
  const togglePending = () => {
    requested = true;
    if(toggleOnClick) video.autoplay = !video.autoplay;
  };
  const handlesPicture = () => {
    if(state === 'failed' || !canUseInlineVideo(host)) return false;
    if(toggleOnClick) return true;
    if(!touchPress || state === 'manual') return false;
    return state === 'loading' ? !requested : !host.classList.contains('show-controls');
  };
  if(IS_TOUCH_SUPPORTED) {
    // Both touch and mouse generate mousedown on a hybrid device.
    listeners.add(host)('pointerdown', (e) => {
      if(e.isPrimary) touchPress = e.pointerType === 'touch';
    }, {capture: true});
    listeners.add(host)('mousedown', (e) => {
      if(ownsClick(e) || handlesPicture()) e.stopPropagation();
    });
  }
  listeners.add(host)('click', (e) => {
    if(ownsClick(e)) {
      e.stopPropagation();
      return;
    }
    if(state === 'manual' || !handlesPicture() || (!toggleOnClick && isKeyboardClick(e)) ||
      (e.target as HTMLElement).closest('.preloader-container, .inline-video-play')) return;
    e.stopImmediatePropagation();
    if(!IS_TOUCH_SUPPORTED && hasMouseMovedSinceDown(e)) return;
    if(state === 'loading') return togglePending();
    mount();
    if(toggleOnClick) player?.togglePlay();
    player?.showControls();
  });
  middleware.onClean(() => {
    unmount();
    listeners.removeAll();
  });
  return {
    onError() {
      state = 'failed';
      const restoreFocus = player && getVideoFocus(host);
      unmount();
      if(restoreFocus) getPicture().focus({preventScroll: true});
    },
    onReady() {
      state = 'ready';
      mutedIcon = spanTime.querySelector<HTMLElement>('.video-time-icon');
      if(requested && !video.autoplay) video.pause();
      if(manual || requested || (Modes.a11y && host.contains(host.ownerDocument.activeElement)) ||
        (!IS_TOUCH_SUPPORTED && host.matches(':hover'))) mount();
    },
    onHidden,
    togglePending
  };
}
