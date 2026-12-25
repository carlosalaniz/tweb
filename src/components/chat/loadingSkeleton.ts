import type {AppChatBackground} from '@components/chat/bubbles/chatBackground';
import type ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import {observeResize} from '@components/resizeObserver';
import type Scrollable from '@components/scrollable';
import SetTransition from '@components/singleTransition';
import {SVG_NS} from '@helpers/dom/namespaces';
import generatePathData from '@helpers/generatePathData';
import clamp from '@helpers/number/clamp';
import sequentialDom from '@helpers/sequentialDom';
import I18n from '@lib/langPack';
import styles from '@components/chat/loadingSkeleton.module.scss';

export type SkeletonGradientSource = Pick<AppChatBackground, 'element' | 'onActiveGradientRendererChange'>;

export type ChatSkeletonVariant = 'channel' | 'group' | 'dm' | 'outgoing';

export interface ChatSkeletonOptions {
  variant: ChatSkeletonVariant;
  hasAvatar: boolean;
  bubbleless: boolean;
}

export interface ChatSkeletonLayoutParams extends ChatSkeletonOptions {
  width: number;
  height: number;
  bottomPadding: number;
  maxItems?: number;
}

export interface SkeletonBar {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface SkeletonItem {
  x: number;
  y: number;
  width: number;
  height: number;
  isOut: boolean;
  hasTail: boolean;
  outerRadius: number;
  topSideRadius: number;
  bottomSideRadius: number;
  avatar?: {cx: number, cy: number, r: number};
  bars?: SkeletonBar[];
}

export const SKELETON_PAD_X = 10;
export const SKELETON_OVERLAY_PADDING = 8;
const MIN_ABOVE_SKELETON_SPACE = 48;
const BUBBLE_RADIUS_BIG = 15;
const BUBBLE_RADIUS_SMALL = 5;
const BUBBLELESS_OUT_RADIUS = 18;
const BUBBLE_GAP_GROUP = 8;
const BUBBLE_GAP_SAME = 3;
const BUBBLELESS_RUN_GAP = 20;
const BUBBLELESS_SAME_GAP = 6;
const AVATAR_RADIUS = 20;
const AVATAR_INSET_BUBBLE = 46;
const AVATAR_INSET_BUBBLELESS = 50;
const MAX_BUBBLE_WIDTH = 480;
const MIN_BUBBLE_WIDTH = 96;
const FADE_OUT_MS = 220;
const TOP_PAGINATION_PAD_Y = 12;

type PatternEntry = readonly [isOut: boolean, widthShare: number, isTall: boolean];

// Bottom-to-top deterministic rhythms proportional to iOS ChatLoadingPlaceholderNode.
const CHANNEL_PATTERN: readonly PatternEntry[] = [
  [false, 0.66, true],
  [false, 0.80, true],
  [false, 0.90, true],
  [false, 0.68, true],
  [false, 0.78, false],
  [false, 0.56, true],
  [false, 0.72, true],
  [false, 0.60, false],
  [false, 0.84, true],
  [false, 0.92, true],
  [false, 0.76, true],
  [false, 0.58, false],
  [false, 0.70, true],
  [false, 0.82, true]
];

const GROUP_PATTERN: readonly PatternEntry[] = [
  [false, 0.62, true],
  [false, 0.76, true],
  [false, 0.88, true],
  [false, 0.58, true],
  [false, 0.72, false],
  [false, 0.48, true],
  [false, 0.66, true],
  [false, 0.46, false],
  [false, 0.78, true],
  [false, 0.90, true],
  [false, 0.70, true],
  [false, 0.50, false],
  [false, 0.64, true],
  [false, 0.74, true]
];

const DM_PATTERN: readonly PatternEntry[] = [
  [true, 0.54, false],
  [false, 0.76, true],
  [false, 0.56, false],
  [true, 0.68, true],
  [false, 0.82, true],
  [true, 0.46, false],
  [true, 0.66, false],
  [false, 0.64, true],
  [true, 0.74, false],
  [false, 0.52, false],
  [true, 0.72, true],
  [false, 0.84, true],
  [true, 0.50, false],
  [false, 0.66, true]
];

const OUTGOING_PATTERN: readonly PatternEntry[] = GROUP_PATTERN.map(([, w, tall]) => [true, w, tall] as const);

function getPattern(variant: ChatSkeletonVariant): readonly PatternEntry[] {
  switch(variant) {
    case 'channel': return CHANNEL_PATTERN;
    case 'group': return GROUP_PATTERN;
    case 'outgoing': return OUTGOING_PATTERN;
    default: return DM_PATTERN;
  }
}

function getRowHeights(variant: ChatSkeletonVariant, bubbleless: boolean): [shortH: number, tallH: number] {
  if(variant === 'channel') {
    return bubbleless ? [102, 146] : [108, 148];
  }

  if(variant === 'group') {
    return bubbleless ? [60, 82] : [56, 74];
  }

  return bubbleless ? [60, 82] : [52, 70];
}

function getTopPaginationItemCount(variant: ChatSkeletonVariant) {
  return variant === 'channel' ? 2 : 3;
}

function getRowStep(variant: ChatSkeletonVariant, bubbleless: boolean, index: number, maxItems?: number) {
  const pattern = getPattern(variant);
  const [shortH, tallH] = getRowHeights(variant, bubbleless);
  const [isOut, widthShare, isTall] = pattern[index % pattern.length];
  const prevEntry = index > 0 ? pattern[(index - 1) % pattern.length] : undefined;
  const nextEntry = pattern[(index + 1) % pattern.length];
  const groupedWithBelow = variant === 'dm' && !!prevEntry && prevEntry[0] === isOut;
  const groupedWithAbove = variant === 'dm' && (!maxItems || index + 1 < maxItems) && nextEntry[0] === isOut;
  const rowHeight = bubbleless && isOut ? (isTall ? 62 : 44) : (isTall ? tallH : shortH);
  const gap = bubbleless ?
    (groupedWithAbove ? BUBBLELESS_SAME_GAP : BUBBLELESS_RUN_GAP) :
    (groupedWithAbove ? BUBBLE_GAP_SAME : BUBBLE_GAP_GROUP);

  return {isOut, widthShare, groupedWithBelow, groupedWithAbove, rowHeight, gap};
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

export function computeChatSkeletonLayout(params: ChatSkeletonLayoutParams): SkeletonItem[] {
  const {width, height, variant, hasAvatar, bubbleless, bottomPadding, maxItems} = params;
  if(width <= 0 || height <= 0) {
    return [];
  }

  const items: SkeletonItem[] = [];
  const avatarInset = hasAvatar ? (bubbleless ? AVATAR_INSET_BUBBLELESS : AVATAR_INSET_BUBBLE) : 0;

  let cursorBottom = height - bottomPadding;
  let index = 0;

  while(cursorBottom > 0 && (!maxItems || items.length < maxItems)) {
    const {isOut, widthShare, groupedWithBelow, groupedWithAbove, rowHeight, gap} =
      getRowStep(variant, bubbleless, index, maxItems);
    const y = Math.round(cursorBottom - rowHeight);

    let maxW: number;
    if(variant === 'channel') {
      maxW = Math.max(MIN_BUBBLE_WIDTH, width - avatarInset);
    } else if(variant === 'group') {
      maxW = clamp(width - avatarInset, MIN_BUBBLE_WIDTH, MAX_BUBBLE_WIDTH);
    } else {
      const sideAllowance = width < 420 ? width * 0.78 : width * 0.84;
      const inset = !isOut ? avatarInset : 0;
      maxW = clamp(sideAllowance - inset, MIN_BUBBLE_WIDTH, MAX_BUBBLE_WIDTH);
    }

    const bubbleW = Math.round(clamp(maxW * widthShare, MIN_BUBBLE_WIDTH, maxW));
    const x = isOut ? Math.round(width - bubbleW) : avatarInset;

    if(bubbleless && !isOut) {
      const colX = avatarInset;
      const colW = Math.max(MIN_BUBBLE_WIDTH, Math.round(width - colX));
      const hasAuthor = !groupedWithAbove;
      const bars: SkeletonBar[] = [];

      if(hasAuthor) {
        const authorW = clamp(Math.floor(bubbleW * 0.36), 64, colW);
        bars.push({x: colX, y: y + 4, width: authorW, height: 10, radius: 5});
      }

      const lineStartY = hasAuthor ? y + 24 : y + 6;
      const lineCount = Math.max(2, Math.floor((y + rowHeight - lineStartY + 6) / 22));
      const baseLineW = Math.min(colW, Math.floor(bubbleW * (variant === 'channel' ? 1 : 1.25)));

      for(let j = 0; j < lineCount; ++j) {
        const lineY = lineStartY + j * 22;
        if(lineY + 11 > y + rowHeight + 2) break;
        const factor = j === lineCount - 1 ? 0.56 : (j % 2 === 1 ? 0.9 : 1);
        bars.push({
          x: colX,
          y: lineY,
          width: Math.max(48, Math.floor(baseLineW * factor)),
          height: 11,
          radius: 5.5
        });
      }

      items.push({
        x: colX,
        y,
        width: colW,
        height: rowHeight,
        isOut: false,
        hasTail: false,
        outerRadius: 0,
        topSideRadius: 0,
        bottomSideRadius: 0,
        avatar: hasAvatar && hasAuthor ? {cx: AVATAR_RADIUS, cy: y + AVATAR_RADIUS, r: AVATAR_RADIUS} : undefined,
        bars
      });
    } else {
      const hasTail = !bubbleless && !groupedWithBelow;
      const radius = bubbleless ? BUBBLELESS_OUT_RADIUS : BUBBLE_RADIUS_BIG;
      const sideSmall = bubbleless ? BUBBLELESS_OUT_RADIUS : BUBBLE_RADIUS_SMALL;

      items.push({
        x,
        y,
        width: bubbleW,
        height: rowHeight,
        isOut,
        hasTail,
        outerRadius: radius,
        topSideRadius: groupedWithAbove ? sideSmall : radius,
        bottomSideRadius: groupedWithBelow ? sideSmall : radius,
        avatar: hasAvatar && !isOut && !groupedWithBelow ? {
          cx: AVATAR_RADIUS,
          cy: y + rowHeight - AVATAR_RADIUS,
          r: AVATAR_RADIUS
        } : undefined
      });
    }

    cursorBottom = y - gap;
    ++index;
  }

  return items;
}

// Single closed perimeter path using tweb's `.bubble-tail` cubic curves so fill and 1px stroke have no seam.
export function buildBubblePath(item: SkeletonItem, padX = SKELETON_PAD_X) {
  const x = item.x + padX;
  const {y, width: w, height: h, isOut, hasTail, outerRadius, topSideRadius, bottomSideRadius} = item;
  if(!hasTail) {
    const maxR = Math.min(w / 2, h / 2);
    const rTL = round1(Math.min(isOut ? outerRadius : topSideRadius, maxR));
    const rTR = round1(Math.min(isOut ? topSideRadius : outerRadius, maxR));
    const rBR = round1(Math.min(isOut ? bottomSideRadius : outerRadius, maxR));
    const rBL = round1(Math.min(isOut ? outerRadius : bottomSideRadius, maxR));
    return generatePathData(round1(x), round1(y), round1(w), round1(h), rTL, rTR, rBR, rBL);
  }

  const rBig = outerRadius;
  if(!isOut) {
    const rTL = round1(topSideRadius);
    return `M${round1(x + rTL)} ${round1(y)}` +
      `A${rTL} ${rTL} 0 0 0 ${round1(x)} ${round1(y + rTL)}` +
      `V${round1(y + h - 17)}` +
      `c-.193 2.84-.876 5.767-2.05 8.782-.904 2.325-2.446 4.485-4.625 6.48` +
      `A1 1 0 0 0 ${round1(x - 6)} ${round1(y + h)}` +
      `H${round1(x + w - rBig)}` +
      `A${rBig} ${rBig} 0 0 0 ${round1(x + w)} ${round1(y + h - rBig)}` +
      `V${round1(y + rBig)}` +
      `A${rBig} ${rBig} 0 0 0 ${round1(x + w - rBig)} ${round1(y)}Z`;
  }

  const rTR = round1(topSideRadius);
  return `M${round1(x + w - rTR)} ${round1(y)}` +
    `A${rTR} ${rTR} 0 0 1 ${round1(x + w)} ${round1(y + rTR)}` +
    `V${round1(y + h - 17)}` +
    `c.193 2.84.876 5.767 2.05 8.782.904 2.325 2.446 4.485 4.625 6.48` +
    `A1 1 0 0 1 ${round1(x + w + 6)} ${round1(y + h)}` +
    `H${round1(x + rBig)}` +
    `A${rBig} ${rBig} 0 0 1 ${round1(x)} ${round1(y + h - rBig)}` +
    `V${round1(y + rBig)}` +
    `A${rBig} ${rBig} 0 0 1 ${round1(x + rBig)} ${round1(y)}Z`;
}

export function buildSkeletonMasks(options: {
  items: SkeletonItem[],
  width: number,
  height: number,
  rtl: boolean,
  bubbleless: boolean,
  topFadeHeight?: number,
  padX?: number
}): {fillMask: string, borderMask?: string} {
  const padX = options.padX ?? SKELETON_PAD_X;
  const svgW = Math.ceil(options.width) + padX * 2;
  const svgH = Math.ceil(options.height);
  const {items, rtl, bubbleless, topFadeHeight = 0} = options;

  const fillShapes: string[] = [];
  const borderShapes: string[] = [];

  for(const item of items) {
    if(item.bars) {
      for(const bar of item.bars) {
        fillShapes.push(
          `<rect x='${round1(bar.x + padX)}' y='${round1(bar.y)}' width='${round1(bar.width)}' height='${round1(bar.height)}' rx='${round1(bar.radius)}'/>`
        );
      }
    } else {
      const d = buildBubblePath(item, padX);
      fillShapes.push(`<path d='${d}'/>`);
      if(!bubbleless) {
        borderShapes.push(`<path d='${d}'/>`);
      }
    }

    if(item.avatar) {
      const cx = round1(item.avatar.cx + padX);
      const cy = round1(item.avatar.cy);
      const r = round1(item.avatar.r);
      fillShapes.push(`<circle cx='${cx}' cy='${cy}' r='${r}'/>`);
      if(!bubbleless) {
        borderShapes.push(`<circle cx='${cx}' cy='${cy}' r='${round1(r - 0.5)}'/>`);
      }
    }
  }

  const fadeRatio = topFadeHeight > 0 && svgH > 0 ? Math.min(1, Math.round(topFadeHeight / svgH * 1000) / 1000) : 0;
  // Soft top fade inside the SVG mask so the overlay needs no CSS mask-image that would create a backdrop-filter root.
  const defs = fadeRatio > 0 ?
    `<defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'>` +
      `<stop offset='0' stop-color='white' stop-opacity='.24'/>` +
      `<stop offset='${Math.round(fadeRatio * 500) / 1000}' stop-color='white' stop-opacity='.66'/>` +
      `<stop offset='${fadeRatio}' stop-color='white' stop-opacity='1'/>` +
    `</linearGradient><mask id='m'><rect width='${svgW}' height='${svgH}' fill='url(#g)'/></mask></defs>` :
    '';

  const mirrorAttr = rtl ? ` transform='translate(${svgW} 0) scale(-1 1)'` : '';
  const wrap = (inner: string, attrs: string) => {
    const group = `<g${attrs}${mirrorAttr}>${inner}</g>`;
    const body = defs ? `${defs}<g mask='url(#m)'>${group}</g>` : group;
    return `<svg xmlns='${SVG_NS}' width='${svgW}' height='${svgH}' viewBox='0 0 ${svgW} ${svgH}'>${body}</svg>`;
  };

  // Single-quoted attributes only need `%`, `#`, `<`, `>` escaped inside double-quoted CSS `url("...")`,
  // keeping SVG mask data URIs >2x smaller and faster to parse on resize.
  const toCssUrl = (svg: string) => `url("data:image/svg+xml,${svg.replace(/[%#<>]/g, (c) => '%' + c.charCodeAt(0).toString(16))}")`;

  const fillMask = toCssUrl(wrap(fillShapes.join(''), ` fill='white'`));
  const borderMask = !bubbleless && borderShapes.length ?
    toCssUrl(wrap(borderShapes.join(''), ` fill='none' stroke='white' stroke-width='1'`)) :
    undefined;

  return {fillMask, borderMask};
}

export function getTopPaginationHeight(variant: ChatSkeletonVariant, bubbleless: boolean) {
  const count = getTopPaginationItemCount(variant);
  let total = TOP_PAGINATION_PAD_Y * 2;
  for(let i = 0; i < count; ++i) {
    const {rowHeight, gap} = getRowStep(variant, bubbleless, i, count);
    total += rowHeight;
    if(i + 1 < count) {
      total += gap;
    }
  }
  return total;
}

export function measureAboveAnchorBottomPadding(
  container: HTMLElement,
  anchor: HTMLElement | null | undefined,
  topPadding: number,
  bottomPadding: number
) {
  if(!anchor) {
    return -1;
  }

  const containerRect = container.getBoundingClientRect();
  const anchorTop = anchor.getBoundingClientRect().top;
  if(anchorTop <= containerRect.top + topPadding + MIN_ABOVE_SKELETON_SPACE) {
    return -1;
  }

  return Math.max(bottomPadding + SKELETON_OVERLAY_PADDING, containerRect.bottom - anchorTop + SKELETON_OVERLAY_PADDING);
}

interface SurfaceNodes {
  surface: HTMLDivElement;
  fillLayer: HTMLDivElement;
  gradientCanvas: HTMLCanvasElement;
  borderLayer: HTMLDivElement;
}

function createSurfaceNodes(): SurfaceNodes {
  const surface = document.createElement('div');
  surface.className = styles.surface;
  // Start hidden until the first SVG mask is written so an unmasked rectangle never flashes for a frame.
  surface.hidden = true;
  surface.style.setProperty('--skeleton-pad-x', SKELETON_PAD_X + 'px');

  const fillLayer = document.createElement('div');
  fillLayer.className = styles.fillLayer;
  const gradientCanvas = document.createElement('canvas');
  gradientCanvas.className = styles.gradientCanvas;
  const fillTint = document.createElement('div');
  fillTint.className = styles.fillTint;
  const fillShimmer = document.createElement('div');
  fillShimmer.className = `${styles.shimmer} ${styles.fillShimmer}`;
  fillLayer.append(gradientCanvas, fillTint, fillShimmer);

  const borderLayer = document.createElement('div');
  borderLayer.className = styles.borderLayer;
  const borderShimmer = document.createElement('div');
  borderShimmer.className = `${styles.shimmer} ${styles.borderShimmer}`;
  borderLayer.append(borderShimmer);

  surface.append(fillLayer, borderLayer);
  return {surface, fillLayer, gradientCanvas, borderLayer};
}

function isGradientEligible(host?: HTMLElement) {
  return !!host?.isConnected && !host.classList.contains(styles.isBubbleless);
}

function clearGradientClasses(nodes?: SurfaceNodes) {
  if(!nodes) return;
  nodes.surface.classList.remove(styles.hasGradient, styles.isDarkPattern);
}

function resetSurface(nodes?: SurfaceNodes) {
  if(!nodes) return;
  nodes.surface.hidden = true;
  nodes.surface.style.removeProperty('--fill-mask');
  nodes.surface.style.removeProperty('--border-mask');
}

function withoutScrollAnchoring(container: HTMLElement, fn: () => void) {
  const prev = container.style.overflowAnchor;
  container.style.overflowAnchor = 'none';
  try {
    fn();
    // Flush layout while anchoring is off so the browser does not also apply native scroll anchoring on the next frame.
    void container.scrollTop;
  } finally {
    container.style.overflowAnchor = prev;
  }
}

export interface ShowOverlayOptions extends ChatSkeletonOptions {
  /** Pixels from the top of `.bubbles` where the floating topbar fade finishes. */
  getTopPadding: () => number;
  /** Pixels from the bottom of `.bubbles` where the lowest skeleton bubble sits. */
  getBottomPadding: () => number;
}

export default class ChatLoadingSkeleton {
  private overlayEl?: HTMLDivElement;
  private overlayColumn?: HTMLDivElement;
  private overlayNodes?: SurfaceNodes;
  private overlayOptions?: ShowOverlayOptions;
  private overlayUnobserve?: () => void;
  private overlayLastKey?: string;
  private overlayVisible = false;
  private overlayScheduled = false;

  private topEl?: HTMLDivElement;
  private topNodes?: SurfaceNodes;
  private topOptions?: ChatSkeletonOptions;
  private topUnobserve?: () => void;
  private topLastKey?: string;
  private topScrollable?: Scrollable;
  private topHeight = 0;
  private topToken = 0;
  private topScheduled = false;

  private busyTarget?: HTMLElement;

  private gradientSource?: SkeletonGradientSource;
  private unsubscribeGradient?: () => void;
  private bgUnobserve?: () => void;
  private currentRenderer?: ChatBackgroundGradientRenderer;
  private currentDarkPattern = false;
  private detachOverlayMirror?: () => void;
  private detachTopMirror?: () => void;

  constructor(gradientSource?: SkeletonGradientSource) {
    this.gradientSource = gradientSource;
  }

  public get isVisible() {
    return this.overlayVisible;
  }

  public get hasTopPagination() {
    return !!this.topEl?.isConnected;
  }

  public show(
    container: HTMLElement,
    beforeElement: Element | null,
    options: ShowOverlayOptions,
    busyTarget?: HTMLElement
  ) {
    this.overlayOptions = options;
    this.overlayVisible = true;
    this.setBusyTarget(busyTarget);

    if(!this.overlayEl) {
      this.overlayEl = document.createElement('div');
      this.overlayEl.className = styles.overlay;
      this.overlayEl.setAttribute('aria-hidden', 'true');
      this.overlayEl.style.setProperty('--skeleton-fade-ms', FADE_OUT_MS + 'ms');

      this.overlayColumn = document.createElement('div');
      this.overlayColumn.className = styles.column;
      this.overlayNodes = createSurfaceNodes();
      this.overlayColumn.append(this.overlayNodes.surface);
      this.overlayEl.append(this.overlayColumn);
    }

    const overlayColumn = this.overlayColumn!;
    const overlayNodes = this.overlayNodes!;

    this.overlayEl.classList.toggle(styles.isBubbleless, options.bubbleless);

    const wasConnected = this.overlayEl.parentElement === container;
    if(!wasConnected || !this.overlayUnobserve) {
      resetSurface(overlayNodes);
    }

    if(!wasConnected) {
      if(beforeElement && beforeElement.parentElement === container) {
        container.insertBefore(this.overlayEl, beforeElement);
      } else {
        container.prepend(this.overlayEl);
      }
    }

    this.syncGradientMirrors();

    SetTransition({
      element: this.overlayEl,
      className: styles.isVisible,
      forwards: true,
      duration: 0
    });

    this.overlayLastKey = undefined;
    if(!this.overlayUnobserve) {
      this.overlayUnobserve = observeResize(overlayColumn, (entry) => {
        this.renderOverlay(entry.contentRect.width, entry.contentRect.height);
      });
    } else if(wasConnected) {
      this.scheduleOverlayRender();
    }
  }

  public hide(animate = true) {
    if(!this.overlayVisible && !this.overlayEl?.isConnected) {
      return;
    }

    this.overlayVisible = false;
    this.overlayOptions = undefined;
    this.syncAriaBusy();
    this.overlayUnobserve?.();
    this.overlayUnobserve = undefined;

    if(!this.overlayEl?.isConnected) {
      this.syncGradientMirrors();
      return;
    }

    SetTransition({
      element: this.overlayEl,
      className: styles.isVisible,
      forwards: false,
      duration: animate ? FADE_OUT_MS : 0,
      onTransitionEnd: () => {
        if(this.overlayVisible) {
          return;
        }

        // DevTools slow-motion or a stalled frame can outlive `SetTransition`'s wall-clock timer.
        const running = animate ?
          this.overlayNodes?.fillLayer.getAnimations?.().filter((animation) => (
            animation.playState === 'running' &&
            animation.effect?.getTiming().iterations !== Infinity
          )) :
          undefined;
        if(running?.length) {
          Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
            if(!this.overlayVisible) {
              this.detachOverlay();
            }
          });
        } else {
          this.detachOverlay();
        }
      }
    });
  }

