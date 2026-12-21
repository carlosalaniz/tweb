import {Message, MessageMedia, PhotoSize, WebDocument} from '@layer';
import {REPLIES_HIDDEN_CHANNEL_ID} from '@appManagers/constants';
import {MyDocument} from '@appManagers/appDocsManager';
import {MyPhoto} from '@appManagers/appPhotosManager';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import {MediaSize, makeMediaSize} from '@helpers/mediaSize';
import isWebDocument from '@appManagers/utils/webDocs/isWebDocument';

export const EXPAND_TEXT_WIDTH = 320;
export const MIN_IMAGE_WIDTH = 120;
export const MIN_SIDE_SIZE = 200;

export default function setAttachmentSize({
  photo,
  element,
  boxWidth,
  boxHeight,
  noZoom = true,
  message,
  pushDocumentSize,
  photoSize,
  size,
  noMinSize
}: {
  photo?: MyPhoto | MyDocument | WebDocument,
  element: HTMLElement | SVGForeignObjectElement,
  boxWidth: number,
  boxHeight: number,
  noZoom?: boolean,
  message?: Message.message,
  pushDocumentSize?: boolean,
  photoSize?: ReturnType<typeof choosePhotoSize>,
  size?: MediaSize,
  noMinSize?: boolean
}) {
  const _isWebDocument = isWebDocument(photo);
  if(!photoSize && !size && photo) {
    photoSize = choosePhotoSize(photo, boxWidth, boxHeight, undefined, pushDocumentSize);
  }

  const isDocument = photo?._ === 'document';
  if(size) {

  } else if(isDocument || _isWebDocument) {
    size = makeMediaSize(
      photo.w || (photoSize as PhotoSize.photoSize).w || 512,
      photo.h || (photoSize as PhotoSize.photoSize).h || 512
    );
  } else {
    size = makeMediaSize(
      (photoSize as PhotoSize.photoSize).w || 100,
      (photoSize as PhotoSize.photoSize).h || 100
    );
  }

  const originalSize = size;
  let boxSize = makeMediaSize(boxWidth, boxHeight);

  boxSize = size = size.aspect(boxSize, noZoom);

  let isFit = true;
  if(!noMinSize && (!isDocument || photo.type === 'video' || photo.type === 'gif' || _isWebDocument)) {
    const minSideSize = MIN_SIDE_SIZE;
    if(boxSize.width < minSideSize && boxSize.height < minSideSize) { // make at least one side this big
      boxSize = size = size.aspectCovered(makeMediaSize(minSideSize, minSideSize));
    }

    if(message &&
      (message.message ||
        message.factcheck ||
        message.reply_to_mid ||
        (message.media as MessageMedia.messageMediaWebPage).webpage ||
        (message.replies && message.replies.pFlags.comments && message.replies.channel_id && message.replies.channel_id.toChatId() !== REPLIES_HIDDEN_CHANNEL_ID)
      )
    ) { // make sure that bubble block is human-readable
      if(boxSize.width < EXPAND_TEXT_WIDTH) {
        boxSize = makeMediaSize(EXPAND_TEXT_WIDTH, boxSize.height);
        isFit = false;
      }
    }

    if(boxSize.width < MIN_IMAGE_WIDTH && message) { // if image is too narrow
      boxSize = makeMediaSize(MIN_IMAGE_WIDTH, boxSize.height);
      isFit = false;
    }
  }

  element.style.width = boxSize.width + 'px';
  element.style.height = boxSize.height + 'px';

  return {photoSize, size, originalSize, isFit};
}
