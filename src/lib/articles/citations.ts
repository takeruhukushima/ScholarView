import type { ArticleBlock } from "@/lib/articles/blocks";

export interface BibliographyEntry {
  key: string;
  rawBibtex: string;
  title?: string;
  author?: string;
  year?: string;
  url?: string;
}

const MAX_BIB_ENTRIES = 500;

interface ParsedBibtexSpan {
  key: string;
  rawBibtex: string;
  start: number;
  end: number;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function cleanupFieldValue(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/^\{+/, "")
    .replace(/\}+$/, "")
    .replace(/^"+/, "")
    .replace(/"+$/, "")
    .trim();
}

function readField(raw: string, fieldName: string): string | undefined {
  const regex = new RegExp(`${fieldName}\\s*=\\s*(\\{[^]*?\\}|\"[^]*?\")`, "i");
  const match = raw.match(regex);
  if (!match) return undefined;
  const cleaned = cleanupFieldValue(match[1]);
  return cleaned || undefined;
}

function parseRawBibtexEntry(rawBibtex: string, key: string): BibliographyEntry {
  const title = readField(rawBibtex, "title");
  const author = readField(rawBibtex, "author");
  const year = readField(rawBibtex, "year");
  const url =
    readField(rawBibtex, "url") ||
    readField(rawBibtex, "howpublished")?.match(/https?:\/\/[^\s}]+/)?.[0];
  return { key, rawBibtex: rawBibtex.trim(), title, author, year, url };
}

function parseAuthorList(authorField: string | undefined): string[] {
  if (!authorField) return [];
  return authorField
    .split(/\s+and\s+/i)
    .map((author) => cleanupFieldValue(author))
    .filter(Boolean);
}

export function formatAuthorsForReference(authorField: string | undefined): string {
  const authors = parseAuthorList(authorField);
  if (authors.length === 0) return "Unknown author";
  if (authors.length >= 3) return `${authors[0]} et al.`;
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`;
  return authors[0];
}

export function normalizeBibliography(input: unknown): BibliographyEntry[] {
  if (!Array.isArray(input)) return [];

  const result: BibliographyEntry[] = [];
  const seen = new Set<string>();

  for (const item of input) {
    if (typeof item !== "object" || item === null) continue;
    const maybeKey = asString((item as { key?: unknown }).key)?.trim();
    const maybeRawBibtex = asString((item as { rawBibtex?: unknown }).rawBibtex)?.trim();
    if (!maybeKey || !maybeRawBibtex) continue;
    if (seen.has(maybeKey)) continue;

    seen.add(maybeKey);
    result.push(parseRawBibtexEntry(maybeRawBibtex, maybeKey));
    if (result.length >= MAX_BIB_ENTRIES) break;
  }

  return result;
}

export function compactBibliography(entries: BibliographyEntry[]): BibliographyEntry[] {
  const result: BibliographyEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const key = entry.key?.trim();
    const rawBibtex = entry.rawBibtex?.trim();
    if (!key || !rawBibtex) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ key, rawBibtex });
    if (result.length >= MAX_BIB_ENTRIES) break;
  }

  return result;
}

export function serializeBibliography(entries: BibliographyEntry[]): string {
  return JSON.stringify(compactBibliography(entries));
}

export function deserializeBibliography(raw: string): BibliographyEntry[] {
  try {
    return normalizeBibliography(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Citation syntax scanning
//
// Supported syntaxes (all normalised to the same citation-key list):
//   pandoc          [@key], [@key1; @key2], [@key1, @key2], [see @key, p. 42]
//   footnote-style  [^key], [^key1][^key2]  (only when no `[^key]:` definition exists)
//   latex           \cite{key}, \cite{key1, key2}
//   bracket         [key] (legacy bare-bracket form)
//
// Code (fenced / inline), math and link destinations are masked before
// scanning so that citation-looking text inside them is ignored.
// ---------------------------------------------------------------------------

export type CitationSyntax = "pandoc" | "footnote-style" | "latex" | "bracket";

export interface CitationItem {
  key: string;
  /** Pandoc locator / suffix such as `p. 42`. Not rendered yet, kept for export. */
  locator?: string;
}

export interface CitationOccurrence {
  keys: string[];
  start: number;
  end: number;
  raw: string;
  syntax: CitationSyntax;
  items: CitationItem[];
}

export interface CitationScanOptions {
  /**
   * Labels that have a `[^label]: ...` definition somewhere in the article.
   * Matching `[^label]` references are real footnotes, not citations.
   * Defaults to the definitions found in the scanned text itself.
   */
  footnoteLabels?: ReadonlySet<string>;
  /** Whether to report the legacy bare `[key]` form. Defaults to true. */
  includeBracket?: boolean;
}

const FENCE_OPEN_REGEX = /^ {0,3}(`{3,}|~{3,})/;
const INLINE_CODE_REGEX = /(`+)((?:(?!\n[ \t]*\n)[^`]|`(?!\1))+?)\1(?!`)/g;
const DISPLAY_MATH_REGEX = /\$\$[\s\S]+?\$\$/g;
const INLINE_MATH_REGEX = /\$(?:\\.|[^$\n])+\$/g;
const LINK_DESTINATION_REGEX = /\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"\n]*")?)\)/g;
const AUTOLINK_REGEX = /<https?:\/\/[^>\s]+>/g;
const BARE_URL_REGEX = /https?:\/\/[^\s<>()[\]]+/g;
const FOOTNOTE_DEFINITION_REGEX = /^ {0,3}\[\^([^\[\]\s]+)\]:/gm;
const CITATION_TOKEN_REGEX = /\\cite\{([^{}]*)\}|(?:\[\^[^\[\]\s]+\])+|\[([^\[\]\n]+)\]/g;
const FOOTNOTE_TOKEN_REGEX = /\[\^([^\[\]\s]+)\]/g;
const PANDOC_KEY_REGEX = /(^|\s)-?@([^\s,;@]+)/;
const BARE_KEY_REGEX = /^[A-Za-z0-9_][A-Za-z0-9_:\-]*$/;
const LOCATOR_WORDS = new Set([
  "p", "pp", "page", "pages", "chap", "chapter", "ch", "sec", "section", "fig", "figure",
  "vol", "volume", "no", "number", "para", "paragraph", "line", "lines", "col", "column",
  "art", "article", "bk", "book", "n", "note", "op", "opus", "pt", "part", "v", "verse",
  "passim", "ibid", "ff", "f", "et", "seq", "cf",
]);