  public showTopPagination(
    scrollable: Scrollable,
    afterElement: Element,
    options: ChatSkeletonOptions,
    busyTarget?: HTMLElement,
    adjustScroll = true
  ): number {
    const token = ++this.topToken;
    this.topOptions = options;
    this.topScrollable = scrollable;
    this.setBusyTarget(busyTarget);

    if(!this.topEl) {
      this.topEl = document.createElement('div');
      this.topEl.className = styles.topPagination;
      this.topEl.setAttribute('aria-hidden', 'true');
      this.topNodes = createSurfaceNodes();
      this.topEl.append(this.topNodes.surface);
    }

    const height = getTopPaginationHeight(options.variant, options.bubbleless);
    const wasConnected = this.topEl.isConnected;
    const prevScroll = wasConnected || !adjustScroll ? 0 : scrollable.scrollPosition;
    const prevScrollSize = wasConnected || !adjustScroll ? 0 : scrollable.scrollSize;
    const clientSize = wasConnected || !adjustScroll ? 0 : scrollable.clientSize;

    this.topHeight = height;
    this.topEl.style.height = height + 'px';
    this.topEl.classList.toggle(styles.isBubbleless, options.bubbleless);

    if(!wasConnected && afterElement.parentElement === scrollable.container) {
      const topEl = this.topEl;
      let nextScroll = prevScroll;
      withoutScrollAnchoring(scrollable.container, () => {
        afterElement.after(topEl);
        if(adjustScroll) {
          // Shift silently without calling `onSizeChange`/`onScroll`, so pagination never re-arms itself.
          const maxScroll = Math.max(0, prevScrollSize + height - clientSize);
          nextScroll = clamp(prevScroll + height, 0, maxScroll);
          if(nextScroll !== prevScroll) {
            scrollable.setScrollPositionSilently(nextScroll);
          }
        }
      });
      if(adjustScroll) {
        scrollable.updateThumb(nextScroll);
      }
    }

    this.syncAriaBusy();
    this.syncGradientMirrors();
    this.topLastKey = undefined;
    if(!this.topUnobserve) {
      this.topUnobserve = observeResize(this.topEl, (entry) => {
        this.renderTopPagination(entry.contentRect.width, entry.contentRect.height);
      });
    } else if(wasConnected) {
      this.scheduleTopRender();
    }

    return token;
  }

