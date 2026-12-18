// The small Markdown subset the assistant's answers use, parsed to plain data so it can be rendered
// as React elements (never as HTML).

export type Inline =
  | string
  | { type: 'bold' | 'italic'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'cite'; index: number };

export type Block =
  | { type: 'p' | 'heading' | 'quote'; text: string }
  | { type: 'list'; items: string[] };

/** Paragraphs, `- ` bullets, `> ` quotes and `#` headings. Consecutive lines of the same kind form one block. */
export function parseBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  for (const raw of content.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { open = null; continue; }
    const bullet = /^[-*•]\s+(.*)$/.exec(line), heading = /^#{1,6}\s+(.*)$/.exec(line), quote = /^>\s?(.*)$/.exec(line);
    if (bullet) {
      if (open?.type === 'list') open.items.push(bullet[1]!);
      else blocks.push(open = { type: 'list', items: [bullet[1]!] });
    } else if (heading) {
      blocks.push({ type: 'heading', text: heading[1]! });
      open = null;
    } else if (open && (open.type === 'quote' || (open.type === 'p' && !quote))) {
      // A plain line right after a quote line continues the quote (Markdown's lazy continuation).
      open.text += `\n${quote ? quote[1]! : line}`;
    } else {
      blocks.push(open = { type: quote ? 'quote' : 'p', text: quote ? quote[1]! : line });
    }
  }
  return blocks;
}

// `_italic_` only counts at word boundaries, so identifiers such as ANTHROPIC_API_KEY stay intact.
const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)|\[(\d+)\]/g;

/** `**bold**`, `_italic_`, `` `code` `` and `[n]` citation markers. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push({ type: 'bold', children: parseInline(m[1]) });
    else if (m[2] !== undefined) out.push({ type: 'code', text: m[2] });
    else if (m[3] !== undefined) out.push({ type: 'italic', children: parseInline(m[3]) });
    else out.push({ type: 'cite', index: Number(m[4]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
