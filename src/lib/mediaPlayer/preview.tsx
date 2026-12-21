import {Accessor, createEffect, createMemo} from 'solid-js';
import {render} from 'solid-js/web';

import styles from './preview.module.scss';
import classNames from '@helpers/string/classNames';

export type StoryboardFrame = {
  time: number, // * frame time in seconds (float)
  top: number,
  left: number
};

export type Storyboard = {
  image: HTMLImageElement,
  frameWidth: number,
  frameHeight: number,
  frames: StoryboardFrame[]
};

export type PreviewProps = {
  storyboard: Accessor<Storyboard | undefined>,
  visible: Accessor<boolean>,
  time: Accessor<number>
};

function Preview(props: PreviewProps) {
  createEffect<StoryboardFrame | undefined>((prevFrame) => {
    const storyboard = props.storyboard();
    if(!props.visible() || !storyboard) {
      return;
    }

    const time = props.time();
    const frame = storyboard.frames.find((frame) => time <= frame.time) ||
      storyboard.frames[storyboard.frames.length - 1];
    if(prevFrame === frame) {
      return prevFrame;
    }

    const {width, height} = canvasRef;
    const context = canvasRef.getContext('2d');
    if(!context) {
      return prevFrame;
    }
    context.clearRect(0, 0, width, height);
    context.drawImage(
      storyboard.image,
      frame.left,
      frame.top,
      storyboard.frameWidth,
      storyboard.frameHeight,
      0,
      0,
      width,
      height
    );

    return frame;
  });

  const style = () => {
    const storyboard = props.storyboard();
    return storyboard && {
      width: `${storyboard.frameWidth * 1.5}px`,
      height: `${storyboard.frameHeight * 1.5}px`
    };
  };

  let canvasRef!: HTMLCanvasElement;
  return (
    <canvas
      ref={canvasRef}
      width={props.storyboard()?.frameWidth}
      height={props.storyboard()?.frameHeight}
      style={style()}
    />
  );
}

export function createPreview(props: PreviewProps) {
  const element = document.createElement('div');
  element.classList.add(styles.Preview);

  const dispose = render(
    () => {
      createEffect(() => {
        element.classList.toggle('hide', !props.storyboard());
      });

      return (
        <Preview {...props} />
      );
    },
    element
  );

  return {
    element,
    dispose
  };
}
