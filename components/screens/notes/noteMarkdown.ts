/**
 * Tiny, dependency-free markdown subset for notes (kept identical to the web app's
 * src/pages/notes/noteMarkdown.ts).
 *
 * Supported: `# / ## / ###` headings, `- [ ]` / `- [x]` checklists (tap to toggle), `-`/`*` bullets,
 * `1.` numbered lists, `> quote`, `---` rules and inline **bold**, *italic*, ~~strike~~, `code`.
 * The note itself stays plain text, so clients without a renderer still see readable text.
 */

export type InlineSegment = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
};

export type NoteBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; segments: InlineSegment[]; line: number }
  | { kind: 'task'; checked: boolean; segments: InlineSegment[]; line: number; indent: number }
  | { kind: 'bullet'; segments: InlineSegment[]; line: number; indent: number }
  | { kind: 'ordered'; marker: string; segments: InlineSegment[]; line: number; indent: number }
  | { kind: 'quote'; segments: InlineSegment[]; line: number }
  | { kind: 'rule'; line: number }
  | { kind: 'text'; segments: InlineSegment[]; line: number }
  | { kind: 'blank'; line: number };

const TASK_RE = /^(\s*)[-*+]\s+\[([ xX])\](?:\s(.*))?$/;
const BULLET_RE = /^(\s*)[-*+•]\s+(.*)$/;
const ORDERED_RE = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
const HEADING_RE = /^(#{1,3})\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;
const RULE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
// **bold**, ~~strike~~, `code`, *italic* (the italic form needs non-space characters next to the stars,
// so "5 * 3 * 2" stays plain text).
const INLINE_RE = /\*\*([^*\n]+?)\*\*|~~([^~\n]+?)~~|`([^`\n]+?)`|\*([^*\s](?:[^*\n]*?[^*\s])?)\*/g;

const stripCarriageReturn = (line: string) => (line.endsWith('\r') ? line.slice(0, -1) : line);

const indentLevel = (spaces: string) => Math.min(3, Math.floor(spaces.replace(/\t/g, '  ').length / 2));

export const parseInline = (text: string): InlineSegment[] => {
  const segments: InlineSegment[] = [];
  let lastIndex = 0;
  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) segments.push({ text: text.slice(lastIndex, match.index) });
    if (match[1] !== undefined) segments.push({ text: match[1], bold: true });
    else if (match[2] !== undefined) segments.push({ text: match[2], strike: true });
    else if (match[3] !== undefined) segments.push({ text: match[3], code: true });
    else if (match[4] !== undefined) segments.push({ text: match[4], italic: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) segments.push({ text: text.slice(lastIndex) });
  return segments;
};

export const parseNoteBlocks = (content: string): NoteBlock[] => {
  const lines = (content || '').split('\n');
  return lines.map<NoteBlock>((rawLine, line) => {
    const value = stripCarriageReturn(rawLine);
    if (!value.trim()) return { kind: 'blank', line };
    let match = TASK_RE.exec(value);
    if (match) {
      return { kind: 'task', checked: match[2] !== ' ', segments: parseInline(match[3] || ''), line, indent: indentLevel(match[1]) };
    }
    if (RULE_RE.test(value)) return { kind: 'rule', line };
    match = HEADING_RE.exec(value);
    if (match) return { kind: 'heading', level: match[1].length as 1 | 2 | 3, segments: parseInline(match[2]), line };
    match = BULLET_RE.exec(value);
    if (match) return { kind: 'bullet', segments: parseInline(match[2]), line, indent: indentLevel(match[1]) };
    match = ORDERED_RE.exec(value);
    if (match) return { kind: 'ordered', marker: match[2], segments: parseInline(match[3]), line, indent: indentLevel(match[1]) };
    match = QUOTE_RE.exec(value);
    if (match) return { kind: 'quote', segments: parseInline(match[1]), line };
    return { kind: 'text', segments: parseInline(value), line };
  });
};

/** Flips `[ ]` <-> `[x]` on the given (0-based) line. Returns the content unchanged if it is not a task line. */
export const toggleTaskLine = (content: string, line: number): string => {
  const lines = content.split('\n');
  const current = lines[line];
  if (current === undefined || !TASK_RE.test(stripCarriageReturn(current))) return content;
  lines[line] = current.replace(/\[([ xX])\]/, (_full, mark: string) => (mark === ' ' ? '[x]' : '[ ]'));
  return lines.join('\n');
};

export const getTaskStats = (content: string) => {
  let total = 0;
  let done = 0;
  for (const rawLine of (content || '').split('\n')) {
    const match = TASK_RE.exec(stripCarriageReturn(rawLine));
    if (!match) continue;
    total += 1;
    if (match[2] !== ' ') done += 1;
  }
  return { total, done };
};

export const hasMarkdownSyntax = (content: string) =>
  parseNoteBlocks(content).some((block) =>
    block.kind === 'task' || block.kind === 'heading' || block.kind === 'bullet' || block.kind === 'ordered' ||
    ('segments' in block && block.segments.some((segment) => segment.bold || segment.italic || segment.code || segment.strike)));

export const stripInline = (text: string) => parseInline(text).map((segment) => segment.text).join('');

/** Plain-text preview of a note (list markers become symbols, inline markers disappear). */
export const toPlainPreview = (content: string) =>
  parseNoteBlocks(content)
    .map((block) => {
      if (block.kind === 'blank') return '';
      if (block.kind === 'rule') return '—';
      const text = block.segments.map((segment) => segment.text).join('');
      if (block.kind === 'task') return `${block.checked ? '☑' : '☐'} ${text}`;
      if (block.kind === 'bullet') return `• ${text}`;
      if (block.kind === 'ordered') return `${block.marker}. ${text}`;
      return text;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// ---------------------------------------------------------------------------------------------
// Editor helpers (toolbar buttons). They work on plain strings + selection offsets so the same
// logic serves the web textarea and the mobile TextInput.
// ---------------------------------------------------------------------------------------------

export type LineFormat = 'task' | 'bullet' | 'heading';

export type EditResult = { content: string; selectionStart: number; selectionEnd: number };

const LINE_FORMAT_RE: Record<LineFormat, RegExp> = {
  task: /^(\s*)[-*+]\s+\[[ xX]\]\s?/,
  bullet: /^(\s*)[-*+•]\s+(?!\[[ xX]\])/,
  heading: /^()#{1,3}\s+/,
};
const LINE_FORMAT_PREFIX: Record<LineFormat, string> = { task: '- [ ] ', bullet: '- ', heading: '# ' };
const ANY_PREFIX_RE = /^(\s*)(?:[-*+•]\s+\[[ xX]\]\s?|[-*+•]\s+|\d{1,3}[.)]\s+|#{1,3}\s+)/;

/** Adds (or, when every selected line already has it, removes) a line prefix such as `- [ ] `. */
export const toggleLineFormat = (content: string, selectionStart: number, selectionEnd: number, format: LineFormat): EditResult => {
  const start = Math.max(0, Math.min(selectionStart, content.length));
  const end = Math.max(start, Math.min(selectionEnd, content.length));
  const blockStart = content.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = content.indexOf('\n', end);
  const blockEnd = nextBreak === -1 ? content.length : nextBreak;
  const lines = content.slice(blockStart, blockEnd).split('\n');
  const formatRe = LINE_FORMAT_RE[format];
  const candidates = lines.filter((line) => line.trim() || lines.length === 1);
  const removing = candidates.length > 0 && candidates.every((line) => formatRe.test(line));
  const nextLines = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    if (removing) return line.replace(formatRe, '$1');
    const stripped = line.replace(ANY_PREFIX_RE, '$1');
    const indent = /^\s*/.exec(stripped)?.[0] ?? '';
    return format === 'heading'
      ? `${LINE_FORMAT_PREFIX.heading}${stripped.trimStart()}`
      : `${indent}${LINE_FORMAT_PREFIX[format]}${stripped.slice(indent.length)}`;
  });
  const replaced = nextLines.join('\n');
  const nextContent = content.slice(0, blockStart) + replaced + content.slice(blockEnd);
  const delta = replaced.length - (blockEnd - blockStart);
  if (start === end && lines.length === 1) {
    const caret = Math.max(blockStart, Math.min(blockStart + replaced.length, end + delta));
    return { content: nextContent, selectionStart: caret, selectionEnd: caret };
  }
  return { content: nextContent, selectionStart: blockStart, selectionEnd: blockStart + replaced.length };
};

/** Wraps the selection in a marker (`**`, `*`, …); with no selection inserts the pair and puts the caret inside. */
export const wrapSelection = (content: string, selectionStart: number, selectionEnd: number, marker: string): EditResult => {
  const start = Math.max(0, Math.min(selectionStart, content.length));
  const end = Math.max(start, Math.min(selectionEnd, content.length));
  const selected = content.slice(start, end);
  const nextContent = `${content.slice(0, start)}${marker}${selected}${marker}${content.slice(end)}`;
  return selected
    ? { content: nextContent, selectionStart: start, selectionEnd: end + marker.length * 2 }
    : { content: nextContent, selectionStart: start + marker.length, selectionEnd: start + marker.length };
};

/**
 * When Enter is pressed on a list line, continues the list (`- [ ] `, `- `, `2. `). On an empty list item
 * it removes the marker instead. Returns null when the line is not a list line.
 */
export const continueListOnEnter = (content: string, caret: number): EditResult | null => {
  const lineStart = content.lastIndexOf('\n', caret - 1) + 1;
  const line = content.slice(lineStart, caret);
  const task = /^(\s*)[-*+]\s+\[[ xX]\]\s?(.*)$/.exec(line);
  const bullet = task ? null : /^(\s*)([-*+•])\s+(.*)$/.exec(line);
  const ordered = task || bullet ? null : /^(\s*)(\d{1,3})([.)])\s+(.*)$/.exec(line);
  let prefix = '';
  let body = '';
  if (task) { prefix = `${task[1]}- [ ] `; body = task[2]; }
  else if (bullet) { prefix = `${bullet[1]}${bullet[2]} `; body = bullet[3]; }
  else if (ordered) { prefix = `${ordered[1]}${Number(ordered[2]) + 1}${ordered[3]} `; body = ordered[4]; }
  else return null;
  if (!body.trim()) {
    const nextContent = content.slice(0, lineStart) + content.slice(caret);
    return { content: nextContent, selectionStart: lineStart, selectionEnd: lineStart };
  }
  const insert = `\n${prefix}`;
  const nextContent = content.slice(0, caret) + insert + content.slice(caret);
  return { content: nextContent, selectionStart: caret + insert.length, selectionEnd: caret + insert.length };
};
