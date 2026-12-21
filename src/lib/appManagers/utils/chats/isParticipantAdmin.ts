import {ChannelParticipant, ChatParticipant} from '@layer';

export type ParticipantCreator = Extract<
  ChatParticipant | ChannelParticipant,
  {_: 'channelParticipantCreator' | 'chatParticipantCreator'}
>;

export type ParticipantAdmin = Extract<
  ChatParticipant | ChannelParticipant,
  {_: 'channelParticipantCreator' | 'chatParticipantCreator' | 'channelParticipantAdmin' | 'chatParticipantAdmin'}
>;

export const participantCreatorPredicates: Set<(ChannelParticipant | ChatParticipant)['_']> = new Set([
  'channelParticipantCreator',
  'chatParticipantCreator'
]);

export const participantAdminPredicates: Set<(ChannelParticipant | ChatParticipant)['_']> = new Set([
  ...Array.from(participantCreatorPredicates),
  'channelParticipantAdmin',
  'chatParticipantAdmin'
]);

export const isParticipantCreator = (
  participant: ChatParticipant | ChannelParticipant | undefined
): participant is ParticipantCreator =>
  !!participant && participantCreatorPredicates.has(participant._);

export const isParticipantAdmin = (
  participant: ChatParticipant | ChannelParticipant | undefined
): participant is ParticipantAdmin =>
  !!participant && participantAdminPredicates.has(participant._);
