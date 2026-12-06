/**
 * Citation key extraction and BibTeX handling for the MCP package.
 *
 * Independent of the web app's src/lib/articles/citations.ts (not imported).
 * Supported citation syntaxes:
 *   [@key]                 Pandoc
 *   [@key1; @key2]         Pandoc, multiple (also "[see @key, p. 3]")
 *   [^key]                 footnote-style citation
 *   [^key1][^key2]         adjacent footnote-style citations
 *   \cite{key1, key2}      TeX (also \citep, \citet, \parencite, \textcite, ... with [opt] args)
 *
 * A label that has a footnote definition ("[^label]: text") is a real footnote,
 * not a citation, and is excluded.
 */

export const MAX_BIBLIOGRAPHY_ENTRIES = 500;

export type BibliographyEntry = {
  key: string;
  rawBibtex: string;
};

export type BibtexParseResult = {
  entries: BibliographyEntry[];
  warnings: string[];
  /** Total entries found, before the 500-entry limit check. */
  total: number;
};

/** Remove fenced code blocks and inline code spans so their contents are not scanned. */
function stripCode(text: string): string {
  return text
    .replace(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1?\2[ \t]*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
}

const FOOTNOTE_DEFINITION = /^[ \t]{0,3}\[\^([^\]\s]+)\]:/gm;
const FOOTNOTE_REFERENCE = /\[\^([^\]\s]+)\](?!:)/g;
const PANDOC_GROUP = /\[([^[\]\n]*@[^[\]\n]*)\]/g;
const PANDOC_KEY = /(?:^|[\s;[(-])-?@([A-Za-z0-9_][\w:.#$%&+?<>~/-]*)/g;
const TEX_CITE = /\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}/g;

function trimKey(key: string): string {
  return key.trim().replace(/[.,;:]+$/, "");
}

export function extractFootnoteDefinitions(text: string): Set<string> {
  const labels = new Set<string>();
  for (const match of stripCode(text).matchAll(FOOTNOTE_DEFINITION)) {
    labels.add(match[1]!);
  }
  return labels;
}

/** Extract citation keys in first-appearance order, de-duplicated. */
export function extractCitationKeys(text: string): string[] {
  const source = stripCode(text);
  const footnotes = extractFootnoteDefinitions(source);
  const found: Array<{ index: number; key: string }> = [];

  for (const match of source.matchAll(PANDOC_GROUP)) {
    const inner = match[1]!;
    for (const keyMatch of inner.matchAll(PANDOC_KEY)) {
      const key = trimKey(keyMatch[1]!);
      if (key) found.push({ index: match.index! + (keyMatch.index ?? 0), key });
    }
  }

  for (const match of source.matchAll(FOOTNOTE_REFERENCE)) {
    const key = trimKey(match[1]!);
    if (key && !footnotes.has(key)) found.push({ index: match.index!, key });
  }

  for (const match of source.matchAll(TEX_CITE)) {
    let offset = 0;
    for (const part of match[1]!.split(",")) {
      const key = trimKey(part);
      if (key) found.push({ index: match.index! + offset, key });
      offset += part.length + 1;
    }
  }

  found.sort((a, b) => a.index - b.index);
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const { key } of found) {
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

/**
 * Split a BibTeX string into entries using brace/paren matching.
 * @comment / @preamble / @string blocks are skipped.
 */
export function parseBibtex(raw: string): BibtexParseResult {
  const source = raw.replace(/\r\n?/g, "\n");
  const warnings: string[] = [];
  const entries: BibliographyEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let cursor = 0;

  while (cursor < source.length) {
    const at = source.indexOf("@", cursor);
    if (at === -1) break;
    const header = source.slice(at).match(/^@([A-Za-z]+)\s*([{(])/);
    if (!header) {
      cursor = at + 1;
      continue;
    }
    const type = header[1]!.toLowerCase();
    const open = header[2]!;
    const close = open === "{" ? "}" : ")";
    const payloadStart = at + header[0].length;

    let depth = 1;
    let idx = payloadStart;
    while (idx < source.length && depth > 0) {
      const ch = source[idx];
      if (ch === open) depth += 1;
      else if (ch === close) depth -= 1;
      idx += 1;
    }
    if (depth !== 0) {
      warnings.push(`BibTeX: unterminated @${header[1]} entry near offset ${at}; ignored.`);
      break;
    }
    cursor = idx;

    if (type === "comment" || type === "preamble" || type === "string") continue;

    const comma = source.indexOf(",", payloadStart);
    const key = comma === -1 || comma > idx ? "" : source.slice(payloadStart, comma).trim();
    if (!key || /\s/.test(key)) {
      warnings.push(`BibTeX: @${header[1]} entry near offset ${at} has no valid citation key; ignored.`);
      continue;
    }
    total += 1;
    if (seen.has(key)) {
      warnings.push(`BibTeX: duplicate key "${key}"; the first entry is used.`);
      continue;
    }
    seen.add(key);
    entries.push({ key, rawBibtex: source.slice(at, idx).trim() });
  }

  return { entries, warnings, total };
}

export type CitationCheck = {
  citedKeys: string[];
  unresolved: string[];
  uncited: string[];
};

export function checkCitations(citedKeys: string[], bibliography: BibliographyEntry[]): CitationCheck {
  const available = new Set(bibliography.map((e) => e.key));
  const cited = new Set(citedKeys);
  return {
    citedKeys,
    unresolved: citedKeys.filter((k) => !available.has(k)),
    uncited: bibliography.map((e) => e.key).filter((k) => !cited.has(k)),
  };
}
