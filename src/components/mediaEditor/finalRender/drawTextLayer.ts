import {MediaEditorContextValue} from '@components/mediaEditor/context';
import {fontInfoMap, getContrastColor} from '@components/mediaEditor/utils';
import {ResizableLayer} from '@components/mediaEditor/types';

export default function drawTextLayer(
  context: MediaEditorContextValue,
  ctx: CanvasRenderingContext2D,
  layer: ResizableLayer,
  densityAware = true
) {
  if(layer.type !== 'text' || !layer.textRenderingInfo || !layer.textInfo) return;

  const {textInfo} = layer;
  const {editorState: {pixelRatio}} = context;

  const renderingInfo = {...layer.textRenderingInfo};
  const scale = layer.scale * (densityAware ? pixelRatio : 1);
  renderingInfo.height *= scale;
  renderingInfo.width *= scale;
  renderingInfo.lines = renderingInfo.lines.map((line) => ({
    ...line,
    height: line.height * scale,
    left: line.left * scale,
    right: line.right * scale
  }));

  if(renderingInfo.path) {
    const newPath = [...renderingInfo.path];
    function multiply(i: number) {
      newPath[i] = (newPath[i] as number) * scale;
    }
    newPath.forEach((part, i) => {
      if(part === 'M' || part === 'L') {
        multiply(i + 1);
        multiply(i + 2);
      } else if(part === 'A') {
        multiply(i + 1);
        multiply(i + 2);
        multiply(i + 6);
        multiply(i + 7);
      }
    });
    renderingInfo.path = newPath;
  }

  ctx.save();
  ctx.translate(layer.position[0], layer.position[1]);
  ctx.rotate(layer.rotation);

  let prevY = -renderingInfo.height / 2;
  const boxLeft = -renderingInfo.width / 2;
  const fontInfo = fontInfoMap[textInfo.font];

  if(textInfo.style === 'background' && renderingInfo.path) {
    ctx.translate(boxLeft, prevY);

    ctx.fillStyle = textInfo.color;
    const path = new Path2D(renderingInfo.path.join(' '));

    ctx.fill(path);
    ctx.translate(-boxLeft, -prevY);
  }

  renderingInfo.lines.forEach((line) => {
    const yOffset = line.height * fontInfo.baseline;
    let xOffset = 0.2 * textInfo.size;
    if(textInfo.style === 'background') xOffset = 0.3 * textInfo.size;

    ctx.font = `${fontInfo.fontWeight} ${textInfo.size}px ${fontInfo.fontFamily}`;

    const x = boxLeft + xOffset + line.left,
      y = prevY + yOffset;

    if(textInfo.style === 'outline') {
      ctx.lineWidth = textInfo.size * 0.15;
      ctx.strokeStyle = textInfo.color;
      ctx.strokeText(line.content, x, y);
      ctx.fillStyle = getContrastColor(textInfo.color);
      ctx.fillText(line.content, x, y);
    } else if(textInfo.style === 'background') {
      ctx.fillStyle = getContrastColor(textInfo.color);
      ctx.fillText(line.content, x, y);
    } else {
      ctx.fillStyle = textInfo.color;
      ctx.fillText(line.content, x, y);
    }
    prevY += line.height;
  });

  ctx.restore();
}
