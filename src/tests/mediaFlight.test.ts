import {applyMediaFlightStyle, getMediaFlightOrigin, getMediaFlightStyle} from '@components/mediaViewer/mediaFlight';
import * as clipPathModule from '@components/mediaViewer/clipPath';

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