function blankOut(segment: string): string {
  return segment.replace(/[^\n]/g, " ");
}

/**
 * Returns a copy of `text` (same length, same offsets) in which regions that
 * must never contain citations are replaced with spaces: fenced code blocks,
 * inline code spans, math, link destinations and URLs.
 */
export function maskNonCitationRegions(text: string): string {
  const lines = text.split("\n");
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        fence = null;
      }
      lines[i] = blankOut(line);
      continue;
    }
    const open = line.match(FENCE_OPEN_REGEX);
    if (open) {
      fence = { char: open[1][0], length: open[1].length };
      lines[i] = blankOut(line);
    }
  }

  return lines
    .join("\n")
    .replace(INLINE_CODE_REGEX, blankOut)
    .replace(DISPLAY_MATH_REGEX, blankOut)
    .replace(INLINE_MATH_REGEX, blankOut)
    .replace(LINK_DESTINATION_REGEX, (match) => `](${blankOut(match.slice(2, -1))})`)
    .replace(AUTOLINK_REGEX, blankOut)
    .replace(BARE_URL_REGEX, blankOut);
}

function collectFootnoteDefinitionLabelsFromMasked(masked: string, into: Set<string>): void {
  FOOTNOTE_DEFINITION_REGEX.lastIndex = 0;
  for (;;) {
    const match = FOOTNOTE_DEFINITION_REGEX.exec(masked);
    if (!match) break;
    into.add(match[1]);
  }
}