  /**
   * Detaches the top pagination slot. Pass `preserveScroll = true` when no surrounding `ScrollSaver`
   * will anchor the visible messages (e.g. end-of-history or error with no batch commit).
   */
  public hideTopPagination(preserveScroll = false, token?: number): boolean {
    if(token !== undefined && token !== this.topToken) {
      return false;
    }

    ++this.topToken;
    this.topOptions = undefined;
    this.topUnobserve?.();
    this.topUnobserve = undefined;

    if(!this.topEl?.isConnected) {
      this.topScrollable = undefined;
      this.syncAriaBusy();
      this.syncGradientMirrors();
      return false;
    }

    const scrollable = preserveScroll ? this.topScrollable : undefined;
    const removedHeight = this.topHeight;
    this.topScrollable = undefined;

    if(scrollable) {
      const prevScroll = scrollable.scrollPosition;
      const nextScroll = Math.max(0, prevScroll - removedHeight);
      withoutScrollAnchoring(scrollable.container, () => {
        // Adjust scroll before removing the slot so shrinking `scrollHeight` cannot clamp `scrollTop`
        // and emit a synthetic scroll event that would re-trigger failed top pagination.
        if(nextScroll !== prevScroll) {
          scrollable.setScrollPositionSilently(nextScroll);
        }
        this.topEl?.remove();
      });
      scrollable.updateThumb(nextScroll);
    } else {
      this.topEl.remove();
    }

    resetSurface(this.topNodes);
    this.topLastKey = undefined;
    this.syncAriaBusy();
    this.syncGradientMirrors();
    return true;
  }

