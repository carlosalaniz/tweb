// A search string on a `stream/` URL: the service worker reads 20 MiB ahead of what a stream is asked for, for a
// player's sake; this asks it for the requested range alone.
export const STREAM_NO_PRELOAD = '_noPreload';
