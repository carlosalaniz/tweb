// @vitest-environment ./src/tests/domEnv.ts

import {createPlayPauseIcon, readGlyphAnimations} from '@components/audioAnimatedIcon';
import createElementFromMarkup from '@helpers/createElementFromMarkup';
import playpauseMarkup from '@/assets/audioIcons/playpause.svg?raw';

describe('play/pause glyph', () => {
  let container: HTMLElement;
  let setPlayIcon: ReturnType<typeof createPlayPauseIcon>;

  const glyph = () => container.firstElementChild as SVGSVGElement;
  const label = () => glyph()?.getAttribute('aria-label');
  // jsdom exercises the SMIL fallback, where the shipped SVG starts with animation disabled.
  const isMoving = () => Array.from(glyph().querySelectorAll('animate, animateTransform'))
  .every((animation) => animation.getAttribute('begin') === '0s');

  beforeEach(() => {
    container = document.createElement('div');
    setPlayIcon = createPlayPauseIcon(() => container);
  });

  test('a row built mid-playback takes the state without performing it', () => {
    setPlayIcon(true, false);

    expect(label()).toBe('Pause to play');
    expect(isMoving()).toBe(false);
  });

  test('every later change of the media morphs, in the direction it moved', () => {
    setPlayIcon(false, false);

    setPlayIcon(true);
    expect(label()).toBe('Play to pause');
    expect(isMoving()).toBe(true);

    setPlayIcon(false);
    expect(label()).toBe('Pause to play');
    expect(isMoving()).toBe(true);
  });

  test('a repeated state leaves the glyph alone', () => {
    setPlayIcon(true, false);
    const mounted = glyph();

    setPlayIcon(true);

    expect(glyph()).toBe(mounted);
  });
});

describe('SMIL declarations read as keyframes', () => {
  let animations: ReturnType<typeof readGlyphAnimations>;

  beforeAll(() => {
    animations = readGlyphAnimations(createElementFromMarkup(playpauseMarkup));
  });

  test('every animated element gets one set of keyframes on the asset clock', () => {
    expect(animations).toHaveLength(3);
    animations.forEach(({keyframes, duration}) => {
      expect(duration).toBeCloseTo(233.333, 2);
      expect(keyframes.map((keyframe) => keyframe.offset)).toEqual([0, 0.857143, 1]);
    });
  });

  test('the two transforms on one element compose the way SMIL stacks them', () => {
    const group = animations.find(({target}) => target.tagName === 'g')!;
    expect(group.keyframes[0].transform).toBe('translate(120px, 120px) rotate(270deg)');
    expect(group.keyframes[2].transform).toBe('translate(120px, 120px) rotate(360deg)');
  });

  test('a path morph becomes the CSS d property', () => {
    const path = animations.find(({target}) => target.tagName === 'path')!;
    expect(path.keyframes[0].d).toMatch(/^path\("M0 -40 /);
    expect(path.keyframes[2].d).not.toBe(path.keyframes[0].d);
  });

  test('each spline eases the segment it opens', () => {
    const [{keyframes}] = animations;
    expect(keyframes[0].easing).toBe('cubic-bezier(0.6, 0, 0.4, 1)');
    expect(keyframes[1].easing).toBe('cubic-bezier(0, 0, 1, 1)');
    expect(keyframes[2].easing).toBeUndefined();
  });
});

describe('every glyph converts', () => {
  test.each(['playpause', 'pauseplay', 'forward', 'rewind'] as const)('%s', async(name) => {
    const markup: string = (await import(`../assets/audioIcons/${name}.svg?raw`)).default;
    const animations = readGlyphAnimations(createElementFromMarkup(markup));

    expect(animations.length).toBeGreaterThan(0);
    animations.forEach(({keyframes, duration}) => {
      expect(duration).toBeGreaterThan(0);
      expect(keyframes.length).toBeGreaterThan(1);
      keyframes.forEach((keyframe) => expect(keyframe.transform || keyframe.d).toBeTruthy());
    });
  });
});
