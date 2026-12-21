import type {Document, InputFileLocation, Message, Photo, PhotoSize} from '@layer';
import {MIME_TYPE_EXTENSION_MAP} from '@environment/mimeTypeMap';
import getDocumentInputFileLocation from '@appManagers/utils/docs/getDocumentInputFileLocation';
import getPhotoDownloadOptions from '@appManagers/utils/photos/getPhotoDownloadOptions';
import getFileMimeType from '@helpers/files/getFileMimeType';
import {fileNameFromUserString} from '@helpers/string/bidiControls';
import {documentInfo} from '@/tests/api/chatArchiveFormat';

export type MediaFile = {
  // unique within the chat: it starts with the message id
  name: string,
  dcId: number,
  size?: number,
  location: InputFileLocation
};

// a file name is at most 255 bytes on Linux: this leaves room for the message id and a -N before the extension
const NAME_BYTES = 200;

function safeFileName(name: string) {
  const safe = fileNameFromUserString(name).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  if(Buffer.byteLength(safe) <= NAME_BYTES) return safe;
  const ext = safe.match(/\.[^.]{1,10}$/)?.[0] ?? '';
  const stem = Array.from(safe.slice(0, safe.length - ext.length));
  while(stem.length && Buffer.byteLength(stem.join('') + ext) > NAME_BYTES) stem.pop();
  return stem.join('') + ext;
}


/**
 * What a message carries that can be downloaded: its photo (the largest size) or document, and the photos and
 * documents of its rich message. Link previews, stories, paid and game media are left out, and so is media that
 * destroys itself once seen, which the client stops showing, and everything of a protected message or chat
 * (`noForwards`: it restricts saving content) — stricter than the client's canSaveMessageMedia, which needs the
 * documents' types that only the managers' processing sets.
 */
export function mediaFiles(message: Message.message, noForwards?: boolean): MediaFile[] {
  if(noForwards || message.pFlags.noforwards) return [];
  const files: MediaFile[] = [];
  const taken = new Set<string>();
  // as a case- and normalization-insensitive file system (macOS) compares names
  const key = (name: string) => name.normalize('NFC').toLowerCase();

  const add = (base: string, file: Omit<MediaFile, 'name'>) => {
    const dot = base.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
    let name = `${message.id}-${base}`;
    for(let i = 2; taken.has(key(name)); ++i) name = `${message.id}-${stem}-${i}${ext}`;
    taken.add(key(name));
    files.push({name, ...file});
  };

  const addPhoto = (photo?: Photo) => {
    if(photo?._ !== 'photo') return;
    let best: PhotoSize.photoSize | PhotoSize.photoSizeProgressive | undefined;
    for(const size of photo.sizes) {
      if((size._ === 'photoSize' || size._ === 'photoSizeProgressive') && (!best || size.w * size.h > best.w * best.h)) {
        best = size;
      }
    }
    if(!best) return;

    const {dcId, location, size} = getPhotoDownloadOptions(photo, best);
    add('photo.jpg', {
      dcId,
      location: location as InputFileLocation,
      size: size ?? (best._ === 'photoSizeProgressive' ? best.sizes[best.sizes.length - 1] : undefined)
    });
  };

  const addDocument = (doc?: Document) => {
    if(doc?._ !== 'document') return;
    const {kind, fileName} = documentInfo(doc);
    add((fileName && safeFileName(fileName)) || `${kind.toLowerCase().replace(/ /g, '-')}.${MIME_TYPE_EXTENSION_MAP[getFileMimeType(doc) as MTMimeType] ?? 'bin'}`, {
      dcId: doc.dc_id,
      size: Number(doc.size) || undefined,
      location: getDocumentInputFileLocation(doc, '')
    });
  };

  const media = message.media;
  if(media?._ === 'messageMediaPhoto' && !media.ttl_seconds) {
    addPhoto(media.photo);
    addDocument(media.video);
  }
  else if(media?._ === 'messageMediaDocument' && !media.ttl_seconds) addDocument(media.document);
  message.rich_message?.photos?.forEach(addPhoto);
  message.rich_message?.documents?.forEach(addDocument);
  return files;
}