  public updateLayout() {
    if(this.overlayVisible) {
      this.scheduleOverlayRender();
    }
    if(this.topEl?.isConnected) {
      this.scheduleTopRender();
    }
  }

  public destroy() {
    this.hide(false);
    this.hideTopPagination(false);
    this.teardownGradientSubscription();
    this.busyTarget?.removeAttribute('aria-busy');
    this.busyTarget = undefined;
    this.overlayEl = undefined;
    this.overlayColumn = undefined;
    this.overlayNodes = undefined;
    this.overlayOptions = undefined;
    this.topEl = undefined;
    this.topNodes = undefined;
    this.topOptions = undefined;
  }

  private detachOverlay() {
    this.overlayEl?.remove();
    resetSurface(this.overlayNodes);
    this.overlayLastKey = undefined;
    this.syncGradientMirrors();
  }

  private teardownGradientSubscription() {
    this.detachOverlayMirror?.();
    this.detachOverlayMirror = undefined;
    this.detachTopMirror?.();
    this.detachTopMirror = undefined;
    clearGradientClasses(this.overlayNodes);
    clearGradientClasses(this.topNodes);
    this.unsubscribeGradient?.();
    this.unsubscribeGradient = undefined;
    this.bgUnobserve?.();
    this.bgUnobserve = undefined;
    this.currentRenderer = undefined;
    this.currentDarkPattern = false;
  }

