// Standalone module (zero imports from boot/app chunks) so Electron's /gpu-warm.html helper can import it directly.
import {
  compileSpoilerShaders,
  createSpoilerBuffers,
  drawSpoilerParticles,
  linkSpoilerProgram,
  SHADER_FETCH_TIMEOUT,
  SPOILER_SHADER_URLS
} from '@components/dotRendererProgram';
import {warmGemShaders} from '@components/wallet/visual/gem/warmShaders';
import loseWebGLContext from '@helpers/canvas/loseWebGLContext';
import createSvgElement from '@helpers/dom/createSvgElement';

const noop = () => {};

// Minimal 128x128 baseline 4:2:0 JFIF JPEG (377 B) so Chromium's OOP-R decoder takes the hardware YUV path without network or asset I/O.
const YUV420_JPEG_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAQABAAD/2wBDABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCACAAIADASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/9k=';

// Minimal 160x128 1-frame H.264 Main bt709 MP4 (1.5 KB) — >=128px so Apple VideoToolbox takes the hardware NV12 path.
const NV12_H264_MP4_URL = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAALvbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAACgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAj50cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAACgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAACAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAAoAAAAAAABAAAAAAG2bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAyAAAAAgBVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABYW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASFzdGJsAAAAvXN0c2QAAAAAAAAAAQAAAK1hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAgABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAM2F2Y0MBTUAL/+EAG2dNQAvsoUI2AtQICAUAAAMAAQAAAwAyDxQplgEABWjr48sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAACRUAAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAEAAAIAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAugAAAABAAAAFHN0Y28AAAAAAAAAAQAAAx8AAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAALwbWRhdAAAAq4GBf//qtxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz00IGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj0yNSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAADJliIQAK//+2OfzKevq3hXyfg6qXDqy93CpQNGUM8t0tds9M6jm9KkhnAD6AAjIOZ2Krw==';

// Minimal 64x64 1-frame VP9 WebM with alpha (550 B) for video stickers & custom emoji (4-plane YUVA path).
const VP9A_WEBM_URL = 'data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAH2EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEmTbuMU6uEHFO7a1OsggHg7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEBEAAAAAAAAFlSua9uuAQAAAAAAAFLXgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhAJiWgDglLCBQLqBQJqBAlPAgQFVsIRVuYEBVe6BAewBAAAAAAAAAgAAElTDZ9Rzc9FjwItjxYgAAAAAAAAAAWfInEWjh0VOQ09ERVJEh49MYXZjIGxpYnZweC12cDlnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjA0MDAwMDAwMAAfQ7Z13OeBAKDXoayBAAAAgkmDQgAD8AP2ADgkHBhKAAAwYAAAeTv+Th////9dP///+r45+l0QAHWhpqak7oEBpZ+CSYNCAAPwA/YAOCQcGEoAADBgAABnP///XBLE7swAHFO7a5G7j7OBALeK94EB8YIBf/CBAw==';

type StageSetup = (host: HTMLDivElement, doc: Document, yuvImg?: HTMLImageElement) => (() => void) | void;

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, css: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.style.cssText = css;
  if(text !== undefined) node.textContent = text;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  return createSvgElement(tag, attrs, doc);
}

// Nested promoted child forces the parent into a Viz RenderPass (display-space HardwareImage).
function makeRenderPass(doc: Document, css: string) {
  const box = el(doc, 'div', 'position:absolute;width:36px;height:36px;background:#357;color:#fff;font:12px sans-serif;' + css);
  box.append(el(doc, 'div', 'width:12px;height:12px;background:#953;transform:translateZ(0);will-change:transform'));
  return box;
}

function makeClipBox(doc: Document, x: number, y: number, radius = 12) {
  return el(
    doc,
    'div',
    `position:absolute;left:${x}px;top:${y}px;width:36px;height:36px;border-radius:${radius}px;overflow:hidden;will-change:transform;transform:translateZ(0)`
  );
}

function makeFilledCanvas(
  doc: Document,
  width: number,
  height: number,
  colorSpace: PredefinedColorSpace = 'srgb',
  fill = '#d45',
  alpha = true
) {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {colorSpace, alpha});
  if(ctx) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

function makeCanvas(
  doc: Document,
  css: string,
  colorSpace: PredefinedColorSpace = 'srgb',
  fill = '#d45',
  alpha = true
) {
  const dpr = Math.max(1, Math.round(doc.defaultView?.devicePixelRatio || 1));
  const canvas = makeFilledCanvas(doc, 32 * dpr, 32 * dpr, colorSpace, fill, alpha);
  canvas.style.cssText = 'position:absolute;width:32px;height:32px;' + css;
  return canvas;
}

function drawTintedRect(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
  ctx.fillStyle = '#d45';
  ctx.fillRect(0, 0, 24, 24);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = '#5d4';
  ctx.fillRect(4, 4, 16, 16);
}

function fillShadowedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.5)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#444';
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function forEachWavyCubic(
  cx: number,
  cy: number,
  outerR: number,
  outerCtrlR: number,
  cb: (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => void
) {
  for(let i = 0; i < 64; ++i) {
    const a0 = (i / 64) * Math.PI * 2;
    const a1 = ((i + 0.5) / 64) * Math.PI * 2;
    const a2 = ((i + 1) / 64) * Math.PI * 2;
    const r0 = i % 2 ? 42 : outerR;
    const r1 = i % 2 ? outerCtrlR : 38;
    const r2 = (i + 1) % 2 ? 42 : outerR;
    cb(
      cx + Math.cos(a0 + 0.03) * r0, cy + Math.sin(a0 + 0.03) * r0,
      cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1,
      cx + Math.cos(a2) * r2, cy + Math.sin(a2) * r2
    );
  }
}

function makeSvg(doc: Document, size: number, css: string, shapes: SVGElement[]) {
  const svg = svgEl(doc, 'svg', {width: '' + size, height: '' + size, viewBox: `0 0 ${size} ${size}`});
  svg.style.cssText = css;
  svg.append(...shapes);
  return svg;
}

// Ordered by first-interaction priority (menu -> blurs/shadows -> layers -> media -> MSAA) so
// idle Chrome warming hits the most visible UI first while Electron runs all stages together via warmAllGpuShaders().
const STAGES: StageSetup[] = [
  // 0. Real-viewport menu backdrop blur (clears host opacity/contain so bf50 reads the live viewport backdrop).
  (host, doc) => {
    host.style.opacity = '';
    host.style.contain = '';
    const bf50 = el(doc, 'div', 'position:fixed;inset-block-start:56px;inset-inline-start:20px;width:220px;height:320px;border-radius:10px;background:rgba(33,33,33,.75);backdrop-filter:var(--menu-backdrop-filter,blur(50px));box-shadow:0 0 10px rgba(0,0,0,.15);opacity:0.003;transform-origin:0 0;transform:scale(.85)');
    bf50.append(el(doc, 'div', 'margin:8px;height:24px;color:#fff;font:14px sans-serif', 'M'));

    host.append(bf50);
    return () => {
      bf50.style.opacity = '0.004';
      bf50.style.transform = 'scale3d(1,1,1)';
    };
  },

  // 1. Blurs: clipped/unclipped x1 AnalyticBlur, CSS/Canvas 1D blurs, and R8 alpha/chat-bubble shadows.
  (host, doc) => {
    const bg = el(doc, 'div', 'position:absolute;inset:0;background:linear-gradient(45deg,#c33,#33c)');
    // Separate layer so asymmetric box-shadows below do not promote this tile to 4x MSAA.
    const abLayer = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:86px;height:86px;will-change:transform;transform:translateZ(0)');
    abLayer.append(el(doc, 'div', 'position:absolute;left:6px;top:6px;width:72px;height:72px;border-radius:12px;background:#444;box-shadow:0 4px 12px rgba(0,0,0,.5)'));

    // Canvas2D fillRect with shadowBlur skips Blink's box-shadow interior clipOut -> unclipped AnalyticBlurRenderStep.
    // Canvas2D filter:blur across small..medium radii warms BGRA8 $1DBlur4/$1DBlur8/$1DBlur16 (HardwareImage).
    const abUnclip = el(doc, 'canvas', 'position:absolute;left:94px;top:2px;width:142px;height:86px');
    abUnclip.width = 142;
    abUnclip.height = 86;
    const abCtx = abUnclip.getContext('2d', {colorSpace: 'display-p3'});
    if(abCtx) {
      fillShadowedRect(abCtx, 16, 16, 48, 48);
      for(const [i, r] of [0.8, 1.5, 2.5, 4, 6, 10].entries()) {
        abCtx.save();
        abCtx.filter = `blur(${r}px)`;
        abCtx.fillStyle = '#c53';
        abCtx.fillRect(72 + (i % 3) * 22, 4 + Math.floor(i / 3) * 40, 18, 18);
        abCtx.restore();
      }
    }

    const bf12 = el(doc, 'div', 'position:absolute;left:78px;top:92px;width:34px;height:34px;border-radius:8px;background:rgba(255,255,255,.15);backdrop-filter:var(--blur-off,blur(12px))');
    const bf4 = el(doc, 'div', 'position:absolute;left:116px;top:92px;width:34px;height:34px;border-radius:8px;background:rgba(255,255,255,.15);backdrop-filter:var(--blur-off,blur(4px))');
    // Two isolated promoted x1 layers (no complex elliptical rrects or convex SVGs that promote to 4x MSAA),
    // each with an INNER non-promoted rounded clip so Blink emits a Skia clipRRect (AnalyticClip) around
    // small concave RasterPathAtlas shapes and blurred bubble shadows -> BGRA8 x1 CoverageMask + AnalyticClip.
    const x1CovPathLayer = el(doc, 'div', 'position:absolute;left:156px;top:92px;width:38px;height:36px;background:#333;will-change:transform;transform:translateZ(0)');
    const x1CovPathClip = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:34px;height:32px;border-radius:12px;overflow:hidden;background:#333');
    x1CovPathClip.append(makeSvg(doc, 16, 'position:absolute;left:-2px;top:-2px', [
      svgEl(doc, 'path', {d: 'M2,8 L6,12 L14,3 L12,1 L6,8 L4,6 Z', fill: 'rgba(255,200,0,.7)'})
    ]));
    x1CovPathLayer.append(x1CovPathClip);

    const x1CovShadowLayer = el(doc, 'div', 'position:absolute;left:198px;top:92px;width:38px;height:36px;background:#333;will-change:transform;transform:translateZ(0)');
    const x1CovShadowClip = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:34px;height:32px;border-radius:12px;overflow:hidden;background:#333');
    x1CovShadowClip.append(el(doc, 'div', 'position:absolute;left:-2px;top:2px;width:28px;height:20px;border-radius:12px 12px 12px 0;background:#777;box-shadow:0 1px 3px rgba(16,35,47,.6)'));
    x1CovShadowLayer.append(x1CovShadowClip);
    // Small CSS filter blurs at DPR=2 warm BGRA8 $1DBlur4/$1DBlur8[ImageShaderClamp] (used by blur transitions and popups).
    const blur4Clamp = el(doc, 'div', 'position:absolute;left:2px;top:92px;width:35px;height:35px;background:#c53;filter:blur(0.4px)');
    const blur8Clamp = el(doc, 'div', 'position:absolute;left:40px;top:92px;width:35px;height:35px;background:#c53;filter:blur(0.8px)');
    // Wide (>128px CSS -> >256px device) chat-bubble shadow exceeds small-atlas size, warming R8 $1DBlur8[HardwareImage]
    // and multi-level R8 pyramid downsampling (R8 Image(0)+PreAlpha Src) on large shadows.
    const bubbleShadow = el(doc, 'div', 'position:absolute;left:4px;top:194px;width:160px;height:36px;border-radius:12px 12px 12px 0;background:#777;box-shadow:0 1px 2px rgba(16,35,47,.3), 0 8px 36px rgba(0,0,0,.5)');
    // Large CSS blur (>=24px) triggers 2x pyramid downsample -> BGRA8 $1DBlur16[HardwareImage] + Image(0)+PreAlpha Src.
    const blur28 = el(doc, 'div', 'position:absolute;left:172px;top:194px;width:56px;height:36px;background:#c53;filter:blur(28px)');

    // Small + medium + rotated asymmetric box-shadows and SVG drop-shadows warm R8 $1DBlur8/$1DBlur16 + PerEdgeAAQuad DstIn.
    const r8Clip = el(doc, 'div', 'position:absolute;left:2px;top:132px;width:234px;height:58px;border-radius:14px;overflow:hidden;background:#333');
    r8Clip.append(
      el(doc, 'div', 'position:absolute;left:6px;top:6px;width:24px;height:24px;border-radius:50% 20% 40% 10%;background:#777;box-shadow:0 1px 2px rgba(0,0,0,.6), 0 1px 4px rgba(0,0,0,.5), 0 2px 10px rgba(0,0,0,.5), 0 4px 18px 2px rgba(0,0,0,.5)'),
      el(doc, 'div', 'position:absolute;left:44px;top:6px;width:24px;height:24px;border-radius:50% 20% 40% 10%;background:#777;transform:rotate(3deg);box-shadow:0 1px 3px rgba(0,0,0,.6), 0 3px 12px rgba(0,0,0,.5)'),
      el(doc, 'div', 'position:absolute;left:84px;top:6px;width:30px;height:24px;background:#953;filter:blur(2px)'),
      el(doc, 'div', 'position:absolute;left:124px;top:6px;width:30px;height:24px;background:#953;filter:blur(8px);transform:scale(1.1)'),
      makeSvg(doc, 40, 'position:absolute;left:168px;top:6px;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.7)) drop-shadow(0 2px 5px rgba(0,0,0,.5)) drop-shadow(0 4px 14px rgba(0,0,0,.5)) drop-shadow(0 8px 32px rgba(0,0,0,.5))', [
        svgEl(doc, 'path', {d: 'M4,4 L36,4 L20,36 Z M14,12 L26,12 L20,22 Z', fill: '#fff', 'fill-rule': 'evenodd'}),
        svgEl(doc, 'path', {d: 'M4,20 C10,5 30,35 36,20', stroke: '#0f0', 'stroke-width': '3', fill: 'none'})
      ])
    );
    host.append(bg, abLayer, abUnclip, blur4Clamp, blur8Clamp, bf12, bf4, x1CovPathLayer, x1CovShadowLayer, r8Clip, bubbleShadow, blur28);
  },

  // 2. Promoted layers: opacity blends, subpixel transforms, rounded clips & bilinear clamps.
  (host, doc) => {
    const bg = el(doc, 'div', 'position:absolute;inset:0;background:#222');
    const bgOver = el(doc, 'div', 'position:absolute;inset:0;background:rgba(40,80,120,.5)');
    const solidSub = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:24px;height:24px;background:rgba(200,50,50,.6);transform:translate3d(.5px,.5px,0) rotate(2deg);will-change:transform');

    const rpAlphaSub = makeRenderPass(doc, 'left:30px;top:2px;opacity:.5;transform:translate3d(.5px,.5px,0) rotate(2deg)');
    const rpRR = makeClipBox(doc, 70, 2);
    rpRR.append(makeRenderPass(doc, 'left:0;top:0;opacity:.5'));

    // Separate non-overlapping clips so Viz's occlusion culler never drops underlying layers.
    const clipRPAlpha = makeClipBox(doc, 110, 2);
    clipRPAlpha.append(makeRenderPass(doc, 'left:-4px;top:-4px;opacity:.5'));
    const clipRPRot = makeClipBox(doc, 2, 160);
    clipRPRot.append(makeRenderPass(doc, 'left:-4px;top:-4px;transform:translate3d(.5px,.5px,0) rotate(2deg)'));
    const clipRPAlphaRot = makeClipBox(doc, 42, 160);
    clipRPAlphaRot.append(makeRenderPass(doc, 'left:-4px;top:-4px;opacity:.5;transform:translate3d(.5px,.5px,0) rotate(2deg)'));
    const clipP3Rot = makeClipBox(doc, 82, 160);
    clipP3Rot.append(makeCanvas(doc, 'left:-4px;top:-4px;transform:translate3d(.5px,.5px,0) rotate(2deg);will-change:transform', 'display-p3', 'rgba(200,80,60,.8)'));
    const clipP3AlphaRot = makeClipBox(doc, 122, 160);
    clipP3AlphaRot.append(makeCanvas(doc, 'left:-4px;top:-4px;opacity:.5;transform:translate3d(.5px,.5px,0) rotate(2deg);will-change:transform,opacity', 'display-p3', 'rgba(200,80,60,.8)'));
    // 1:1 display-p3 canvases warm opaque-alpha=1 HardwareImage AnalyticRRect and partial-coverage AnalyticClip.
    const p3RR = makeCanvas(doc, 'left:2px;top:84px;border-radius:12px;will-change:transform', 'display-p3', 'rgba(200,80,60,.85)');
    const clipP3Axis = makeClipBox(doc, 42, 84);
    // Partial coverage (left edge inside clip, right edge crossing corner) prevents Viz folding into AnalyticRRect.
    clipP3Axis.append(makeCanvas(doc, 'left:8px;top:-4px;width:34px;height:44px;will-change:transform', 'display-p3', 'rgba(200,80,60,.85)'));

    const clipTileOpaque = makeClipBox(doc, 2, 42, 14);
    clipTileOpaque.append(el(doc, 'div', 'position:absolute;left:0;top:0;width:36px;height:36px;background:#666;color:#fff;font:12px sans-serif;will-change:transform;transform:translateZ(0)', 'CC'));
    const clipTileRR = makeClipBox(doc, 42, 42, 14);
    clipTileRR.append(el(doc, 'div', 'position:absolute;left:0;top:0;width:36px;height:36px;background:#555;color:#fff;font:12px sans-serif;opacity:.5;will-change:transform,opacity;transform:translateZ(0)', 'BB'));
    // 28x28 non-bucket-aligned tiles (center-origin scale(.95) -> fractional edges + ImageShaderClamp) placed at (-4,-4)
    // inside a 48x48 rounded clip keep their bottom-right edges strictly inside so Viz cannot fold them into AnalyticRRect.
    const makeSubClip = (x: number, y: number, promoted: boolean, alpha: boolean) => {
      const box = el(
        doc,
        'div',
        `position:absolute;left:${x}px;top:${y}px;width:48px;height:48px;border-radius:14px;overflow:hidden` +
          (promoted ? ';will-change:transform;transform:translateZ(0)' : '')
      );
      const child = el(
        doc,
        'div',
        'position:absolute;left:-4px;top:-4px;width:28px;height:28px;background:#444;color:#fff;font:12px sans-serif;' +
          (alpha ? 'opacity:.5;will-change:transform,opacity;' : 'will-change:transform;') +
          'transform:translate3d(.5px,.5px,0) scale(.95)',
        alpha ? 'AA' : 'DD'
      );
      box.append(child);
      return {box, child};
    };
    const subClip1 = makeSubClip(82, 42, false, true);
    const tileSubClip = subClip1.child;
    const subClip2 = makeSubClip(134, 42, false, false);
    const subClip3 = makeSubClip(186, 42, true, true);
    const subClip4 = makeSubClip(122, 96, true, false);

    // Downscaled (48x48 backing -> 36x36 CSS) display-p3 canvases partially crossing a rounded clip warm the TextureDrawQuad path too.
    const makeScaledCanvasClip = (x: number, y: number, alpha: boolean) => {
      const box = el(doc, 'div', `position:absolute;left:${x}px;top:${y}px;width:48px;height:48px;border-radius:14px;overflow:hidden`);
      const cv = makeFilledCanvas(doc, 48, 48, 'display-p3', 'rgba(200,80,60,.85)');
      cv.style.cssText = 'position:absolute;left:-4px;top:-4px;width:36px;height:36px;transform:translate3d(.5px,.5px,0) rotate(2deg);' +
        (alpha ? 'opacity:.5;will-change:transform,opacity' : 'will-change:transform');
      box.append(cv);
      return box;
    };
    const subCanvasClipAlpha = makeScaledCanvasClip(174, 96, true);
    const subCanvasClipOpaque = makeScaledCanvasClip(174, 150, false);

    // 40px * scale(0.9) = integer 36px forces bilinear ImageShaderClamp on CoverBounds instead of nearest HardwareImage.
    const tileClampSrc = el(doc, 'div', 'position:absolute;left:152px;top:2px;width:40px;height:40px;background:#456;color:#fff;font:12px sans-serif;transform-origin:0 0;transform:scale(.9);will-change:transform', 'SS');
    const tileClampAlpha = el(doc, 'div', 'position:absolute;left:194px;top:2px;width:40px;height:40px;background:#567;color:#fff;font:12px sans-serif;opacity:.5;transform-origin:0 0;transform:scale(.9);will-change:transform,opacity', 'AA');
    // Scaled 30px * 0.8 = 24px (48px device) tiles clipped by a rounded pill inside a child RenderPass warm
    // CoverBounds + ImageShaderClamp(0)+PreAlpha SrcOver AnalyticClip (sticker/emoji category bar & theme strip).
    const rpClampClip = el(doc, 'div', 'position:absolute;left:2px;top:200px;width:144px;height:36px;background:#222;filter:brightness(99%)');
    const pillClamp = el(doc, 'div', 'position:absolute;left:4px;top:3px;width:136px;height:30px;border-radius:15px;overflow:hidden;display:flex;align-items:center');
    for(let i = 0; i < 4; ++i) {
      pillClamp.append(el(doc, 'div', 'width:30px;height:30px;background:rgba(160,120,60,.85);transform:scale(.8);will-change:transform'));
    }
    rpClampClip.append(pillClamp);
    const tileSubUnclip = el(doc, 'div', 'position:absolute;left:82px;top:96px;width:28px;height:28px;background:#444;color:#fff;font:12px sans-serif;opacity:.5;will-change:transform,opacity;transform:translate3d(.5px,.5px,0) scale(.95)', 'UU');

    host.append(
      bg, bgOver, solidSub, rpAlphaSub, rpRR,
      clipRPAlpha, clipRPRot, clipRPAlphaRot, clipP3Rot, clipP3AlphaRot, p3RR, clipP3Axis,
      clipTileOpaque, clipTileRR, subClip1.box, subClip2.box, subClip3.box, subClip4.box,
      subCanvasClipAlpha, subCanvasClipOpaque, tileClampSrc, tileClampAlpha,
      rpClampClip, tileSubUnclip
    );
    return () => {
      rpAlphaSub.style.opacity = '0.7';
      tileSubClip.style.opacity = '0.7';
    };
  },

  // 3. Brightness filter, blend modes (overlay, soft-light) & luma/alpha masks.
  (host, doc) => {
    const bg = el(doc, 'div', 'position:absolute;inset:0;background:#222');
    const filterPlain = makeRenderPass(doc, 'left:2px;top:42px;background:rgba(51,85,119,.9);filter:brightness(80%)');
    const filterRR = makeClipBox(doc, 42, 42);
    filterRR.append(makeRenderPass(doc, 'left:0;top:0;filter:brightness(80%)'));
    const filterSub = makeRenderPass(doc, 'left:82px;top:42px;transform:translate3d(.5px,.5px,0) rotate(2deg);filter:brightness(80%)');
    const filterClip = el(doc, 'div', 'position:absolute;left:120px;top:42px;width:36px;height:36px;border-radius:12px;overflow:hidden');
    filterClip.append(makeRenderPass(doc, 'left:-4px;top:-4px;filter:brightness(80%)'));

    const overlay = makeRenderPass(doc, 'left:2px;top:84px;mix-blend-mode:overlay');
    const overlayAlpha = makeRenderPass(doc, 'left:160px;top:42px;opacity:.5;mix-blend-mode:overlay');
    const softLight = makeRenderPass(doc, 'left:42px;top:84px;opacity:.5;mix-blend-mode:soft-light');
    const lumaMask = el(doc, 'div', 'position:absolute;left:82px;top:84px;width:28px;height:28px;background:#f80;mask-image:linear-gradient(#fff,#000);mask-mode:luminance');
    const alphaMask = makeRenderPass(doc, 'left:114px;top:84px;-webkit-mask-image:linear-gradient(#000,transparent)');
    const alphaMaskInt = makeRenderPass(doc, 'left:200px;top:42px;width:40px;height:40px;transform-origin:0 0;transform:scale(.9);-webkit-mask-image:linear-gradient(#000,transparent)');
    const alphaMaskScale = makeRenderPass(doc, 'left:160px;top:84px;transform:translate3d(.5px,.5px,0) scale(.95) rotate(2deg);-webkit-mask-image:linear-gradient(#000,transparent)');
    // 64px -> 128px at DPR=2 matches Skia's exact bucket so the rotated mask uses HardwareImage instead of ImageShaderClamp.
    const alphaMaskExact = makeRenderPass(doc, 'left:170px;top:170px;width:64px;height:64px;transform:translate3d(.5px,.5px,0) scale(.95) rotate(2deg);-webkit-mask-image:linear-gradient(#000,transparent)');

    const solidClipSrc = makeClipBox(doc, 200, 84);
    solidClipSrc.append(el(doc, 'div', 'position:absolute;left:0;top:0;width:36px;height:18px;background:#555'));

    // Rounded, clipped and sRGB soft-light overlays (chat background patterns inside bubbles/containers).
    const softLightRR = makeCanvas(doc, 'left:2px;top:128px;border-radius:10px;opacity:.5;mix-blend-mode:soft-light;will-change:transform,opacity', 'display-p3');
    const softLightRP = makeRenderPass(doc, 'left:40px;top:128px;border-radius:10px;opacity:.5;mix-blend-mode:soft-light');
    const softLightClip = el(doc, 'div', 'position:absolute;left:82px;top:128px;width:36px;height:36px;border-radius:12px;overflow:hidden');
    softLightClip.append(makeCanvas(doc, 'left:-4px;top:-4px;width:44px;height:44px;opacity:.5;mix-blend-mode:soft-light;will-change:transform,opacity', 'display-p3'));
    const softLightRPClip = el(doc, 'div', 'position:absolute;left:122px;top:128px;width:36px;height:36px;border-radius:12px;overflow:hidden');
    softLightRPClip.append(makeRenderPass(doc, 'left:-4px;top:-4px;opacity:.5;mix-blend-mode:soft-light'));
    const softLightSrgb = makeCanvas(doc, 'left:2px;top:170px;opacity:.5;mix-blend-mode:soft-light;will-change:transform,opacity', 'srgb');

    host.append(
      bg, filterPlain, filterRR, filterSub, filterClip, overlay, overlayAlpha, softLight,
      lumaMask, alphaMask, alphaMaskInt, alphaMaskScale, alphaMaskExact, solidClipSrc,
      softLightRR, softLightRP, softLightClip, softLightRPClip, softLightSrgb
    );
    return () => {
      filterSub.style.transform = 'translate3d(1.5px,.5px,0) rotate(3deg)';
    };
  },

  // 4. Canvas2D & OffscreenCanvas composite modes (soft-light, source-atop, dst-in/out, inverted pattern).
  (host, doc) => {
    const dstCanvas = el(doc, 'canvas', 'position:absolute;left:2px;top:2px;width:96px;height:72px');
    dstCanvas.width = 96;
    dstCanvas.height = 72;
    const dstCtx = dstCanvas.getContext('2d', {colorSpace: 'display-p3'});
    const srcCanvas = doc.createElement('canvas');
    srcCanvas.width = 24;
    srcCanvas.height = 24;
    srcCanvas.getContext('2d', {colorSpace: 'display-p3'})?.fillRect(0, 0, 24, 24);
    const srgbCanvas = el(doc, 'canvas', 'position:absolute;left:102px;top:2px;width:24px;height:24px');
    srgbCanvas.width = 24;
    srgbCanvas.height = 24;
    const srgbCtx = srgbCanvas.getContext('2d', {colorSpace: 'srgb'});
    if(srgbCtx) drawTintedRect(srgbCtx);
    // Dedicated display-p3 copy target warms BGRA8 x1 CoverBounds + HardwareImage+sRGB Src without clobbering dstCanvas.
    const p3CopyCanvas = el(doc, 'canvas', 'position:absolute;left:132px;top:2px;width:24px;height:24px');
    p3CopyCanvas.width = 24;
    p3CopyCanvas.height = 24;
    const p3CopyCtx = p3CopyCanvas.getContext('2d', {colorSpace: 'display-p3'});
    if(p3CopyCtx) {
      p3CopyCtx.globalCompositeOperation = 'copy';
      p3CopyCtx.drawImage(srgbCanvas, 0, 0);
    }
    if(dstCtx) {
      dstCtx.fillStyle = '#fff';
      dstCtx.fillRect(0, 0, 96, 72);
      dstCtx.save();
      dstCtx.globalCompositeOperation = 'soft-light';
      dstCtx.fillStyle = '#aaa';
      dstCtx.fillRect(2, 2, 20, 20);
      dstCtx.globalCompositeOperation = 'source-atop';
      dstCtx.fillStyle = '#f80';
      dstCtx.fillRect(26, 2, 20, 20);
      dstCtx.restore();
      // OffscreenCanvas uses RGBA8 on macOS Metal (HTMLCanvasElement uses BGRA8), warming tinted-sticker Src/SrcATop/SrcOver.
      if(typeof(OffscreenCanvas) !== 'undefined') {
        const off = new OffscreenCanvas(24, 24);
        const offCtx = off.getContext('2d');
        const offSrc = new OffscreenCanvas(16, 16);
        const offSrcCtx = offSrc.getContext('2d');
        if(offSrcCtx) {
          offSrcCtx.fillStyle = '#28c';
          offSrcCtx.fillRect(0, 0, 16, 16);
          offSrcCtx.fillStyle = 'rgba(255,200,0,.5)';
          offSrcCtx.fillRect(2, 2, 12, 12);
        }
        if(offCtx) {
          drawTintedRect(offCtx);
          dstCtx.drawImage(off, 48, 0);
          offCtx.globalCompositeOperation = 'copy';
          offCtx.drawImage(offSrc, 0, 0);
          dstCtx.drawImage(off, 48, 24);
          offCtx.globalCompositeOperation = 'source-over';
          offCtx.drawImage(offSrc, 6, 6);
          dstCtx.drawImage(off, 24, 48);
        }
      }
      // Keep dstCanvas x1 (no roundRect clip here; Stage 3 DOM warms SoftLight AnalyticClip) so DstOut stays on BGRA8 x1.
      dstCtx.save();
      dstCtx.globalAlpha = 0.4;
      dstCtx.globalCompositeOperation = 'soft-light';
      dstCtx.filter = 'invert(1)';
      dstCtx.drawImage(srcCanvas, 0, 0);
      dstCtx.restore();
      dstCtx.save();
      dstCtx.globalAlpha = 0.5;
      dstCtx.globalCompositeOperation = 'soft-light';
      dstCtx.drawImage(srgbCanvas, 72, 2, 22, 22);
      dstCtx.restore();
      // Unclipped rotated sRGB canvas with alpha warms promoted sticker/media fade without AnalyticClip.
      dstCtx.save();
      dstCtx.globalAlpha = 0.5;
      dstCtx.translate(46, 32);
      dstCtx.rotate(0.05);
      dstCtx.drawImage(srgbCanvas, -12, -12, 24, 24);
      dstCtx.restore();
      dstCtx.globalCompositeOperation = 'destination-out';
      dstCtx.drawImage(srcCanvas, 0, 48);
      dstCtx.globalCompositeOperation = 'destination-in';
      dstCtx.drawImage(srcCanvas, 0, 24);
    }

    host.append(dstCanvas, srgbCanvas, p3CopyCanvas);
  },

  // 5. Display-P3 sRGB gamut conversions & hardware YUV JPEG (strictly non-overlapping to prevent Viz occlusion culling).
  (host, doc, yuvImg) => {
    const bg = el(doc, 'div', 'position:absolute;inset:0;background:#222');
    const clipSrgbSub = makeClipBox(doc, 116, 2);
    const srgbSubClip = makeCanvas(doc, 'left:-4px;top:-4px;opacity:.5;transform:translate3d(.5px,.5px,0) rotate(2deg);will-change:transform,opacity');
    clipSrgbSub.append(srgbSubClip);
    const clipSrgbCovAlpha = makeClipBox(doc, 158, 2);
    clipSrgbCovAlpha.append(makeCanvas(doc, 'left:8px;top:-4px;width:34px;height:44px;opacity:.5;will-change:transform,opacity'));
    const clipSrgbCovOpaque = makeClipBox(doc, 200, 2);
    // Partial coverage keeps one edge inside the rounded clip -> CoverBounds + HardwareImage+sRGB SrcOver AnalyticClip.
    clipSrgbCovOpaque.append(makeCanvas(doc, 'left:8px;top:-4px;width:34px;height:44px;will-change:transform'));

    const imgs: HTMLElement[] = [];
    if(yuvImg) {
      const makeYuvImg = (css: string) => {
        const img = el(doc, 'img', 'position:absolute;width:56px;height:56px;' + css);
        img.src = YUV420_JPEG_URL;
        return img;
      };
      // Rotated 36x36 YUV crossing the top-left rounded corner keeps bottom-right edges inside -> PerEdgeAAQuad + AnalyticClip.
      const yuvClip = el(doc, 'div', 'position:absolute;left:142px;top:156px;width:44px;height:44px;border-radius:12px;overflow:hidden');
      const yuvRot = el(doc, 'img', 'position:absolute;left:-2px;top:-2px;width:36px;height:36px;transform:rotate(4deg)');
      yuvRot.src = YUV420_JPEG_URL;
      yuvClip.append(yuvRot);
      const yuvRRClip = el(doc, 'div', 'position:absolute;left:192px;top:156px;width:44px;height:44px;border-radius:12px;overflow:hidden');
      const yuvRR = el(doc, 'img', 'position:absolute;left:-4px;top:-4px;width:40px;height:40px;border-radius:10px');
      yuvRR.src = YUV420_JPEG_URL;
      yuvRRClip.append(yuvRR);
      // Cropped object-fit:cover + promoted layer + CSS background-image warm HWYUVImageNoSwizzle SrcOver on BGRA8 x1.
      const yuvCover = el(doc, 'img', 'position:absolute;left:42px;top:44px;width:50px;height:36px;object-fit:cover');
      yuvCover.src = YUV420_JPEG_URL;
      const yuvPromoted = el(doc, 'img', 'position:absolute;left:96px;top:44px;width:44px;height:36px;will-change:transform;transform:translateZ(0)');
      yuvPromoted.src = YUV420_JPEG_URL;
      const yuvCssBg = el(doc, 'div', `position:absolute;left:144px;top:44px;width:40px;height:36px;background:url("${YUV420_JPEG_URL}") 0 0/40px 36px no-repeat`);
      imgs.push(
        makeYuvImg('left:66px;top:156px;transform:translate3d(.5px,.5px,0) scale(.95);will-change:transform'),
        makeYuvImg('left:2px;top:86px'),
        makeYuvImg('left:62px;top:86px;border-radius:10px'),
        makeYuvImg('left:122px;top:86px;opacity:.5;will-change:transform,opacity'),
        makeYuvImg('left:2px;top:156px;border-radius:10px;opacity:.5'),
        yuvClip,
        yuvRRClip,
        yuvCover,
        yuvPromoted,
        yuvCssBg
      );
    }

    // Hardware VideoToolbox NV12 <video> & VP9A WebM warm HWYUVImage (plain Src, scissored AnalyticClip, round, sRGB canvas).
    const makeWarmVideo = (src: string, css: string) => {
      const v = el(doc, 'video', 'position:absolute;' + css);
      v.muted = true;
      v.playsInline = true;
      v.loop = true;
      v.preload = 'auto';
      v.src = src;
      return v;
    };
    const nvPlain = makeWarmVideo(NV12_H264_MP4_URL, 'left:188px;top:44px;width:48px;height:36px');
    const nvClipOuter = el(doc, 'div', 'position:absolute;left:188px;top:86px;width:48px;height:44px;border-radius:14px;overflow:hidden;background:#222');
    const nvClipInner = el(doc, 'div', 'position:absolute;left:0;top:10px;width:48px;height:34px;overflow:hidden');
    const nvClipVid = makeWarmVideo(NV12_H264_MP4_URL, 'left:-8px;top:-8px;width:64px;height:64px');
    nvClipInner.append(nvClipVid);
    nvClipOuter.append(nvClipInner);
    const nvRoundOuter = el(doc, 'div', 'position:absolute;left:188px;top:134px;width:48px;height:18px;border-radius:50%;overflow:hidden;background:#222');
    nvRoundOuter.append(makeWarmVideo(NV12_H264_MP4_URL, 'left:-4px;top:-4px;width:56px;height:26px;object-fit:cover'));
    const vp9Plain = makeWarmVideo(VP9A_WEBM_URL, 'left:2px;top:214px;width:24px;height:24px');
    const vp9ClipOuter = el(doc, 'div', 'position:absolute;left:30px;top:214px;width:32px;height:24px;border-radius:10px;overflow:hidden;background:#222');
    const vp9ClipInner = el(doc, 'div', 'position:absolute;left:0;top:6px;width:32px;height:18px;overflow:hidden');
    vp9ClipInner.append(makeWarmVideo(VP9A_WEBM_URL, 'left:-4px;top:-4px;width:40px;height:32px'));
    vp9ClipOuter.append(vp9ClipInner);
    const vp9Fade = makeWarmVideo(VP9A_WEBM_URL, 'left:66px;top:214px;width:24px;height:24px;opacity:.5');
    const nvSrgbCanvas = el(doc, 'canvas', 'position:absolute;left:94px;top:214px;width:24px;height:24px');
    nvSrgbCanvas.width = 64;
    nvSrgbCanvas.height = 64;
    const nvP3Canvas = el(doc, 'canvas', 'position:absolute;left:122px;top:214px;width:24px;height:24px');
    nvP3Canvas.width = 64;
    nvP3Canvas.height = 64;

    host.append(
      bg,
      makeCanvas(doc, 'left:2px;top:2px;will-change:transform', 'srgb', '#d45', false),
      makeCanvas(doc, 'left:40px;top:2px;border-radius:10px;will-change:transform'),
      makeCanvas(doc, 'left:78px;top:2px;border-radius:10px;opacity:.5;will-change:transform,opacity'),
      makeCanvas(doc, 'left:2px;top:44px;opacity:.5;transform:translate3d(.5px,.5px,0) rotate(2deg);will-change:transform,opacity'),
      clipSrgbSub, clipSrgbCovAlpha, clipSrgbCovOpaque,
      nvPlain, nvClipOuter, nvRoundOuter, vp9Plain, vp9ClipOuter, vp9Fade, nvSrgbCanvas, nvP3Canvas, ...imgs
    );
    return () => {
      srgbSubClip.style.opacity = '0.7';
      if(imgs[0]) imgs[0].style.transform = 'translate3d(1.5px,.5px,0) scale(.92)';
      // Copy-blitting decoded NV12 & VP9A videos + 1px readback flushes HWYUVImage+PreAlpha Src on both 2-plane and 4-plane paths.
      for(const [cv, cs] of [[nvSrgbCanvas, 'srgb'], [nvP3Canvas, 'display-p3']] as const) {
        const ctx = cv.getContext('2d', {colorSpace: cs});
        if(!ctx) continue;
        ctx.globalCompositeOperation = 'copy';
        for(const v of [vp9Plain, nvPlain]) {
          if(v.videoWidth > 0) {
            try {
              ctx.drawImage(v, 0, 0, 64, 64);
              ctx.getImageData(0, 0, 1, 1);
            } catch{}
          }
        }
      }
    };
  },

  // 6. Gradients, patterns, axis-aligned + rotated YUV on Canvas2D, and x1 clipped text/color emoji.
  (host, doc, yuvImg) => {
    // Canvas2D on display-p3 over opaque fill prevents SrcOver -> Src folding on >8-stop gradient, pattern, and YUV draws.
    const cvP3 = el(doc, 'canvas', 'position:absolute;left:120px;top:2px;width:116px;height:80px');
    cvP3.width = 116;
    cvP3.height = 80;
    const p3Ctx = cvP3.getContext('2d', {colorSpace: 'display-p3'});
    const patSrc = makeFilledCanvas(doc, 16, 16, 'display-p3', 'rgba(200,80,60,.8)');
    if(p3Ctx) {
      p3Ctx.fillStyle = '#222';
      p3Ctx.fillRect(0, 0, 116, 80);
      const lgBuf = p3Ctx.createLinearGradient(2, 2, 40, 2);
      for(let i = 0; i < 12; ++i) lgBuf.addColorStop(i / 11, `rgba(${(i * 40) % 255},${(i * 70) % 255},200,.6)`);
      p3Ctx.fillStyle = lgBuf;
      p3Ctx.fillRect(2, 2, 38, 22);
      const pat = p3Ctx.createPattern(patSrc, 'repeat');
      if(pat) {
        p3Ctx.fillStyle = pat;
        p3Ctx.fillRect(44, 2, 32, 22);
      }
      // Following a gradient fill with a no-repeat CanvasPattern warms BGRA8 x1 Image(0)+PreAlpha+Dither SrcOver.
      const patNoRep = p3Ctx.createPattern(patSrc, 'no-repeat');
      if(patNoRep) {
        p3Ctx.fillStyle = patNoRep;
        p3Ctx.fillRect(80, 2, 24, 22);
      }
      if(yuvImg) {
        // Keep yuvImg on the planar YUV path (no createPattern, which converts the decoded cache entry to RGBA).
        p3Ctx.drawImage(yuvImg, 2, 28, 32, 24);
        p3Ctx.drawImage(yuvImg, 8, 8, 96, 96, 80, 28, 32, 24);
        p3Ctx.save();
        p3Ctx.globalAlpha = 0.5;
        p3Ctx.drawImage(yuvImg, 2, 54, 32, 24);
        p3Ctx.restore();
        p3Ctx.save();
        p3Ctx.translate(58, 52);
        p3Ctx.rotate(0.05);
        p3Ctx.drawImage(yuvImg, -16, -16, 32, 32);
        p3Ctx.restore();
      }
    }

    const gradBg = el(doc, 'div', 'position:absolute;left:2px;top:84px;width:234px;height:38px;background:#222');
    // Interpolating in display-p3 compiles RadialGradient4+PreAlpha without sRGB gamut conversion.
    const rgP3 = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:32px;height:32px;border-radius:10px;background:radial-gradient(in display-p3,color(display-p3 1 1 1 / .5),color(display-p3 0 0 0 / .5))');
    const lg4 = el(doc, 'div', 'position:absolute;left:38px;top:2px;width:32px;height:32px;border-radius:10px;background:linear-gradient(90deg,rgba(255,0,0,.6),rgba(0,255,0,.6),rgba(0,0,255,.6))');
    const lg4Alpha = el(doc, 'div', 'position:absolute;left:74px;top:2px;width:32px;height:32px;opacity:.5;background:linear-gradient(90deg,#f00,#0f0,#00f)');
    const lg8 = el(doc, 'div', 'position:absolute;left:110px;top:2px;width:32px;height:32px;border-radius:8px;background:linear-gradient(90deg,rgba(255,0,0,.6) 0%,rgba(255,128,0,.6) 20%,rgba(255,255,0,.6) 40%,rgba(0,255,0,.6) 60%,rgba(0,0,255,.6) 80%,rgba(255,0,255,.6) 100%)');
    const lgBufCss = el(doc, 'div', 'position:absolute;left:146px;top:2px;width:32px;height:32px;background:linear-gradient(90deg,rgba(255,0,0,.5) 0%,#f80 9%,#ff0 18%,#8f0 27%,#0f0 36%,#0f8 45%,#0ff 54%,#08f 63%,#00f 72%,#80f 81%,#f0f 90%,rgba(255,255,255,.5) 100%)');
    const lgBufOpaque = el(doc, 'div', 'position:absolute;left:182px;top:2px;width:32px;height:32px;background:linear-gradient(90deg,#f00 0%,#f80 9%,#ff0 18%,#8f0 27%,#0f0 36%,#0f8 45%,#0ff 54%,#08f 63%,#00f 72%,#80f 81%,#f0f 90%,#fff 100%)');
    gradBg.append(rgP3, lg4, lg4Alpha, lg8, lgBufCss, lgBufOpaque);

    const txtClip = el(doc, 'div', 'position:absolute;left:2px;top:126px;width:44px;height:36px;border-radius:14px;overflow:hidden;background:#333;color:#fff;font:bold 22px sans-serif;line-height:1');
    txtClip.append(el(doc, 'div', 'position:absolute;left:-4px;top:-4px;white-space:nowrap', 'M\u{1F600}M'));
    const txtPlain = el(doc, 'div', 'position:absolute;left:50px;top:126px;width:44px;height:36px;color:#fff;font:16px sans-serif', 'A\u{1F600}');

    const rrClip = el(doc, 'div', 'position:absolute;left:100px;top:126px;width:36px;height:36px;border-radius:14px;overflow:hidden;background:#222');
    rrClip.append(el(doc, 'div', 'position:absolute;left:-4px;top:-4px;width:36px;height:36px;border-radius:8px;background:rgba(200,80,40,.6)'));
    const gradRRClip = el(doc, 'div', 'position:absolute;left:142px;top:126px;width:36px;height:36px;border-radius:14px;overflow:hidden;background:#222');
    gradRRClip.append(el(doc, 'div', 'position:absolute;left:-4px;top:-4px;width:36px;height:36px;border-radius:8px;background:linear-gradient(90deg,rgba(255,0,0,.6),rgba(0,255,0,.6),rgba(0,0,255,.6))'));

    // sRGB Canvas2D opaque 3-stop gradient warms LinearGradient4+PreAlpha+Dither Src (without sRGB->P3 gamut conversion).
    const cvSrgbGrad = el(doc, 'canvas', 'position:absolute;left:184px;top:126px;width:48px;height:36px');
    cvSrgbGrad.width = 48;
    cvSrgbGrad.height = 36;
    const sgCtx = cvSrgbGrad.getContext('2d', {colorSpace: 'srgb'});
    if(sgCtx) {
      const lgS = sgCtx.createLinearGradient(0, 0, 48, 0);
      lgS.addColorStop(0, '#f00');
      lgS.addColorStop(0.5, '#0f0');
      lgS.addColorStop(1, '#00f');
      sgCtx.fillStyle = lgS;
      sgCtx.fillRect(0, 0, 48, 36);
    }

    host.append(cvP3, gradBg, txtClip, txtPlain, rrClip, gradRRClip, cvSrgbGrad);
  },

  // 7. Cleared 4x MSAA DOM tile + 20% partial-raster repaint (x4->1 w/ msaa load) on nudge.
  (host, doc, yuvImg) => {
    const domLayer = el(doc, 'div', 'position:absolute;left:0;top:0;width:240px;height:240px;background:#222;color:#fff;font:bold 20px sans-serif;line-height:1;will-change:transform;transform:translateZ(0)');
    // Keep 56x56 border-radius:12px box-shadow inside msaaClip so AnalyticBlurRenderStep stays within its size/blur ratio.
    const msaaClip = el(doc, 'div', 'position:absolute;left:2px;top:2px;width:64px;height:64px;border-radius:14px;overflow:hidden;background:#222');
    msaaClip.append(
      el(doc, 'div', 'position:absolute;left:2px;top:2px;width:56px;height:56px;border-radius:12px;background:#444;box-shadow:0 4px 12px rgba(0,0,0,.5), inset 0 2px 6px rgba(0,0,0,.7)'),
      el(doc, 'div', 'position:absolute;left:0;top:0;width:64px;height:14px;background:rgba(255,200,0,.5)'),
      // Offset left:6px cuts partway through the 14px bottom corner arc so Skia keeps AnalyticClip instead of folding to AnalyticRRect.
      el(doc, 'div', 'position:absolute;left:6px;bottom:0;width:52px;height:14px;background:linear-gradient(90deg,rgba(255,0,0,.6),rgba(0,255,0,.6),rgba(0,0,255,.6))'),
      el(doc, 'div', 'position:absolute;left:-4px;top:-4px;white-space:nowrap', 'M\u{1F600}M'),
      makeSvg(doc, 64, 'position:absolute;left:-4px;top:-4px', [
        svgEl(doc, 'path', {d: 'M0,32 C14,0 50,64 64,32', stroke: 'rgba(255,255,0,.6)', 'stroke-width': '5', fill: 'none'}),
        svgEl(doc, 'path', {d: 'M2,2 L62,2 L32,62 Z M20,14 L44,14 L32,40 Z', fill: '#0ff', 'fill-rule': 'evenodd'}),
        svgEl(doc, 'polygon', {points: '32,2 60,26 48,60 16,60 4,26', fill: 'rgba(255,140,0,.6)'})
      ])
    );
    const msaaSolidRR = el(doc, 'div', 'position:absolute;left:70px;top:2px;width:32px;height:18px;border-radius:6px;background:rgba(200,80,80,.6)');
    const msaaGradRR = el(doc, 'div', 'position:absolute;left:70px;top:24px;width:32px;height:18px;border-radius:6px;background:linear-gradient(90deg,#f00,#0f0,#00f)');
    const msaaP3RR = makeCanvas(doc, 'left:70px;top:46px;width:32px;height:18px;border-radius:6px', 'display-p3', 'rgba(200,80,60,.85)');
    const msaaSolid = el(doc, 'div', 'position:absolute;left:114px;top:4px;width:32px;height:24px;background:rgba(200,80,80,.5)');
    const msaaGrad = el(doc, 'div', 'position:absolute;left:114px;top:34px;width:32px;height:24px;background:linear-gradient(90deg,rgba(255,0,0,.5),rgba(0,255,0,.5),rgba(0,0,255,.5))');
    // Rounded border + outline in an MSAA layer warms CoverBoundsRenderStep[InverseCover] + SolidColor SrcOver.
    const msaaInverse = el(doc, 'div', 'position:absolute;left:114px;top:64px;width:32px;height:32px;border-radius:12px;border:3px solid rgba(255,0,0,.5);outline:3px solid rgba(0,255,0,.5);background:#444');
    const msaaUnclip = el(doc, 'div', 'position:absolute;left:4px;top:114px;width:64px;height:64px;border-radius:50% 20% 40% 10%;background:#666;box-shadow:0 2px 10px 2px rgba(0,0,0,.6), inset 0 2px 6px rgba(0,0,0,.7)');
    const unclipSvg = makeSvg(doc, 64, 'position:absolute;left:4px;top:180px', [
      svgEl(doc, 'polygon', {points: '32,4 58,24 48,56 16,56 6,24', fill: 'rgba(255,0,255,.6)'}),
      svgEl(doc, 'path', {d: 'M2,32 C18,6 46,58 62,32', stroke: 'rgba(0,255,0,.6)', 'stroke-width': '4', fill: 'none'})
    ]);
    // Unclipped text/emoji, opaque LinearGradient4, opaque convex + 64-curve winding path.
    const msaaTextUnclip = el(doc, 'div', 'position:absolute;left:154px;top:4px;white-space:nowrap', 'M\u{1F600}M');
    const msaaGradOpaque = el(doc, 'div', 'position:absolute;left:154px;top:32px;width:32px;height:24px;background:linear-gradient(90deg,#f00,#0f0,#00f)');
    // Build a >50-verb (64 cubic curves) large (>256px device) concave winding path so Graphite chooses
    // MiddleOutFanRenderStep[Winding] + TessellateCurvesRenderStep[Winding] instead of TessellateWedges.
    const wavyParts = ['M180,95'];
    forEachWavyCubic(95, 95, 85, 90, (x1, y1, x2, y2, x3, y3) => {
      wavyParts.push(`C${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${x3.toFixed(1)},${y3.toFixed(1)}`);
    });
    wavyParts.push('Z');
    const msaaCurvesSvg = makeSvg(doc, 190, 'position:absolute;left:44px;top:44px', [
      svgEl(doc, 'path', {d: wavyParts.join(' '), fill: '#0cf'}),
      svgEl(doc, 'path', {d: wavyParts.join(' '), fill: 'rgba(255,0,200,.4)', 'fill-rule': 'evenodd', transform: 'translate(2,2) scale(.85)'}),
      svgEl(doc, 'polygon', {points: '104,104 124,116 118,136 90,136 84,116', fill: '#f80'}),
      svgEl(doc, 'path', {d: 'M130,104 L170,104 L150,140 Z M140,112 L160,112 L150,128 Z', fill: 'rgba(0,255,255,.6)', 'fill-rule': 'evenodd'})
    ]);
    const msaaYuvNodes: HTMLElement[] = [];
    if(yuvImg) {
      const yuvRound = el(doc, 'img', 'position:absolute;left:2px;top:70px;width:36px;height:36px;border-radius:10px');
      yuvRound.src = YUV420_JPEG_URL;
      const yuvPlain = el(doc, 'img', 'position:absolute;left:154px;top:64px;width:48px;height:48px');
      yuvPlain.src = YUV420_JPEG_URL;
      msaaYuvNodes.push(yuvRound, yuvPlain);
    }
    const msaaDirty = el(doc, 'div', 'position:absolute;left:0;top:0;width:104px;height:104px;pointer-events:none;background:rgba(255,255,255,0)');
    domLayer.append(
      msaaCurvesSvg, msaaClip, msaaSolidRR, msaaGradRR, msaaP3RR, msaaSolid, msaaGrad, msaaInverse,
      msaaUnclip, unclipSvg, msaaTextUnclip, msaaGradOpaque, ...msaaYuvNodes, msaaDirty
    );

    // Cleared 4x MSAA Canvas2D (explicit clearRect) warms cleared x4->1 BlendCompose[HardwareImage, AlphaOnly] & curves.
    const cvCleared = el(doc, 'canvas', 'position:absolute;left:0;top:216px;width:24px;height:24px');
    cvCleared.width = 48;
    cvCleared.height = 48;
    const clCtx = cvCleared.getContext('2d', {colorSpace: 'display-p3'});
    const clSrc = makeFilledCanvas(doc, 24, 24, 'display-p3', 'rgba(200,80,60,.85)');
    if(clCtx) {
      clCtx.clearRect(0, 0, 48, 48);
      clCtx.beginPath();
      clCtx.moveTo(4, 4); clCtx.lineTo(44, 4); clCtx.lineTo(24, 44); clCtx.closePath();
      clCtx.moveTo(16, 12); clCtx.lineTo(32, 12); clCtx.lineTo(24, 28); clCtx.closePath();
      clCtx.fillStyle = '#0ff';
      clCtx.fill('evenodd');
      clCtx.save();
      clCtx.globalAlpha = 0.5;
      clCtx.drawImage(clSrc, 0, 0, 24, 24);
      clCtx.restore();
      // Cleared 4x MSAA destination-out warms sticker-tab RegularCover DstOut.
      clCtx.save();
      clCtx.globalCompositeOperation = 'destination-out';
      clCtx.beginPath();
      clCtx.moveTo(26, 26); clCtx.lineTo(46, 26); clCtx.lineTo(36, 46); clCtx.closePath();
      clCtx.moveTo(32, 30); clCtx.lineTo(40, 30); clCtx.lineTo(36, 38); clCtx.closePath();
      clCtx.fill('evenodd');
      clCtx.restore();
    }

    host.append(domLayer, cvCleared);
    return () => {
      msaaDirty.style.background = 'rgba(255,255,255,.02)';
    };
  },

  // 8. 4x MSAA load Canvas2D (no clearRect across frames).
  (host, doc, yuvImg) => {
    const dpr = Math.max(1, Math.round(doc.defaultView?.devicePixelRatio || 1));
    const cv = el(doc, 'canvas', 'position:absolute;left:0;top:0;width:236px;height:236px');
    cv.width = 236 * dpr;
    cv.height = 236 * dpr;
    const ctx = cv.getContext('2d', {colorSpace: 'display-p3'});
    const p3Src = makeFilledCanvas(doc, 24 * dpr, 24 * dpr, 'display-p3', 'rgba(200,80,60,.85)');
    const drawMsaa = () => {
      if(!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = 'rgba(200,80,80,.5)';
      ctx.fillRect(2, 2, 24, 18);

      const lg = ctx.createLinearGradient(30, 2, 64, 2);
      lg.addColorStop(0, 'rgba(255,0,0,.5)');
      lg.addColorStop(0.5, 'rgba(0,255,0,.5)');
      lg.addColorStop(1, 'rgba(0,0,255,.5)');
      ctx.fillStyle = lg;
      ctx.fillRect(30, 2, 34, 18);

      ctx.beginPath();
      ctx.moveTo(4, 24); ctx.lineTo(70, 24); ctx.lineTo(37, 88); ctx.closePath();
      ctx.moveTo(24, 36); ctx.lineTo(50, 36); ctx.lineTo(37, 62); ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.fill('evenodd');

      ctx.beginPath();
      ctx.moveTo(92, 4); ctx.lineTo(114, 18); ctx.lineTo(106, 44); ctx.lineTo(78, 44); ctx.lineTo(70, 18); ctx.closePath();
      ctx.fillStyle = 'rgba(255,0,255,.6)';
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(92, 50); ctx.lineTo(114, 62); ctx.lineTo(106, 84); ctx.lineTo(78, 84); ctx.lineTo(70, 62); ctx.closePath();
      ctx.clip();
      ctx.fillStyle = 'rgba(100,200,255,.5)';
      ctx.fillRect(68, 48, 48, 40);
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(4, 96); ctx.bezierCurveTo(28, 74, 88, 118, 114, 96);
      ctx.strokeStyle = 'rgba(0,255,0,.6)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.rect(4, 108, 52, 40);
      ctx.roundRect(12, 114, 36, 28, [12, 4, 10, 2]);
      ctx.clip('evenodd');
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.fillRect(4, 108, 52, 40);
      ctx.restore();

      fillShadowedRect(ctx, 24, 140, 72, 72);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(62, 108, 54, 42, 12);
      ctx.clip();
      ctx.font = 'bold 22px sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText('M\u{1F600}M', 58, 124);
      ctx.restore();

      // Small non-rrect shadowBlur exercises CoverageMask on MSAA load.
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.6)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#888';
      ctx.beginPath();
      ctx.moveTo(8, 224); ctx.lineTo(22, 226); ctx.lineTo(15, 234); ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Opaque concave winding fill -> RegularCover + SolidColor Src.
      ctx.beginPath();
      ctx.moveTo(122, 2); ctx.lineTo(166, 2); ctx.lineTo(144, 36); ctx.closePath();
      ctx.moveTo(132, 10); ctx.lineTo(156, 10); ctx.lineTo(144, 26); ctx.closePath();
      ctx.fillStyle = '#0ff';
      ctx.fill('evenodd');

      // Opaque LinearGradient4 + opaque bezier stroke on MSAA load.
      const lgOpaque = ctx.createLinearGradient(174, 2, 230, 2);
      lgOpaque.addColorStop(0, '#f00');
      lgOpaque.addColorStop(0.5, '#0f0');
      lgOpaque.addColorStop(1, '#00f');
      ctx.fillStyle = lgOpaque;
      ctx.fillRect(174, 2, 56, 20);

      ctx.beginPath();
      ctx.moveTo(122, 86); ctx.bezierCurveTo(148, 72, 204, 100, 230, 86);
      ctx.strokeStyle = '#0f0';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Clipped AnalyticBlur + SolidColor SrcOver AnalyticClip.
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(122, 122, 52, 42, 10);
      ctx.clip();
      fillShadowedRect(ctx, 130, 130, 36, 26);
      ctx.restore();

      // >50-verb (64 cubic curves) large (>256px device) concave winding path -> MiddleOutFan + TessellateCurves.
      ctx.beginPath();
      ctx.moveTo(212, 118);
      forEachWavyCubic(118, 118, 94, 98, (x1, y1, x2, y2, x3, y3) => {
        ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(0,204,255,.35)';
      ctx.fill();

      // Display-P3 HardwareImage SrcOver + alpha BlendCompose + HWYUVImage Src on MSAA load.
      ctx.drawImage(p3Src, 122, 168, 24, 24);
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.drawImage(p3Src, 150, 168, 24, 24);
      ctx.restore();
      if(yuvImg) ctx.drawImage(yuvImg, 122, 198, 32, 32);
      ctx.restore();
    };
    drawMsaa();

    host.append(cv);
    return drawMsaa;
  }
];

export const GPU_SHADER_STAGE_COUNT = STAGES.length + 2;

// Non-overlapping grid positions for warmAllGpuShaders() inside a 1000x760 helper viewport
// (Stage 0's bf50 occupies x=20..240, y=56..376; every other stage sits in its own 240x240 layer).
const BATCH_POSITIONS: [number, number][] = [
  [0, 0],
  [250, 0], [500, 0], [750, 0],
  [250, 250], [500, 250], [750, 250],
  [250, 500], [500, 500]
];

export type GpuShaderWarmerOptions = {
  getWindow?: () => Window,
  requestFrame?: (cb: FrameRequestCallback) => () => void
};

export type GpuShaderWarmer = {
  readonly done: boolean,
  readonly running: boolean,
  step: (onDone: (elapsedMs: number) => void) => void,
  abort: () => void
};

function decodeYuvImage(win: Window): Promise<HTMLImageElement | undefined> {
  const img = new (win as Window & typeof globalThis).Image();
  img.src = YUV420_JPEG_URL;
  return (img.decode ? img.decode() : Promise.resolve())
  .then(() => img, (): undefined => undefined);
}

function fetchSpoilerShaderTexts(): Promise<readonly [string, string]> {
  const fetchText = (url: string) => fetch(url, {signal: AbortSignal.timeout(SHADER_FETCH_TIMEOUT)}).then((r) => {
    if(!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  });
  return Promise.all([
    fetchText(SPOILER_SHADER_URLS.vertex),
    fetchText(SPOILER_SHADER_URLS.fragment)
  ]);
}

async function runWebGlSpoiler(
  doc: Document,
  isCancelled: () => boolean,
  getShaderTexts: () => Promise<readonly [string, string]> = fetchSpoilerShaderTexts
): Promise<{supported: boolean, compileMs: number}> {
  if(isCancelled()) return {supported: true, compileMs: 0};
  let vertexText: string;
  let fragmentText: string;
  try {
    [vertexText, fragmentText] = await getShaderTexts();
  } catch{
    return {supported: true, compileMs: 0};
  }
  if(isCancelled()) return {supported: true, compileMs: 0};

  // Allocate the WebGL2 context only after sources arrive so aborts during slow fetches never hold live contexts.
  const compileStart = performance.now();
  const canvas = doc.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  const gl = canvas.getContext('webgl2');
  if(!gl) return {supported: false, compileMs: 0};
  let program: WebGLProgram | undefined;
  let buffers: [WebGLBuffer, WebGLBuffer] | undefined;
  let compileMs = 0;
  try {
    if(!gl.isContextLost()) {
      const shaders = compileSpoilerShaders(gl, vertexText, fragmentText);
      program = shaders ? linkSpoilerProgram(gl, shaders[0], shaders[1]) ?? undefined : undefined;
      buffers = program ? createSpoilerBuffers(gl, 1) ?? undefined : undefined;
      if(program && buffers) {
        gl.clearColor(0, 0, 0, 0);
        gl.viewport(0, 0, 4, 4);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        gl.uniform1f(gl.getUniformLocation(program, 'reset'), 1);
        gl.uniform2f(gl.getUniformLocation(program, 'size'), 4, 4);
        gl.uniform1f(gl.getUniformLocation(program, 'r'), 2);
        gl.uniform1f(gl.getUniformLocation(program, 'noiseScale'), 6);
        gl.uniform1f(gl.getUniformLocation(program, 'longevity'), 1.4);
        drawSpoilerParticles(gl, buffers[0], buffers[1], 1);
        gl.finish();
      }
    }
  } catch{} finally {
    compileMs = performance.now() - compileStart;
    if(buffers) {
      gl.deleteBuffer(buffers[0]);
      gl.deleteBuffer(buffers[1]);
    }
    if(program) gl.deleteProgram(program);
    loseWebGLContext(gl);
  }
  return {supported: true, compileMs};
}

async function runWebGlGem(doc: Document, isCancelled: () => boolean): Promise<number> {
  try {
    await Promise.resolve();
    if(isCancelled() || doc.hidden) return 0;
    const compileStart = performance.now();
    warmGemShaders(doc);
    return performance.now() - compileStart;
  } catch{
    return 0;
  }
}

function createStageHost(doc: Document, x = 0, y = 0): HTMLDivElement {
  const host = doc.createElement('div');
  host.dir = 'ltr';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;inset-block-start:${y}px;inset-inline-start:${x}px;width:240px;height:240px;opacity:0.003;pointer-events:none;user-select:none;z-index:2147483647;contain:layout style`;
  return host;
}

function decodeMountedMedia(win: Window, hosts: HTMLDivElement[]): Promise<unknown> | undefined {
  const pending: Promise<unknown>[] = [];
  const hasMedia = typeof((win as Window & typeof globalThis).MediaSource) !== 'undefined';
  for(const host of hosts) {
    for(const img of host.querySelectorAll('img')) {
      if(img.decode) pending.push(img.decode().catch(noop));
    }
    if(hasMedia) {
      for(const video of host.querySelectorAll('video')) {
        pending.push(new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if(done) return;
            done = true;
            win.clearTimeout(timer);
            video.onloadeddata = null;
            video.onerror = null;
            resolve();
          };
          const onReady = () => {
            video.onloadeddata = null;
            video.play?.().catch(noop);
            // Wait for the compositor to receive frame 0 (requestVideoFrameCallback) so VideoLayerImpl draws before teardown.
            if(typeof(video.requestVideoFrameCallback) === 'function') {
              video.requestVideoFrameCallback(() => finish());
            } else {
              finish();
            }
          };
          const timer = win.setTimeout(finish, 800);
          if(video.readyState >= 2) onReady();
          else {
            video.onloadeddata = onReady;
            video.onerror = finish;
          }
        }));
      }
    }
  }
  return pending.length ? Promise.all(pending) : undefined;
}

function teardownHosts(hosts: HTMLDivElement[]) {
  for(const host of hosts) {
    for(const video of host.querySelectorAll('video')) {
      if(video.readyState > 0 || video.networkState > 0) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch{}
      }
    }
    host.remove();
  }
}

// Mounts all DOM stages at once so Dawn compiles every Graphite pipeline in parallel across its worker
// pool inside a single GPU process (writing 100% into Apple Metal's slot #0 cache without lock splits).
export async function warmAllGpuShaders(win: Window = window): Promise<void> {
  const doc = win?.document;
  if(!doc?.body || doc.hidden) return;

  const yuvImg = await decodeYuvImage(win);
  if(!doc.body || doc.hidden) return;

  const hosts: HTMLDivElement[] = [];
  const nudges: (() => void)[] = [];
  for(let i = 0; i < STAGES.length; ++i) {
    const [x, y] = BATCH_POSITIONS[i] ?? [0, 0];
    const host = createStageHost(doc, x, y);
    doc.body.append(host);
    hosts.push(host);
    const nudge = STAGES[i](host, doc, i >= 5 ? yuvImg : undefined);
    if(nudge) nudges.push(nudge);
  }

  const waitTwo = () => new Promise<void>((resolve) => {
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()));
  });

  // Wait for every inline YUV <img> and NV12 <video> to decode before frame 1 so OOP-R/VideoToolbox never race teardown.
  const mediaDecodes = decodeMountedMedia(win, hosts);
  const webgl = Promise.all([
    runWebGlSpoiler(doc, () => doc.hidden),
    runWebGlGem(doc, () => doc.hidden)
  ]);

  try {
    if(mediaDecodes) await mediaDecodes;
    await waitTwo();
    for(const nudge of nudges) nudge();
    await waitTwo();
  } finally {
    teardownHosts(hosts);
  }
  await webgl;
}

export function createGpuShaderWarmer(options?: GpuShaderWarmerOptions): GpuShaderWarmer {
  const getWin = options?.getWindow ?? (() => window);
  const requestFrame = options?.requestFrame ?? ((cb: FrameRequestCallback) => {
    const win = getWin();
    const id = win.requestAnimationFrame(cb);
    return () => win.cancelAnimationFrame(id);
  });
  let index = 0;
  const limit = GPU_SHADER_STAGE_COUNT;
  let running = false;
  let runId = 0;
  let cancelFrame = noop;
  let activeHost: HTMLDivElement | undefined;
  let yuvImg: HTMLImageElement | undefined;
  let yuvPromise: Promise<HTMLImageElement | undefined> | undefined;
  let webglWarmed = false;
  let webglSupported = true;
  let spoilerTextsPromise: Promise<readonly [string, string]> | undefined;
  let gemWarmed = false;

  function getSpoilerTexts(): Promise<readonly [string, string]> {
    if(!spoilerTextsPromise) {
      const pending = fetchSpoilerShaderTexts();
      spoilerTextsPromise = pending;
      pending.catch(() => {
        if(spoilerTextsPromise === pending) spoilerTextsPromise = undefined;
      });
    }
    return spoilerTextsPromise;
  }

  function warmWebGlSpoiler(doc: Document, id: number): Promise<number> {
    if(webglWarmed) return Promise.resolve(0);
    return runWebGlSpoiler(doc, () => id !== runId, getSpoilerTexts).then(({supported, compileMs}) => {
      if(!supported) webglSupported = false;
      if(id === runId) webglWarmed = true;
      return compileMs;
    });
  }

  function warmWebGlGem(doc: Document, id: number): Promise<number> {
    if(gemWarmed || !webglSupported) return Promise.resolve(0);
    return runWebGlGem(doc, () => id !== runId).then((compileMs) => {
      if(id === runId && !doc.hidden) gemWarmed = true;
      return compileMs;
    });
  }

  function ensureYuvImage(): Promise<HTMLImageElement | undefined> {
    if(yuvImg) return Promise.resolve(yuvImg);
    if(!yuvPromise) {
      yuvPromise = decodeYuvImage(getWin()).then((img) => (yuvImg = img));
    }
    return yuvPromise;
  }

  function cleanupActive() {
    ++runId;
    cancelFrame();
    cancelFrame = noop;
    if(activeHost) teardownHosts([activeHost]);
    activeHost = undefined;
    running = false;
  }

  function step(onDone: (stallMs: number) => void) {
    if(running || index >= limit) return;
    const win = getWin();
    const doc = win?.document;
    if(!doc?.body || doc.hidden) return;

    running = true;
    const id = ++runId;
    const stageIndex = index;
    const runStage = (img?: HTMLImageElement) => {
      if(!running || id !== runId) return;
      const curDoc = getWin()?.document;
      if(!curDoc?.body || curDoc.hidden) {
        cleanupActive();
        return;
      }

      const host = activeHost = createStageHost(curDoc);
      curDoc.body.append(host);

      const setupStart = performance.now();
      const nudge = STAGES[stageIndex](host, curDoc, img);
      let maxFrameMs = performance.now() - setupStart;
      let lastTick = 0;
      const waitTwoMeasured = (cb: () => void) => {
        cancelFrame = requestFrame(() => {
          const t1 = performance.now();
          maxFrameMs = Math.max(maxFrameMs, t1 - lastTick);
          lastTick = t1;
          cancelFrame = requestFrame(() => {
            const t2 = performance.now();
            maxFrameMs = Math.max(maxFrameMs, t2 - lastTick);
            lastTick = t2;
            cancelFrame = noop;
            cb();
          });
        });
      };
      const finishStage = () => {
        if(!running || id !== runId || activeHost !== host) return;
        cleanupActive();
        index = stageIndex + 1;
        onDone(maxFrameMs);
      };
      // Always wait for inline <img>/<video> decodes and two frame pairs so every stage's pipelines commit before teardown.
      const mediaDecodes = decodeMountedMedia(win, [host]);
      const startFrames = () => {
        if(!running || id !== runId || activeHost !== host) return;
        waitTwoMeasured(() => {
          if(!running || id !== runId || activeHost !== host) return;
          // Capture synchronous nudge work (such as stage 5's readbacks) together with the frame commit that follows.
          lastTick = performance.now();
          if(nudge) nudge();
          waitTwoMeasured(finishStage);
        });
      };
      lastTick = performance.now();
      if(mediaDecodes) {
        // Track individual frame gaps while media decodes so cold first paints count without treating async decode time as a stall.
        let mediaDone = false;
        const trackMediaFrame = () => {
          if(!running || id !== runId || activeHost !== host || mediaDone) return;
          const now = performance.now();
          maxFrameMs = Math.max(maxFrameMs, now - lastTick);
          lastTick = now;
          cancelFrame = requestFrame(trackMediaFrame);
        };
        cancelFrame = requestFrame(trackMediaFrame);
        mediaDecodes.then(() => {
          mediaDone = true;
          if(!running || id !== runId || activeHost !== host) return;
          cancelFrame();
          cancelFrame = noop;
          startFrames();
        });
      } else {
        startFrames();
      }
    };

    const finishWebGlStep = (compileMs: number) => {
      if(!running || id !== runId) return;
      running = false;
      index = stageIndex + 1;
      onDone(compileMs);
    };

    if(stageIndex >= 5 && stageIndex < STAGES.length) {
      ensureYuvImage().then(runStage);
    } else if(stageIndex === STAGES.length) {
      warmWebGlSpoiler(doc, id).then(finishWebGlStep);
    } else if(stageIndex === STAGES.length + 1) {
      warmWebGlGem(doc, id).then(finishWebGlStep);
    } else {
      runStage();
    }
  }

  return {
    get done() {
      return index >= limit;
    },
    get running() {
      return running;
    },
    step,
    abort: cleanupActive
  };
}
