import getCoverCrop from '@helpers/canvas/getCoverCrop';
import {centerX, centerY} from '@helpers/dom/boxGeometry';
import {getMediaSourceClip} from '@components/mediaViewer/clipPath';
import getEffectiveCornerRadii from '@components/mediaViewer/cornerRadii';

export const MEDIA_FLIGHT_PROGRESS_PROPERTY = '--media-flight-progress';

export const HAS_REGISTERED_MEDIA_FLIGHT = typeof CSS !== 'undefined' && 'registerProperty' in CSS;

export type MediaFlightOrigin = {
  x: number,
  y: number,
  scale: number,
  crop?: {x: number, y: number, radii: [number, number, number, number]},
  edges?: ReturnType<typeof getMediaSourceClip>['insets'],
  fade?: ReturnType<typeof getMediaSourceClip>['fade']
};

export type MediaFlightTarget = {
  x?: number,
  y?: number,
  scale?: number,
  originRotation?: number,
  targetRotation?: number
};

const FLIGHT_PROPS = {
  originX: '--origin-x',
  originY: '--origin-y',
  originScale: '--origin-scale',
  originRot: '--origin-rot',
  targetX: '--target-x',
  targetY: '--target-y',
  targetScale: '--target-scale',
  targetRot: '--target-rot',
  cropX: '--crop-x',
  cropY: '--crop-y',
  radiusTL: '--radius-tl',
  radiusTR: '--radius-tr',
  radiusBR: '--radius-br',
  radiusBL: '--radius-bl',
  edgeTop: '--edge-top',
  edgeRight: '--edge-right',
  edgeBottom: '--edge-bottom',
  edgeLeft: '--edge-left',
  fadeTop: '--fade-top',
  fadeSize: '--fade-size'
} as const;

const FLIGHT_STYLE_PROPERTIES = Object.values(FLIGHT_PROPS);

export function getMediaFlightOrigin({
  sourceElement,
  sourceRect = sourceElement.getBoundingClientRect(),
  targetRect,
  clip,
  closing,
  skipSourceClip,
  useFadeMask
}: {
  sourceElement: HTMLElement,
  sourceRect?: DOMRectEditable,
  targetRect: DOMRectEditable,
  clip: boolean,
  closing?: boolean,
  skipSourceClip?: boolean,
  useFadeMask?: boolean
}): MediaFlightOrigin | undefined {
  if(!sourceRect.width || !sourceRect.height || !targetRect.width || !targetRect.height) {
    return;
  }

  let overflowElement: HTMLElement | undefined;
  let edges: MediaFlightOrigin['edges'];
  let fade: MediaFlightOrigin['fade'];
  if(!skipSourceClip) {
    const sourceClip = getMediaSourceClip(sourceElement, sourceRect);
    overflowElement = sourceClip.overflowElement;
    if(closing && overflowElement && !sourceClip.canCloseInto) {
      return;
    }

    if(!closing && overflowElement && !sourceClip.visibleRect) {
      return;
    }

    fade = useFadeMask ? sourceClip.fade : undefined;
    edges = sourceClip.insets ? (fade ? {...sourceClip.insets, top: 0} : sourceClip.insets) : undefined;
  }

  const x = centerX(sourceRect) - centerX(targetRect);
  const y = centerY(sourceRect) - centerY(targetRect);
  if(!clip) {
    return {
      x,
      y,
      scale: Math.min(sourceRect.width / targetRect.width, sourceRect.height / targetRect.height),
      edges,
      fade
    };
  }

  const cover = getCoverCrop(targetRect.width, targetRect.height, sourceRect.width, sourceRect.height);
  const {scale} = cover;
  return {
    x,
    y,
    scale,
    crop: {
      x: cover.x,
      y: cover.y,
      radii: getEffectiveCornerRadii(sourceElement, sourceRect, overflowElement)
      .map((radius) => radius / scale) as [number, number, number, number]
    },
    edges,
    fade
  };
}

export function getMediaFlightStyle(origin?: MediaFlightOrigin, target?: MediaFlightTarget): Record<string, string> {
  const style: Record<string, string> = {};
  if(origin) {
    style[FLIGHT_PROPS.originX] = origin.x + 'px';
    style[FLIGHT_PROPS.originY] = origin.y + 'px';
    style[FLIGHT_PROPS.originScale] = '' + origin.scale;
    const {crop, edges, fade} = origin;
    if(crop) {
      const [tl, tr, br, bl] = crop.radii;
      style[FLIGHT_PROPS.cropX] = crop.x + 'px';
      style[FLIGHT_PROPS.cropY] = crop.y + 'px';
      style[FLIGHT_PROPS.radiusTL] = tl + 'px';
      style[FLIGHT_PROPS.radiusTR] = tr + 'px';
      style[FLIGHT_PROPS.radiusBR] = br + 'px';
      style[FLIGHT_PROPS.radiusBL] = bl + 'px';
    }
    if(edges) {
      style[FLIGHT_PROPS.edgeTop] = edges.top + 'px';
      style[FLIGHT_PROPS.edgeRight] = edges.right + 'px';
      style[FLIGHT_PROPS.edgeBottom] = edges.bottom + 'px';
      style[FLIGHT_PROPS.edgeLeft] = edges.left + 'px';
    }
    if(fade) {
      style[FLIGHT_PROPS.fadeTop] = fade.top + 'px';
      style[FLIGHT_PROPS.fadeSize] = fade.size + 'px';
    }
  }

  if(target) {
    if(target.x) style[FLIGHT_PROPS.targetX] = target.x + 'px';
    if(target.y) style[FLIGHT_PROPS.targetY] = target.y + 'px';
    if(target.scale !== undefined && target.scale !== 1) style[FLIGHT_PROPS.targetScale] = '' + target.scale;
    if(target.originRotation) style[FLIGHT_PROPS.originRot] = target.originRotation + 'deg';
    if(target.targetRotation) style[FLIGHT_PROPS.targetRot] = target.targetRotation + 'deg';
  }

  return style;
}

export function applyMediaFlightStyle(element: HTMLElement, origin?: MediaFlightOrigin, target?: MediaFlightTarget) {
  const next = getMediaFlightStyle(origin, target);
  for(const property of FLIGHT_STYLE_PROPERTIES) {
    const value = next[property];
    if(value !== undefined) {
      element.style.setProperty(property, value);
    } else {
      element.style.removeProperty(property);
    }
  }

  element.classList.toggle('is-faded', !!origin?.fade);
}
