import type {Message, MessageMedia, RichMessage} from '@layer';
import {flattenRichMessageContent} from '@lib/richMessage';
import {
  ArchiveContext,
  PeerRef,
  archiveMessage,
  collectTopics,
  isDoneStale,
  markDone,
  mergeArchivedMessage,
  parsePeerSpec,
  renderLine,
  renderText,
  renderTranscripts
} from '@/tests/api/chatArchiveFormat';
import {mediaFiles} from '@/tests/api/chatArchiveMedia';
import referencePhoto from '@/tests/helpers/referencePhoto';

function makeContext(): ArchiveContext {
  const self = {key: 'user1', name: 'Me'};
  const chat = {key: 'user2', name: 'Alice'};
  return {
    peers: new Map<string, PeerRef>([[self.key, self], [chat.key, chat], ['user3', {key: 'user3', name: 'Bob', username: 'bob'}]]),
    chat,
    self
  };
}

const message = (props: Partial<Message.message>): Message.message => ({
  _: 'message',
  id: 10,
  date: 1758700000,
  message: '',
  peer_id: {_: 'peerUser', user_id: 2},
  pFlags: {},
  ...props
});

describe('chat archive format', () => {
  test('parses every way a peer is named', () => {
    expect(parsePeerSpec('-1001234567890')).toEqual({kind: 'channel', id: '1234567890'});
    expect(parsePeerSpec('-1234567890')).toEqual({kind: 'chatOrChannel', id: '1234567890'});
    expect(parsePeerSpec('https://web.telegram.org/k/#-1234567890')).toEqual({kind: 'chatOrChannel', id: '1234567890'});
    expect(parsePeerSpec('https://t.me/c/1234567890/55')).toEqual({kind: 'channel', id: '1234567890'});
    expect(parsePeerSpec('t.me/durov')).toEqual({kind: 'username', username: 'durov'});
    expect(parsePeerSpec('@durov')).toEqual({kind: 'username', username: 'durov'});
    expect(parsePeerSpec('777000')).toEqual({kind: 'user', id: '777000'});
    expect(parsePeerSpec('me')).toEqual({kind: 'self'});
    expect(() => parsePeerSpec('???')).toThrow();
  });

  test('keeps link targets, offsets counted in UTF-16', () => {
    const text = '🙂 see docs here';
    const offset = text.indexOf('docs');
    expect(renderText(text, [{_: 'messageEntityTextUrl', offset, length: 4, url: 'https://x.y'}]))
    .toBe('🙂 see [docs](https://x.y) here');
  });

  test('attributes senders without from_id', () => {
    const ctx = makeContext();
    expect(archiveMessage(message({}), ctx).from!.name).toBe('Alice');
    expect(archiveMessage(message({pFlags: {out: true}}), ctx).from!.name).toBe('Me');
    expect(archiveMessage(message({from_id: {_: 'peerUser', user_id: 3}}), ctx).from).toEqual({key: 'user3', name: 'Bob', username: 'bob'});
  });

  test('reads the text of a rich message out of its blocks', () => {
    const ctx = makeContext();
    const richMessage: RichMessage = {
      _: 'richMessage',
      pFlags: {},
      photos: [],
      documents: [],
      blocks: [
        {_: 'pageBlockHeader', text: {_: 'textPlain', text: 'Sessions'}},
        {_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [
          {_: 'textPlain', text: 'See '},
          {_: 'textUrl', text: {_: 'textPlain', text: 'the spec'}, url: 'https://x.y', webpage_id: 0}
        ]}},
        {_: 'pageBlockList', items: [{_: 'pageListItemText', pFlags: {}, text: {_: 'textPlain', text: 'step one'}}]}
      ]
    };

    expect(archiveMessage(message({rich_message: richMessage}), ctx).text).toBeUndefined();

    ctx.flattenRichMessage = (rich) => flattenRichMessageContent(rich);
    const rich = archiveMessage(message({rich_message: richMessage}), ctx);
    expect(rich.text).toBe('Sessions\nSee [the spec](https://x.y)\n- step one');

    const empty = markDone(archiveMessage(message({rich_message: richMessage}), {...ctx, flattenRichMessage: undefined}), 'spec read');
    const filled = mergeArchivedMessage(empty, rich);
    expect(filled.text).toBe(rich.text);
    expect(filled.done!.note).toBe('spec read');
    expect(isDoneStale(filled)).toBe(false);
  });

  test('describes service messages and forum topics', () => {
    const ctx = makeContext();
    const joined = archiveMessage({
      _: 'messageService',
      id: 5,
      date: 1758700000,
      peer_id: {_: 'peerChannel', channel_id: 9},
      from_id: {_: 'peerUser', user_id: 3},
      pFlags: {},
      action: {_: 'messageActionChatAddUser', users: [3]}
    }, ctx);
    expect(joined.service).toBe('joined the group');

    const created = archiveMessage({
      _: 'messageService',
      id: 7,
      date: 1758700000,
      peer_id: {_: 'peerChannel', channel_id: 9},
      from_id: {_: 'peerUser', user_id: 3},
      pFlags: {},
      action: {_: 'messageActionTopicCreate', title: 'Bugs', icon_color: 0, pFlags: {}}
    }, ctx);
    const inTopic = archiveMessage(message({
      id: 8,
      reply_to: {_: 'messageReplyHeader', reply_to_msg_id: 7, pFlags: {forum_topic: true}}
    }), ctx);
    expect(inTopic.topicId).toBe(7);
    expect(collectTopics([joined, created, inTopic])).toEqual({7: 'Bugs'});
  });

  test('keeps a record read again unless the message was edited, and its mark either way', () => {
    const ctx = makeContext();
    const reactions = (count: number): Partial<Message.message> => ({
      reactions: {_: 'messageReactions', pFlags: {}, results: [{_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count}]}
    });
    const stored = markDone(archiveMessage(message({message: 'build X', ...reactions(1)}), ctx), 'X shipped', '2026-09-24T00:00:00.000Z');

    const reread = mergeArchivedMessage(stored, archiveMessage(message({message: 'build X', ...reactions(3)}), ctx));
    expect(reread.text).toBe('build X');
    expect(reread.reactions).toEqual({'👍': 3});
    expect(reread.done).toEqual({at: '2026-09-24T00:00:00.000Z', note: 'X shipped'});
    expect(isDoneStale(reread)).toBe(false);

    const edited = mergeArchivedMessage(reread, archiveMessage(message({
      message: 'build X and Y',
      edit_date: 1758700500,
      pFlags: {edit_hide: true}
    }), ctx));
    expect(edited.text).toBe('build X and Y');
    expect(edited.editTs).toBe(1758700500);
    expect(edited.editDate).toBeUndefined();
    expect(isDoneStale(edited)).toBe(true);
    expect(isDoneStale(markDone(edited))).toBe(false);

    const legacy = markDone({...archiveMessage(message({message: 'old', edit_date: 1758700400}), ctx), editTs: undefined});
    expect(isDoneStale(legacy)).toBe(false);
    const legacyReread = mergeArchivedMessage(legacy, archiveMessage(message({message: 'old', edit_date: 1758700400}), ctx));
    expect(isDoneStale(legacyReread)).toBe(false);

    expect(mergeArchivedMessage({...stored, deleted: true}, archiveMessage(message({message: 'build X'}), ctx)).deleted).toBeUndefined();

    const whole = mergeArchivedMessage(stored, archiveMessage(message({message: 'build X, then Y'}), ctx));
    expect(whole.text).toBe('build X, then Y');
    expect(isDoneStale(whole)).toBe(false);
  });

  test('shows done marks in the transcript', () => {
    const ctx = makeContext();
    const done = markDone(archiveMessage(message({message: 'do it'}), ctx), 'done in abc123');
    expect(renderLine(done, '10:00')).toBe('#10 10:00 ✔(done in abc123) Alice: do it');
    expect(renderLine({...done, editTs: 1758700500}, '10:00')).toContain('#10 10:00 ✔?(done in abc123) Alice');
    expect(renderLine(archiveMessage(message({message: 'do it'}), ctx), '10:00')).toBe('#10 10:00 Alice: do it');
  });

  test('renders a transcript by month and day', () => {
    const ctx = makeContext();
    const first = archiveMessage(message({id: 1, date: Date.UTC(2026, 7, 31, 23, 0) / 1000, message: 'bye\nAugust'}), ctx);
    const second = archiveMessage(message({
      id: 2,
      date: Date.UTC(2026, 8, 1, 9, 5) / 1000,
      message: 'hi',
      pFlags: {out: true},
      reply_to: {_: 'messageReplyHeader', reply_to_msg_id: 1, pFlags: {}},
      reactions: {_: 'messageReactions', pFlags: {}, results: [{_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 2}]}
    }), ctx);

    const months = renderTranscripts([first, second], {title: 'Alice', timeZone: 'UTC'});
    expect([...months.keys()]).toEqual(['2026-08', '2026-09']);
    expect(months.get('2026-08')).toContain('## 2026-08-31, Monday\n\n#1 23:00 Alice: bye\n    August');
    expect(months.get('2026-09')).toContain('#2 09:05 Me ↩1: hi  {👍2}');
  });

  test('lists the files of a message: the largest photo size, documents by name, a rich message\'s own', () => {
    const photo = (id: string, ttl_seconds?: number): Message.message['media'] => ({
      _: 'messageMediaPhoto',
      pFlags: {},
      ttl_seconds,
      photo: {
        ...referencePhoto(id, [1]),
        sizes: [
          {_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array(1)},
          {_: 'photoSize', type: 'm', w: 320, h: 240, size: 10},
          {_: 'photoSizeProgressive', type: 'y', w: 1280, h: 960, sizes: [100, 400, 900]},
          {_: 'photoSize', type: 'x', w: 800, h: 600, size: 300}
        ]
      }
    });
    const doc = (id: number, attributes: any[], mime_type = 'application/octet-stream'): any => ({
      _: 'document', pFlags: {}, id, access_hash: 1, file_reference: [1], date: 0, mime_type, size: 5000, dc_id: 4, attributes
    });

    const [photoFile] = mediaFiles(message({media: photo('7')}));
    expect(photoFile).toMatchObject({name: '10-photo.jpg', dcId: 2, size: 900});
    expect(photoFile.location).toMatchObject({_: 'inputPhotoFileLocation', id: '7', thumb_size: 'y'});
    expect(mediaFiles(message({media: photo('7', 10)}))).toEqual([]);
    expect(mediaFiles(message({media: photo('7'), pFlags: {noforwards: true}}))).toEqual([]);
    const live = mediaFiles(message({media: {
      ...photo('7') as MessageMedia.messageMediaPhoto,
      video: doc(11, [{_: 'documentAttributeVideo', pFlags: {}, duration: 2, w: 1, h: 1}], 'video/mp4')
    }}));
    expect(live.map((file) => file.name)).toEqual(['10-photo.jpg', '10-video.mp4']);
    expect(mediaFiles(message({media: photo('7')}), true)).toEqual([]);

    const named = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(8, [{_: 'documentAttributeFilename', file_name: '../a/b:c.png'}])}}));
    expect(named.map((file) => file.name)).toEqual(['10-_a_b_c.png']);
    const [bidi] = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(8, [{_: 'documentAttributeFilename', file_name: 'Invoice-‮fdp.exe'}])}}));
    expect(bidi.name).toBe('10-Invoice-_fdp.exe');
    expect(named[0]).toMatchObject({dcId: 4, size: 5000, location: {_: 'inputDocumentFileLocation', id: 8, thumb_size: ''}});
    const [long] = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(8, [{_: 'documentAttributeFilename', file_name: '文'.repeat(90) + '.pdf'}])}}));
    expect(Buffer.byteLength(long.name)).toBeLessThanOrEqual(255);
    expect(long.name).toMatch(/^10-文+\.pdf$/);

    const flac = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(9, [], 'Audio/X-FLAC')}}));
    expect(flac.map((file) => file.name)).toEqual(['10-file.flac']);

    const voice = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(9, [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 3}], 'audio/ogg')}}));
    expect(voice.map((file) => file.name)).toEqual(['10-voice.ogg']);
    const gif = mediaFiles(message({media: {_: 'messageMediaDocument', pFlags: {}, document: doc(9, [
      {_: 'documentAttributeVideo', pFlags: {}, duration: 1, w: 1, h: 1},
      {_: 'documentAttributeAnimated'}
    ], 'video/mp4')}}));
    expect(gif.map((file) => file.name)).toEqual(['10-gif.mp4']);

    const rich = mediaFiles(message({
      media: photo('1'),
      rich_message: {_: 'richMessage', pFlags: {}, blocks: [], photos: [(photo('2') as any).photo], documents: [doc(3, [{_: 'documentAttributeFilename', file_name: 'photo.jpg'}])]}
    }));
    expect(rich.map((file) => file.name)).toEqual(['10-photo.jpg', '10-photo-2.jpg', '10-photo-3.jpg']);
    const composed = mediaFiles(message({
      rich_message: {_: 'richMessage', pFlags: {}, blocks: [], photos: [], documents: [
        doc(4, [{_: 'documentAttributeFilename', file_name: 'Café.txt'}]),
        doc(5, [{_: 'documentAttributeFilename', file_name: 'café.txt'}])
      ]}
    }));
    expect(composed.map((file) => file.name)).toEqual(['10-Café.txt', '10-café-2.txt']);

    expect(mediaFiles(message({media: {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPageEmpty', id: 1}}}))).toEqual([]);

    const ctx = makeContext();
    const withFiles = {...archiveMessage(message({message: 'look', media: photo('7')}), ctx), files: ['media/10-photo.jpg']};
    expect(renderLine(withFiles, '10:00')).toBe('#10 10:00 Alice: [photo] 📎 media/10-photo.jpg look');
  });
});
