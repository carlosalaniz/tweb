const markdownTableHeader = (columns: number) => Array.from({length: columns}, (_, i) => 'c' + i).join('|');

/** A Markdown table of `columns` header cells over `rows` rows of one pipe each, which a field fills up to its width */
export function shortRowsMarkdownTable(columns: number, rows: number) {
  const header = markdownTableHeader(columns);
  return header + '\n' + header.replace(/c\d+/g, '-') + '\n|'.repeat(rows);
}