  private syncGradientMirrors() {
    if(!isGradientEligible(this.overlayEl) && !isGradientEligible(this.topEl)) {
      this.teardownGradientSubscription();
      return;
    }

    if(this.gradientSource && !this.unsubscribeGradient) {
      this.unsubscribeGradient = this.gradientSource.onActiveGradientRendererChange((renderer, meta) => {
        this.currentRenderer = renderer;
        this.currentDarkPattern = !!meta?.isDarkMaskPattern;
        this.applyGradientMirrors();
      });
      const bgEl = this.getGradientElement();
      if(bgEl) {
        this.bgUnobserve = observeResize(bgEl, () => this.updateLayout());
      }
      return;
    }

    this.applyGradientMirrors();
  }

  private syncSurfaceGradient(host: HTMLElement | undefined, nodes: SurfaceNodes | undefined, prevDetach?: () => void) {
    prevDetach?.();
    if(!nodes) {
      return undefined;
    }

    const attach = !!this.currentRenderer && isGradientEligible(host);
    nodes.surface.classList.toggle(styles.hasGradient, attach);
    nodes.surface.classList.toggle(styles.isDarkPattern, attach && this.currentDarkPattern);
    return attach ? this.currentRenderer!.attachMirror(nodes.gradientCanvas) : undefined;
  }

