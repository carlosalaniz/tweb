import forEachReverse from '@helpers/array/forEachReverse';
import SDPMediaSection from '@lib/calls/sdp/mediaSection';
import {UpdateGroupCallConnectionData, Codec} from '@lib/calls/types';
import {logger} from '@lib/logger';
import {VIDEO_RTP_CLOCKRATE} from '@lib/calls/constants';
import ANSWER_SERVER_OFFERS from '@lib/calls/answerServerOffers';
import {filterReceivableVideoPayloadTypes} from '@lib/calls/p2P/utils';

const log = logger('SDP');

export default function filterServerCodecs(mainChannels: SDPMediaSection[], data: UpdateGroupCallConnectionData) {
  // ! Need to filter server's extmap for Firefox
  const performExtmap = (channel: typeof mainChannels[0]) => {
    const out: {[id: string]: string | null} = {};
    const extmap = channel.attributes.get('extmap');
    extmap.forEach((extmap) => {
      const id = extmap.key.split('/', 1)[0];
      out[id] = extmap.value;
    });

    return out;
  };

  const codecsToPerform: [Codec, 'audio' | 'video'][] = [];
  for(const type of ['audio', 'video'] as const) {
    const codec = data[type];
    if(codec) {
      codecsToPerform.push([codec, type]);
    }
  }

  // Our offer lists the server's codecs in the sections of others' video (fixLocalOffer), and WebRTC rejects it whole
  // over one it cannot decode: the server lists AV1, which not every Safari has. Firefox picks from the server's offer
  // itself (ANSWER_SERVER_OFFERS).
  if(!ANSWER_SERVER_OFFERS && data.video) {
    data.video['payload-types'] = filterReceivableVideoPayloadTypes(data.video['payload-types']);
  }

  codecsToPerform.forEach(([codec, type]) => {
    const channel = mainChannels.find((line) => line.mediaType === type);
    if(!channel) {
      return;
    }

    // An answer to our offer may only use the extensions under its numbers; Firefox answers the server's offer
    // instead (ANSWER_SERVER_OFFERS) and takes the server's numbers.
    if(!ANSWER_SERVER_OFFERS) {
      const extmap = performExtmap(channel);
      forEachReverse(codec['rtp-hdrexts'], (value, index, arr) => {
        if(extmap[value.id] !== value.uri) {
          arr.splice(index, 1);
          log('filtered extmap', value, index, type);
        }
      });
    }

    // The server gives its video codecs a 9000 Hz clock; RTP video runs at 90 kHz, and Firefox matches a codec
    // by its rate too (Chrome by its name only), so it would find none in common.
    if(type === 'video') {
      codec['payload-types'].forEach((payloadType) => {
        payloadType.clockrate = VIDEO_RTP_CLOCKRATE;
      });
    }
  });
}
