export default function fixFirefoxSvg(text: string) {
  const svgIndex = text.indexOf('<svg');
  if(svgIndex !== 0) {
    text = text.slice(svgIndex);
  }

  const match = text.match(/viewBox="(.+?)"/);
  if(match) {
    const [_, __, width, height] = match[1].split(' ');
    // * a function: the viewBox is the file's own text, and in a replacement string its `$'` would be the rest of the file
    text = text.replace(/>/, () => ` width="${width}" height="${height}">`);
  }
  return text.replace(/[^\x00-\x7F]/g, '');
}