  private applyGradientMirrors() {
    this.detachOverlayMirror = this.syncSurfaceGradient(this.overlayEl, this.overlayNodes, this.detachOverlayMirror);
    this.detachTopMirror = this.syncSurfaceGradient(this.topEl, this.topNodes, this.detachTopMirror);
  }

  private setBusyTarget(target?: HTMLElement) {
    if(target && this.busyTarget && this.busyTarget !== target) {
      this.busyTarget.removeAttribute('aria-busy');
    }
    if(target) {
      this.busyTarget = target;
    }
    this.syncAriaBusy();
  }

  private syncAriaBusy() {
    if(!this.busyTarget) return;
    if(this.overlayVisible || this.hasTopPagination) {
      this.busyTarget.setAttribute('aria-busy', 'true');
    } else {
      this.busyTarget.removeAttribute('aria-busy');
    }
  }

  private scheduleRender<T>(
    isPending: () => boolean,
    setPending: (value: boolean) => void,
    measure: () => T | undefined,
    apply: (measured: T) => void
  ) {
    if(isPending()) return;
    setPending(true);
    let measured: T | undefined;
    sequentialDom.measure(() => {
      measured = measure();
    });
    sequentialDom.mutate(() => {
      setPending(false);
      if(measured !== undefined) {
        apply(measured);
      }
    });
  }

