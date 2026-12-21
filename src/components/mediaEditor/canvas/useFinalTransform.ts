import {batch, createEffect, createMemo, createSignal, on, onCleanup} from 'solid-js';
import {modifyMutable, produce} from 'solid-js/store';
import {animateValue} from '@helpers/animateValue';
import {lerp, lerpArray} from '@helpers/lerp';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {getSnappedViewportsScale} from '@components/mediaEditor/utils';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';


export type FinalTransform = {
  flip: NumberPair;
  translation: NumberPair;
  rotation: number;
  scale: number;
};

export default function useFinalTransform() {
  const {editorState, mediaState} = useMediaEditorContext()!;

  const cropOffset = useCropOffset();

  const isCropping = createMemo(() => editorState.currentTab === 'crop');

  let isFirstEffect = true;
  createEffect(
    on(isCropping, () => {
      if(isFirstEffect) {
        isFirstEffect = false;
        return;
      }

      editorState.isMoving = true;

      const cancel = animateValue(
        editorState.cropTabAnimationProgress,
        isCropping() ? 1 : 0,
        200,
        (value) => editorState.cropTabAnimationProgress = value,
        {
          onEnd: () => editorState.isMoving = false
        }
      );

      onCleanup(cancel);
    })
  );

  const [prevCanvasSize, setPrevCanvasSize] = createSignal<NumberPair>();
  const [prevCropTranslation, setPrevCropTranslation] = createSignal<NumberPair>();
  const [prevAdditionalScale, setPrevAdditionalScale] = createSignal<number>();

  const additionalImageScales = createMemo(() => {
    const payload = editorState.renderingPayload;
    if(!payload || !editorState.canvasSize) return;

    const [w, h] = editorState.canvasSize;

    const imageRatio = payload.media.width / payload.media.height;

    const toCropScale = getSnappedViewportsScale(imageRatio, cropOffset().width, cropOffset().height, w, h);
    const fromCroppedScale =
      1 / getSnappedViewportsScale(mediaState.currentImageRatio, cropOffset().width, cropOffset().height, w, h);

    const snappedImageScale = Math.min(w / payload.media.width, h / payload.media.height);

    return {
      toCropScale,
      fromCroppedScale,
      snappedImageScale
    };
  });

  const cropTrnsl = createMemo(() => {
    const scales = additionalImageScales();
    if(!editorState.canvasSize || !scales) return;
    const {fromCroppedScale} = scales;

    return mediaState.translation.map((x) => x * fromCroppedScale - x) as NumberPair;
  });

  const cropTranslation = createMemo(() => {
    const scales = additionalImageScales();
    if(!editorState.canvasSize || !scales) return;
    const [, h] = editorState.canvasSize;
    const {fromCroppedScale} = scales;

    return lerpArray(
      mediaState.translation.map((x) => x * fromCroppedScale - x),
      [0, cropOffset().left + cropOffset().height / 2 - h / 2],
      editorState.cropTabAnimationProgress
    ) as NumberPair;
  });

  let prevScale: number;
  let prevTranslation: NumberPair;

  function updatePrevValues() {
    const scales = additionalImageScales();
    const trnsl = cropTrnsl();
    if(!scales || !trnsl) return;
    const {toCropScale, fromCroppedScale, snappedImageScale} = scales;
    prevScale = toCropScale * snappedImageScale * fromCroppedScale;
    prevTranslation = trnsl;
  }

  createEffect(
    on(() => editorState.cropTabAnimationProgress, () => {
      if([0, 1].includes(editorState.cropTabAnimationProgress)) updatePrevValues();
    })
  );
  createEffect(
    on(() => mediaState.currentImageRatio, () => {
      updatePrevValues();
    })
  );

  createEffect(
    on(() => editorState.canvasSize, () => {
      const prevSize = editorState.canvasSize;
      const scales = additionalImageScales();
      const trnsl = cropTrnsl();
      if(!prevSize || !scales || !trnsl) return;
      const {toCropScale, fromCroppedScale, snappedImageScale} = scales;
      prevScale = toCropScale * snappedImageScale * fromCroppedScale;
      prevTranslation = trnsl;

      onCleanup(() => {
        batch(() => {
          setPrevCanvasSize(prevSize);
          setPrevAdditionalScale(prevScale);
          setPrevCropTranslation(prevTranslation);
        });
      });
    })
  );

  createEffect(
    on(prevCanvasSize, () => {
      const prevSize = prevCanvasSize();
      const prevScaleValue = prevAdditionalScale();
      if(!prevSize || !prevScaleValue) return;
      const currentSize = editorState.canvasSize;
      const scales = additionalImageScales();
      if(!currentSize || !scales) return;
      const {toCropScale, fromCroppedScale, snappedImageScale} = scales;
      const currentAdditionalScale = toCropScale * snappedImageScale * fromCroppedScale;

      const scaleToChange = getSnappedViewportsScale(
        mediaState.currentImageRatio,
        currentSize[0],
        currentSize[1],
        prevSize[0],
        prevSize[1]
      );
      const counterScale = prevScaleValue / currentAdditionalScale;

      const totalScale = scaleToChange * counterScale;

      modifyMutable(mediaState, produce((state) => {
        state.scale = state.scale * totalScale,
        state.translation = state.translation.map((v) => v * totalScale) as NumberPair
      }));
    })
  );

  createEffect(() => {
    const payload = editorState.renderingPayload;
    const scales = additionalImageScales();
    const translation = cropTranslation();
    if(!payload || !scales || !translation) return;

    let {fromCroppedScale, toCropScale, snappedImageScale} = scales;

    toCropScale *= lerp(fromCroppedScale, 1, editorState.cropTabAnimationProgress);

    modifyMutable(editorState.finalTransform, produce(t => {
      t.flip = mediaState.flip,
      t.rotation = mediaState.rotation,
      t.scale = mediaState.scale * editorState.pixelRatio * snappedImageScale * toCropScale;
      t.translation = [translation[0] + mediaState.translation[0], translation[1] + mediaState.translation[1]].map(
        (v) => v * editorState.pixelRatio
      ) as NumberPair
    }));
  });
}
