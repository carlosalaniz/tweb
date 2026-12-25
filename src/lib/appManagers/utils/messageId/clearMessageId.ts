import {MESSAGE_ID_OFFSET} from '@appManagers/constants';

export default function clearMessageId(messageId: number, toServer?: boolean): number;
export default function clearMessageId(messageId: number | undefined, toServer?: boolean): number | undefined;
export default function clearMessageId(messageId: number | undefined, toServer?: boolean) {
  if(messageId === undefined) {
    return;
  }

  messageId = +messageId.toFixed(0);
  if(!toServer) {
    return messageId;
  }

  return messageId < MESSAGE_ID_OFFSET ? messageId : messageId % MESSAGE_ID_OFFSET;
}