/** Collects `[^label]: ...` footnote definition labels (outside code). */
export function collectFootnoteDefinitionLabels(text: string | string[]): Set<string> {
  const labels = new Set<string>();
  const texts = Array.isArray(text) ? text : [text];
  for (const item of texts) {
    collectFootnoteDefinitionLabelsFromMasked(maskNonCitationRegions(item), labels);
  }
  return labels;
}

function isLineStart(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  return /^ {0,3}$/.test(text.slice(lineStart, index));
}

function isBareKey(part: string): boolean {
  if (!BARE_KEY_REGEX.test(part)) return false;
  if (/^\d+(?:[-–]\d+)?$/.test(part)) return false;
  return !LOCATOR_WORDS.has(part.toLowerCase());
}

/** Parses the inside of a `[...]` group as a Pandoc citation, or returns null. */
function parsePandocContent(content: string): CitationItem[] | null {
  const items: CitationItem[] = [];
  for (const segment of content.split(";")) {
    const match = segment.match(PANDOC_KEY_REGEX);
    if (!match || match.index === undefined) continue;
    const segmentItems: CitationItem[] = [{ key: match[2] }];
    const rest = segment.slice(match.index + match[0].length);
    const parts = rest.split(",");
    // parts[0] is whatever directly follows the key (normally empty).
    const locatorParts: string[] = [];
    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i].trim();
      if (locatorParts.length === 0) {
        const extraKey = part.match(/^-?@([^\s,;@]+)$/);
        if (extraKey) {
          segmentItems.push({ key: extraKey[1] });
          continue;
        }
        if (isBareKey(part)) {
          segmentItems.push({ key: part });
          continue;
        }
      }
      locatorParts.push(parts[i]);
    }
    const locator = locatorParts.join(",").trim();
    if (locator) segmentItems[segmentItems.length - 1].locator = locator;
    items.push(...segmentItems);
  }
  return items.length > 0 ? items : null;
}

function parseBracketContent(content: string): CitationItem[] {
  return content
    .split(/[,;]/)
    .map((part) => part.trim().replace(/^@/, ""))
    .filter(Boolean)
    .map((key) => ({ key }));
}

function makeOccurrence(
  text: string,
  start: number,
  end: number,
  syntax: CitationSyntax,
  items: CitationItem[],
): CitationOccurrence {
  return { keys: items.map((item) => item.key), start, end, raw: text.slice(start, end), syntax, items };
}

/**
 * Finds every citation in `text`, in document order. Offsets refer to `text`.
 */
export function findCitationOccurrences(
  text: string,
  options: CitationScanOptions = {},
): CitationOccurrence[] {
  const masked = maskNonCitationRegions(text);
  let footnoteLabels = options.footnoteLabels;
  if (!footnoteLabels) {
    const own = new Set<string>();
    collectFootnoteDefinitionLabelsFromMasked(masked, own);
    footnoteLabels = own;
  }
  const includeBracket = options.includeBracket ?? true;
  const occurrences: CitationOccurrence[] = [];

  CITATION_TOKEN_REGEX.lastIndex = 0;
  for (;;) {
    const match = CITATION_TOKEN_REGEX.exec(masked);
    if (!match) break;
    const token = match[0];
    const start = match.index;
    const end = start + token.length;
    const prev = start > 0 ? masked[start - 1] : "";
    const next = masked[end] ?? "";

    if (token.startsWith("\\cite{")) {
      const items = parseBracketContent(match[1] ?? "");
      if (items.length > 0) occurrences.push(makeOccurrence(text, start, end, "latex", items));
      continue;
    }

    // `[text](url)` links and `![alt](src)` images are never citations.
    if (next === "(" || prev === "!") continue;

    if (token.startsWith("[^")) {
      // `[^label]: body` is a footnote definition.
      if (next === ":" && isLineStart(masked, start)) continue;
      let group: { start: number; end: number; items: CitationItem[] } | null = null;
      const flush = () => {
        if (group) occurrences.push(makeOccurrence(text, group.start, group.end, "footnote-style", group.items));
        group = null;
      };
      FOOTNOTE_TOKEN_REGEX.lastIndex = 0;
      for (;;) {
        const part = FOOTNOTE_TOKEN_REGEX.exec(token);
        if (!part) break;
        const label = part[1];
        const partStart = start + part.index;
        const partEnd = partStart + part[0].length;
        if (footnoteLabels.has(label)) {
          flush();
          continue;
        }
        if (group) {
          group.end = partEnd;
          group.items.push({ key: label });
        } else {
          group = { start: partStart, end: partEnd, items: [{ key: label }] };
        }
      }
      flush();
      continue;
    }

    const content = match[2] ?? "";
    const pandocItems = parsePandocContent(content);
    if (pandocItems) {
      occurrences.push(makeOccurrence(text, start, end, "pandoc", pandocItems));
      continue;
    }

    if (!includeBracket) continue;
    if (content.startsWith("^")) continue;
    // Reference-style link definitions (`[label]: url`).
    if (next === ":" && isLineStart(masked, start)) continue;
    const items = parseBracketContent(content);
    if (items.length > 0) occurrences.push(makeOccurrence(text, start, end, "bracket", items));
  }

  return occurrences;
}

