import {Accessor, createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show} from 'solid-js';
import {getMiddleware} from '@helpers/middleware';
import liteMode from '@helpers/liteMode';
import {Caption, captionPlacement} from '@components/popups/myQrCode/caption';
import {CardGeometry} from '@components/popups/myQrCode/layout';
import createLayerStack from '@components/popups/myQrCode/layerStack';
import renderQr, {QrModules, RenderedQr} from '@components/popups/myQrCode/qr';
import createQrIntro from '@components/popups/myQrCode/qrIntro';
import styles from '@components/popups/myQrCode.module.scss';

const INTRO_LATE_MS = 600;

export function QrCard(props: {
  geometry: Accessor<CardGeometry>,
  ink: Accessor<string>,
  shadow: Accessor<string>,
  url: Accessor<string>,
  caption: Accessor<Caption | undefined>,
  label: Accessor<string>,
  introStart: Accessor<number | undefined>,
  qrRef?: (get: () => HTMLCanvasElement | undefined) => void
}) {
  let qrHost!: HTMLDivElement;
  let stack: ReturnType<typeof createLayerStack<HTMLCanvasElement>>;
  let middleware = getMiddleware();
  let code: HTMLCanvasElement | undefined, codeUrl: string | undefined;
  let intro: {replace: (canvas: HTMLCanvasElement, modules: QrModules, ink: string) => void, stop: () => void} | undefined;
  const [first, setFirst] = createSignal<RenderedQr>();
  let firstShown = false;

  onMount(() => {
    stack = createLayerStack(qrHost, {className: styles.qrCanvas});
  });

  props.qrRef?.(() => codeUrl === props.url() ? code : undefined);

  createEffect(on(() => [props.url(), props.ink()] as const, ([url, ink]) => {
    middleware.destroy();
    middleware = getMiddleware();
    const current = middleware.get();
    if(!url) {
      intro?.stop();
      code = undefined;
      stack.set(undefined);
      return;
    }

    renderQr(url, ink).then((rendered) => {
      if(!current() || !rendered) return;
      if(!firstShown) {
        setFirst(rendered);
        return;
      }

      code = rendered.canvas;
      codeUrl = rendered.url;
      if(intro && rendered.modules) intro.replace(rendered.canvas, rendered.modules, ink);
      else {
        intro?.stop();
        stack.set(rendered.canvas);
      }
    }, () => {});
  }));

  createEffect(() => {
    const rendered = first(), start = props.introStart();
    if(!rendered || start === undefined || firstShown) return;
    firstShown = true;
    code = rendered.canvas;
    codeUrl = rendered.url;
    if(!start || !rendered.modules || !liteMode.isAvailable('motion') || performance.now() - start > INTRO_LATE_MS) {
      stack.set(rendered.canvas);
      return;
    }

    const build = createQrIntro(rendered.canvas, rendered.modules, props.geometry().qrSide, props.ink());
    stack.set(build.canvas, {instant: true});
    const stop = build.play(() => {
      intro = undefined;
      stack.set(code, {instant: true});
    });
    intro = {
      replace: (canvas, modules, ink) => build.replace(canvas, modules, ink),
      stop: () => {
        stop();
        intro = undefined;
      }
    };
  });

  onCleanup(() => {
    intro?.stop();
    middleware.destroy();
    stack?.destroy();
  });

  const placement = createMemo(() => captionPlacement(props.geometry(), props.caption()));

  return (
    <div
      class={styles.card}
      role="img"
      aria-label={props.label()}
      style={{
        width: props.geometry().width + 'px',
        height: props.geometry().height + 'px',
        'border-radius': props.geometry().radius + 'px',
        'box-shadow': `0 ${props.geometry().shadowOffset}px ${props.geometry().shadowBlur}px ${props.shadow()}`,
        '--ink': props.ink()
      }}
    >
      <div
        ref={qrHost}
        class={styles.qr}
        aria-hidden="true"
        style={{
          left: props.geometry().qrLeft + 'px',
          top: props.geometry().qrTop + 'px',
          width: props.geometry().qrSide + 'px',
          height: props.geometry().qrSide + 'px'
        }}
      />
      <Show when={placement()}>
        {(p) => (
          <div
            class={styles.caption}
            aria-hidden="true"
            dir={props.caption()?.kind === 'name' ? 'auto' : 'ltr'}
            style={{
              top: p().top + 'px',
              'font-size': p().fontSize + 'px',
              'line-height': p().lineHeight + 'px'
            }}
          >
            <For each={p().lines}>{(line) => <div class={styles.captionLine}>{line}</div>}</For>
          </div>
        )}
      </Show>
    </div>
  );
}
