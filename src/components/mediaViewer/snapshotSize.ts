import {getCoverScale} from '@helpers/canvas/getCoverCrop';

const MAX_DEVICE_PIXEL_RATIO = 2;
const MAX_PIXEL_AREA = 1_500_000;

export default function getMediaViewerSnapshotSize(options: {
  width: number,
  height: number,
  sourceWidth?: number,
  sourceHeight?: number,
  devicePixelRatio?: number
}) {
  const displayWidth = Math.max(1, options.width);
  const displayHeight = Math.max(1, options.height);
  let sourceWidth = displayWidth;
  let sourceHeight = displayHeight;
  if(options.sourceWidth && options.sourceWidth > 0 && options.sourceHeight && options.sourceHeight > 0) {
    sourceWidth = options.sourceWidth;
    sourceHeight = options.sourceHeight;
  }
  const devicePixelRatio = Math.min(Math.max(options.devicePixelRatio || 1, 1), MAX_DEVICE_PIXEL_RATIO);

  const coverScale = getCoverScale(sourceWidth, sourceHeight, displayWidth, displayHeight) * devicePixelRatio;
  const areaScale = Math.sqrt(MAX_PIXEL_AREA / (sourceWidth * sourceHeight));
  const scale = Math.min(1, coverScale, areaScale);

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale))
  };
}
