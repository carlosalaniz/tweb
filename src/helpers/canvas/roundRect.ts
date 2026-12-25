export default function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: {[k in 'tl' | 'tr' | 'br' | 'bl']?: number} | number,
  fill?: boolean,
  stroke?: boolean
) {
  const dpr = ctx.canvas.dpr;
  if(dpr) {
    x *= dpr;
    y *= dpr;
    width *= dpr;
    height *= dpr;
  }

  const scale = dpr || 1;
  const r = typeof(radius) === 'number' ?
    {tl: radius * scale, tr: radius * scale, br: radius * scale, bl: radius * scale} :
    {
      tl: (radius.tl || 0) * scale,
      tr: (radius.tr || 0) * scale,
      br: (radius.br || 0) * scale,
      bl: (radius.bl || 0) * scale
    };

  ctx.beginPath();
  ctx.moveTo(x + r.tl, y);
  ctx.lineTo(x + width - r.tr, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r.tr);
  ctx.lineTo(x + width, y + height - r.br);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r.br, y + height);
  ctx.lineTo(x + r.bl, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r.bl);
  ctx.lineTo(x, y + r.tl);
  ctx.quadraticCurveTo(x, y, x + r.tl, y);
  ctx.closePath();

  if(fill) {
    ctx.fill();
  }

  if(stroke) {
    ctx.stroke();
  }
}
