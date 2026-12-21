import {Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {MyDocument} from '@appManagers/appDocsManager';
import {MyStarGift} from '@appManagers/appGiftsManager';
import {StarGiftBackdrop} from '@components/stargifts/stargiftBackdrop';
import {StickerTsx, StickerTsxExtraOptions} from '@components/wrappers/sticker';
import styles from '@components/stargifts/starGiftPreview.module.scss';

export function StarGiftPreview(props: {
  gift: MyStarGift,
  stickerSize: number,
  class?: string,
  canvasClass?: string,
  stickerOptions?: StickerTsxExtraOptions
}) {
  return (
    <div class={classNames(styles.wrap, props.class)}>
      <Show when={props.gift.collectibleAttributes}>
        {(attrs) => (
          <>
            <StarGiftBackdrop
              backdrop={attrs().backdrop}
              patternEmoji={attrs().pattern.document as MyDocument}
              small
              canvasClass={props.canvasClass}
            />
            <StickerTsx
              sticker={attrs().model.document as MyDocument}
              width={props.stickerSize}
              height={props.stickerSize}
              autoStyle
              extraOptions={props.stickerOptions ?? {play: true}}
            />
          </>
        )}
      </Show>
    </div>
  );
}