function uniqueKeys(occurrences: CitationOccurrence[], seen: Set<string>, keys: string[]): void {
  for (const occurrence of occurrences) {
    for (const key of occurrence.keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
}

export function extractCitationKeysFromText(text: string): string[] {
  const keys: string[] = [];
  uniqueKeys(findCitationOccurrences(text), new Set<string>(), keys);
  return keys;
}

export function extractCitationKeysFromBlocks(blocks: ArticleBlock[]): string[] {
  const texts = blocks.map((block) => `${block.heading}\n${block.content}`);
  // Footnote definitions may live in any block of the article.
  const footnoteLabels = collectFootnoteDefinitionLabels(texts);
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const text of texts) {
    uniqueKeys(findCitationOccurrences(text, { footnoteLabels }), seen, keys);
  }
  return keys;
}

function parseBibtexEntrySpans(raw: string): ParsedBibtexSpan[] {
  const spans: ParsedBibtexSpan[] = [];
  let cursor = 0;

  while (cursor < raw.length) {
    const at = raw.indexOf("@", cursor);
    if (at === -1) break;

    const header = raw.slice(at).match(/^@([A-Za-z]+)\s*([{(])/);
    if (!header) {
      cursor = at + 1;
      continue;
    }

    const open = header[2];
    const close = open === "{" ? "}" : ")";
    const payloadStart = at + header[0].length;
    const keyEnd = raw.indexOf(",", payloadStart);
    if (keyEnd === -1) {
      cursor = payloadStart;
      continue;
    }

    const key = raw.slice(payloadStart, keyEnd).trim();
    if (!key) {
      cursor = keyEnd + 1;
      continue;
    }

    let depth = 1;
    let idx = keyEnd + 1;
    while (idx < raw.length && depth > 0) {
      const ch = raw[idx];
      if (ch === open) depth += 1;
      if (ch === close) depth -= 1;
      idx += 1;
    }

    if (depth !== 0) {
      cursor = keyEnd + 1;
      continue;
    }

    spans.push({
      key,
      rawBibtex: raw.slice(at, idx).trim(),
      start: at,
      end: idx,
    });
    cursor = idx;
  }

  return spans;
}

export function parseBibtexEntries(raw: string): BibliographyEntry[] {
  const entries: BibliographyEntry[] = [];
  const seen = new Set<string>();
  for (const span of parseBibtexEntrySpans(raw)) {
    if (seen.has(span.key)) continue;
    seen.add(span.key);
    entries.push(parseRawBibtexEntry(span.rawBibtex, span.key));
    if (entries.length >= MAX_BIB_ENTRIES) break;
  }

  return entries;
}

export function splitBibtexSourceBlocks(raw: string): string[] {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const spans = parseBibtexEntrySpans(normalized);
  if (spans.length === 0) {
    const single = normalized.trim();
    return single ? [single] : [];
  }

  const blocks: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    const between = normalized.slice(cursor, span.start).trim();
    if (between) blocks.push(between);
    blocks.push(span.rawBibtex.trim());
    cursor = span.end;
  }
  const tail = normalized.slice(cursor).trim();
  if (tail) blocks.push(tail);

  return blocks;
}

function splitBibtexFields(payload: string): string[] {
  const fields: string[] = [];
  let depth = 0;
  let inQuote = false;
  let segmentStart = 0;

  for (let i = 0; i < payload.length; i += 1) {
    const char = payload[i];
    if (char === '"' && payload[i - 1] !== "\\") {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}" && depth > 0) {
      depth -= 1;
      continue;
    }
    if (char === "," && depth === 0) {
      const chunk = payload.slice(segmentStart, i).trim();
      if (chunk) fields.push(chunk);
      segmentStart = i + 1;
    }
  }

  const tail = payload.slice(segmentStart).trim();
  if (tail) fields.push(tail);
  return fields;
}

function formatBibtexField(field: string, nameWidth: number): string {
  const eqIndex = field.indexOf("=");
  if (eqIndex === -1) {
    return `  ${field.trim()}`;
  }
  const name = field.slice(0, eqIndex).trim();
  const alignedName = name.padEnd(nameWidth, " ");
  const prefix = `  ${alignedName} = `;
  const value = field
    .slice(eqIndex + 1)
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(/\n\s*/g, " ");
  return `${prefix}${value}`;
}

function formatBibtexEntry(rawBibtex: string): string {
  const normalized = rawBibtex.replace(/\r\n?/g, "\n").trim();
  const header = normalized.match(/^@([A-Za-z]+)\s*([{(])\s*([^,\s]+)\s*,/);
  if (!header) return normalized;

  const type = header[1];
  const open = header[2];
  const close = open === "{" ? "}" : ")";
  const key = header[3].trim();
  const bodyStart = header[0].length;
  const body = normalized.slice(bodyStart, -1).trim();
  const fields = splitBibtexFields(body);
  if (fields.length === 0) {
    return `@${type}${open}${key}${close}`;
  }
  const fieldNameWidth = fields.reduce((max, field) => {
    const eqIndex = field.indexOf("=");
    if (eqIndex === -1) return max;
    const name = field.slice(0, eqIndex).trim();
    return Math.max(max, name.length);
  }, 0);

  const formattedFields = fields.map((field, index) => {
    const formatted = formatBibtexField(field, fieldNameWidth);
    return index < fields.length - 1 ? `${formatted},` : formatted;
  });

  return `@${type}${open}${key},\n${formattedFields.join("\n")}\n${close}`;
}

export function formatBibtexSource(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const spans = parseBibtexEntrySpans(normalized);
  if (spans.length === 0) {
    return normalized.trim();
  }

  const chunks: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    const between = normalized.slice(cursor, span.start).trim();
    if (between) {
      chunks.push(between);
    }
    chunks.push(formatBibtexEntry(span.rawBibtex));
    cursor = span.end;
  }

  const tail = normalized.slice(cursor).trim();
  if (tail) {
    chunks.push(tail);
  }

  return chunks.join("\n\n").trim();
}

function firstAuthorSurname(authorField: string | undefined): string | null {
  const first = parseAuthorList(authorField)[0];
  if (!first) return null;
  if (first.includes(",")) {
    const [last] = first.split(",");
    return last.trim() || null;
  }
  const parts = first.split(/\s+/);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

export function formatCitationChip(entry: BibliographyEntry): string {
  const surname = firstAuthorSurname(entry.author);
  if (surname && entry.year) return `${surname}, ${entry.year}`;
  if (entry.year) return `${entry.key}, ${entry.year}`;
  return entry.key;
}

export function formatBibliographyIEEE(entries: BibliographyEntry[]): string[] {
  return entries.map((entry, index) => {
    const author = formatAuthorsForReference(entry.author);
    const title = entry.title ? `"${entry.title}"` : `"${entry.key}"`;
    const year = entry.year ?? "n.d.";
    return `[${index + 1}] ${author}, ${title}, ${year}.`;
  });
}