  private getGradientElement() {
    const root = this.gradientSource?.element;
    // `appChatBackground.element` is an unstyled zero-height wrapper around its positioned `.Layer` child.
    return (root?.firstElementChild as HTMLElement | null) || root;
  }

  private measureGradientBox(host?: HTMLElement, scrollOffsetY = 0) {
    const bgEl = this.getGradientElement();
    if(!host || !bgEl) {
      return undefined;
    }
    const bgRect = bgEl.getBoundingClientRect();
    if(bgRect.width <= 0 || bgRect.height <= 0) {
      return undefined;
    }
    const hostRect = host.getBoundingClientRect();
    if(hostRect.width <= 0 || hostRect.height <= 0) {
      return undefined;
    }
    // Skip while translated completely outside the wallpaper viewport (e.g. mobile `#column-center`
    // at `100vw` before `selectTab` slides it in); CSS defaults fill the column until navigation settles.
    if(hostRect.left + hostRect.width <= bgRect.left || hostRect.left >= bgRect.left + bgRect.width) {
      return undefined;
    }
    // Anchor top pagination to its revealed `scrollTop = 0` position so scrolling up to it never exposes
    // an unaligned or cut-off gradient band without adding a per-frame scroll listener.
    const hostTop = hostRect.top + scrollOffsetY;
    return {
      left: Math.round(bgRect.left - (hostRect.left - SKELETON_PAD_X)),
      top: Math.round(bgRect.top - bgRect.height * 0.25 - hostTop),
      width: Math.round(bgRect.width),
      height: Math.round(bgRect.height * 1.5)
    };
  }

  private applyGradientBox(surface: HTMLElement, box?: {left: number, top: number, width: number, height: number}) {
    if(!box) {
      surface.style.removeProperty('--skeleton-bg-left');
      surface.style.removeProperty('--skeleton-bg-top');
      surface.style.removeProperty('--skeleton-bg-width');
      surface.style.removeProperty('--skeleton-bg-height');
      return;
    }
    surface.style.setProperty('--skeleton-bg-left', box.left + 'px');
    surface.style.setProperty('--skeleton-bg-top', box.top + 'px');
    surface.style.setProperty('--skeleton-bg-width', box.width + 'px');
    surface.style.setProperty('--skeleton-bg-height', box.height + 'px');
  }

