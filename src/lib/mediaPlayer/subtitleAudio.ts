import {AudioBufferSink, CustomPathedSource, HLS, Input, MATROSKA, MP4, QTFF, UrlSource, WEBM} from 'mediabunny';
import Resampler16k, {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import {TinyAsrFileError} from '@lib/dictation/tinyasr/fileTranscription';
import {STREAM_NO_PRELOAD} from '@lib/serviceWorker/streamNoPreload';

export type SubtitleSource = string | {url: string, playlist: string};

export async function openSubtitleAudio(source: SubtitleSource, signal: AbortSignal) {
  // Recognition takes two segments of audio at a time; in an HLS rendition the player never
  // plays, the stream's read-ahead would fetch the rest of the file for nothing.
  const file = (url: string) => new UrlSource(
    /(^|\/)stream\//.test(url) ? `${url.split('?')[0]}?${STREAM_NO_PRELOAD}` : url,
    // A read made ahead that fails is made again, and reported, when its bytes are asked for.
    {maxCacheSize: 8 * 1024 * 1024, getRetryDelay: () => null, handleUnhandledError: () => {}}
  );
  // Telegram's fragmented MP4s need the playlist's byte ranges to seek without scanning from zero.
  // All ranges refer to the same document. Only fetch that document, never a URL from the playlist.
  const input = new Input({
    source: typeof source === 'string' ? file(source) :
      new CustomPathedSource(source.playlist, ({isRoot}) => file(isRoot ? source.playlist : source.url)),
    formats: typeof source === 'string' ? [MP4, QTFF, WEBM, MATROSKA] : [HLS, MP4]
  });
  signal.addEventListener('abort', () => input.dispose(), {once: true});
  const track = await input.getPrimaryAudioTrack();
  if(!track) throw new TinyAsrFileError('no-speech');
  if(!await track.canDecode()) throw new TinyAsrFileError('engine');
  const sink = new AudioBufferSink(track);

  return async(start: number, end: number, signal: AbortSignal) => {
    const pcm = new Float32Array(Math.ceil((end - start) * TINYASR_SAMPLE_RATE));
    let position = 0;
    let resampler: Resampler16k | undefined;
    let next = 0;
    // Timestamp each continuous run separately: gaps in the audio track are silence, not a shorter video.
    const buffers = sink.buffers(start, end);
    // Ends the read at once: a seek must not leave the old position's packets queued ahead of the new one's.
    const stop = (): void => {
      buffers.return(undefined);
    };
    signal.addEventListener('abort', stop, {once: true});
    for await (const {buffer, timestamp} of buffers) {
      signal.throwIfAborted();
      if(!resampler || Math.abs(timestamp - next) > 0.01) {
        resampler?.flush();
        position = Math.round((timestamp - start) * TINYASR_SAMPLE_RATE);
        resampler = new Resampler16k(buffer.sampleRate, (chunk) => {
          const from = Math.max(0, -position);
          const to = Math.min(chunk.length, pcm.length - position);
          if(to > from) pcm.set(chunk.subarray(from, to), position + from);
          position += chunk.length;
        });
      }
      next = timestamp + buffer.duration;
      resampler.process(Array.from({length: buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i)));
    }

    signal.removeEventListener('abort', stop);
    signal.throwIfAborted();
    resampler?.flush();
    return pcm;
  };
}
