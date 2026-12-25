import {MOUNT_CLASS_TO} from '@config/debug';
import {logger} from '@lib/logger';

import animationIntersector from '@components/animationIntersector';
import {hasSpoilerRendererFailed} from '@components/spoilerRendererConnection';
import createVisibleWindowInterval from '@helpers/visibleWindowInterval';
import WeakRefSet from '@helpers/weakRefSet';
import whenIdle from '@helpers/schedulers/whenIdle';
import {readStoredText, storeChoice} from '@helpers/storedChoice';

const WORKER_SIM_KEY = 'tweb-offscreen-webgl2';

export default class BluffSpoilerController {
  private static log = logger('bluff-spoiler');

  private static workerSimSupported: boolean;

  private static spoilers = new WeakRefSet<HTMLElement>();
  private static reconnectCallbacks = new WeakMap<HTMLElement, (el: HTMLElement) => void>();
  private static RECONNECT_INTERVAL = 250;

  public static isWorkerSimSupported() {
    if(hasSpoilerRendererFailed()) return false;
    if(this.workerSimSupported === undefined) {
      // * a WebGL context takes the GPU process a while (~8 ms) to make, asked for while the chat list builds its first
      // * rows: the answer of the last page is used, and asked again once the page is idle
      const kept = this.readWorkerSimSupported();
      if(kept === undefined) {
        this.workerSimSupported = this.probeWorkerSim();
      } else {
        // * the mode never changes under canvases already made (one that has a 2D context cannot go to the worker):
        // * the new answer is only kept for the next load
        this.workerSimSupported = kept;
        whenIdle(() => this.probeWorkerSim());
      }
    }

    return this.workerSimSupported;
  }

  private static probeWorkerSim() {
    const supported = typeof(OffscreenCanvas) !== 'undefined' && !!new OffscreenCanvas(1, 1).getContext('webgl2');
    storeChoice(WORKER_SIM_KEY, supported ? '1' : '0');
    return supported;
  }

  private static readWorkerSimSupported() {
    const value = readStoredText(WORKER_SIM_KEY, null);
    return value === null ? undefined : value === '1';
  }

  public static observeReconnection(element: HTMLElement, onReconnect: (el: HTMLElement) => void) {
    if(!this.reconnectCallbacks.has(element)) this.spoilers.track(element);
    this.reconnectCallbacks.set(element, onReconnect);
    this.reconnectionInterval.start();
  }

  private static scan() {
    this.spoilers.forEachLive((el) => {
      if(!animationIntersector.getAnimations(el)?.length && el.isConnected) {
        this.reconnectCallbacks.get(el)?.(el);
        this.log('Reconnected element');
      }
    });
    if(!this.spoilers.size) this.reconnectionInterval.stop();
  }

  private static reconnectionInterval = createVisibleWindowInterval(
    () => this.scan(),
    this.RECONNECT_INTERVAL,
    (win) => {
      // Only scan immediately on resume: the first registration precedes the renderer attaching its animation.
      if(win) this.scan();
    }
  );
}

MOUNT_CLASS_TO['BluffSpoilerController'] = BluffSpoilerController;