  private measureOverlayMetrics(width?: number, height?: number) {
    if(!this.overlayVisible || !this.overlayOptions || !this.overlayColumn) {
      return undefined;
    }
    const w = width ?? this.overlayColumn.clientWidth;
    const h = height ?? this.overlayColumn.clientHeight;
    return {
      width: w,
      height: h,
      gradientBox: this.measureGradientBox(this.overlayColumn),
      topPadding: Math.max(0, Math.round(this.overlayOptions.getTopPadding())),
      bottomPadding: Math.max(0, Math.round(this.overlayOptions.getBottomPadding()))
    };
  }

  private measureTopMetrics(width?: number, height?: number) {
    if(!this.topEl?.isConnected || !this.topOptions) {
      return undefined;
    }
    const w = width ?? this.topEl.clientWidth;
    const h = height ?? this.topEl.clientHeight;
    return {
      width: w,
      height: h,
      gradientBox: this.measureGradientBox(this.topEl, this.topScrollable?.scrollPosition ?? 0)
    };
  }

  private scheduleOverlayRender() {
    this.scheduleRender(
      () => this.overlayScheduled,
      (value) => { this.overlayScheduled = value; },
      () => this.measureOverlayMetrics(),
      (measured) => {
        if(!this.overlayVisible || !this.overlayOptions) return;
        this.renderOverlayWithMetrics(measured);
      }
    );
  }

  private scheduleTopRender() {
    this.scheduleRender(
      () => this.topScheduled,
      (value) => { this.topScheduled = value; },
      () => this.measureTopMetrics(),
      (measured) => {
        if(!this.topEl?.isConnected || !this.topOptions) return;
        this.renderTopPaginationWithMetrics(measured);
      }
    );
  }

  private renderOverlay(measuredWidth: number, measuredHeight: number) {
    const measured = this.measureOverlayMetrics(measuredWidth, measuredHeight);
    if(measured) {
      this.renderOverlayWithMetrics(measured);
    }
  }

  private renderOverlayWithMetrics(measured: {
    width: number,
    height: number,
    gradientBox?: {left: number, top: number, width: number, height: number},
    topPadding: number,
    bottomPadding: number
  }) {
    if(!this.overlayNodes || !this.overlayOptions) {
      return;
    }
    this.applyGradientBox(this.overlayNodes.surface, measured.gradientBox);
    this.overlayLastKey = this.renderSurface({
      nodes: this.overlayNodes,
      options: this.overlayOptions,
      width: Math.round(measured.width),
      height: Math.round(measured.height),
      bottomPadding: measured.bottomPadding,
      topFadeHeight: measured.topPadding,
      lastKey: this.overlayLastKey
    });
  }

  private renderTopPagination(measuredWidth: number, measuredHeight: number) {
    const measured = this.measureTopMetrics(measuredWidth, measuredHeight);
    if(measured) {
      this.renderTopPaginationWithMetrics(measured);
    }
  }

  private renderTopPaginationWithMetrics(measured: {
    width: number,
    height: number,
    gradientBox?: {left: number, top: number, width: number, height: number}
  }) {
    if(!this.topNodes || !this.topOptions) {
      return;
    }
    this.applyGradientBox(this.topNodes.surface, measured.gradientBox);
    this.topLastKey = this.renderSurface({
      nodes: this.topNodes,
      options: this.topOptions,
      width: Math.round(measured.width),
      height: Math.round(measured.height),
      bottomPadding: TOP_PAGINATION_PAD_Y,
      maxItems: getTopPaginationItemCount(this.topOptions.variant),
      lastKey: this.topLastKey
    });
  }

  private renderSurface(params: {
    nodes: SurfaceNodes,
    options: ChatSkeletonOptions,
    width: number,
    height: number,
    bottomPadding: number,
    topFadeHeight?: number,
    maxItems?: number,
    lastKey?: string
  }) {
    const {nodes, options, width, height, bottomPadding, topFadeHeight = 0, maxItems, lastKey} = params;
    if(width <= 0 || height <= 0) {
      return lastKey;
    }

    const {variant, hasAvatar, bubbleless} = options;
    const rtl = I18n.getIsRTL();
    const key = `${width}|${height}|${topFadeHeight}|${bottomPadding}|${variant}|${+hasAvatar}|${+bubbleless}|${+rtl}|${maxItems ?? ''}`;
    if(key === lastKey) {
      return lastKey;
    }

    const items = computeChatSkeletonLayout({
      width,
      height,
      variant,
      hasAvatar,
      bubbleless,
      bottomPadding,
      maxItems
    });

    if(!items.length) {
      nodes.surface.hidden = true;
      return key;
    }

    const {fillMask, borderMask} = buildSkeletonMasks({
      items,
      width,
      height,
      rtl,
      bubbleless,
      topFadeHeight
    });

    nodes.surface.hidden = false;
    nodes.surface.style.setProperty('--skeleton-width', (width + SKELETON_PAD_X * 2) + 'px');
    nodes.surface.style.setProperty('--fill-mask', fillMask);
    nodes.borderLayer.hidden = !borderMask;
    if(borderMask) {
      nodes.surface.style.setProperty('--border-mask', borderMask);
    } else {
      nodes.surface.style.removeProperty('--border-mask');
    }

    return key;
  }
}
