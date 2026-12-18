/** CR and CRLF line breaks as LF, as a text paste lays its lines */
export default function normalizeLineBreaks(text: string) {
  return text.replace(/\r\n?/g, '\n');
}
