/**
 * Markdown / TeX -> sci.peer.article blocks.
 *
 * Self-contained port of the Wadachi web app's conversion rules
 * (src/lib/articles/blocks.ts). It is intentionally NOT imported from the web
 * app; sharing the implementation is a separate piece of work.
 *
 * Differences from the web app (deliberate, for safety):
 * - Nothing is silently truncated. Limits are reported by validate.ts so the
 *   author can fix the source instead of publishing a clipped article.
 * - Headings inside fenced code blocks (``` / ~~~) are not treated as sections.
 * - For TeX, only the document body (between \begin{document} and
 *   \end{document}) is converted when those markers exist; \maketitle is dropped.
 */

export type BlockLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type ArticleBlock = {
  level: BlockLevel;
  heading: string;
  content: string;
};

export type ParsedSource = {
  blocks: ArticleBlock[];
  /** Title found in the source itself (front matter, \title{}, or a lone H1). */
  detectedTitle?: string;
};

function clampLevel(level: number): BlockLevel {
  if (level < 2) return 1;
  if (level > 6) return 6;
  return level as BlockLevel;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function normalizeBlock(block: ArticleBlock, index: number): ArticleBlock {
  const heading = block.heading.trim();
  return {
    level: clampLevel(block.level),
    heading: heading || `Section ${index + 1}`,
    content: normalizeNewlines(block.content).trim(),
  };
}

class BlockCollector {
  readonly blocks: ArticleBlock[] = [];
  private heading: string | null = null;
  private level: BlockLevel = 1;
  private lines: string[] = [];

  private hasText(): boolean {
    return this.lines.some((line) => line.trim().length > 0);
  }

  startSection(level: BlockLevel, heading: string): void {
    if (this.heading !== null || this.hasText()) this.flush();
    this.level = level;
    this.heading = heading;
  }

  push(line: string): void {
    this.lines.push(line);
  }

  flush(): void {
    if (!this.hasText() && this.heading === null) {
      this.lines = [];
      return;
    }
    this.blocks.push(
      normalizeBlock(
        {
          level: this.level,
          heading: this.heading ?? `Section ${this.blocks.length + 1}`,
          content: this.lines.join("\n"),
        },
        this.blocks.length,
      ),
    );
    this.lines = [];
    this.heading = null;
  }
}

function stripFrontMatter(source: string): { body: string; title?: string } {
  const match = source.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) return { body: source };
  const titleLine = match[1]!.match(/^title:\s*(.+?)\s*$/m);
  let title = titleLine?.[1];
  if (title && /^(['"]).*\1$/.test(title)) title = title.slice(1, -1);
  return { body: source.slice(match[0].length), title: title || undefined };
}

export function parseMarkdown(markdown: string): ParsedSource {
  const { body, title: frontMatterTitle } = stripFrontMatter(normalizeNewlines(markdown));
  const lines = body.split("\n");
  const collector = new BlockCollector();
  let fence: string | null = null;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) fence = marker[0]!.repeat(marker.length);
      else if (marker.startsWith(fence)) fence = null;
      collector.push(line);
      continue;
    }
    if (fence === null) {
      const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        collector.startSection(heading[1]!.length as BlockLevel, heading[2]!);
        continue;
      }
    }
    collector.push(line);
  }
  collector.flush();

  // Blocks are kept exactly as the web app would produce them; the first H1 is
  // only *suggested* as a title when neither the caller nor front matter gave one.
  const blocks = collector.blocks;
  const detectedTitle =
    frontMatterTitle ?? blocks.find((b) => b.level === 1)?.heading ?? undefined;
  return { blocks, detectedTitle };
}

function readBraced(source: string, openIndex: number): string | null {
  // source[openIndex] === "{"
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return null;
}

function texTitle(source: string): string | undefined {
  const idx = source.search(/\\title\s*(\[[^\]]*\])?\s*\{/);
  if (idx === -1) return undefined;
  const open = source.indexOf("{", idx);
  const raw = readBraced(source, open);
  if (!raw) return undefined;
  return raw.replace(/\\\\/g, " ").replace(/\s+/g, " ").trim() || undefined;
}

const TEX_SECTION = /^\s*\\(section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\])?\s*\{(.+)\}\s*$/;
const TEX_LEVEL: Record<string, BlockLevel> = { section: 1, subsection: 2, subsubsection: 3 };

export function parseTex(tex: string): ParsedSource {
  const source = normalizeNewlines(tex);
  const detectedTitle = texTitle(source);

  let body = source;
  const begin = source.match(/\\begin\{document\}/);
  if (begin && begin.index !== undefined) {
    body = source.slice(begin.index + begin[0].length);
    const end = body.match(/\\end\{document\}/);
    if (end && end.index !== undefined) body = body.slice(0, end.index);
  }

  const collector = new BlockCollector();
  for (const line of body.split("\n")) {
    if (/^\s*\\maketitle\s*$/.test(line)) continue;
    const section = line.match(TEX_SECTION);
    if (section) {
      collector.startSection(TEX_LEVEL[section[1]!]!, section[2]!);
      continue;
    }
    collector.push(line);
  }
  collector.flush();
  return { blocks: collector.blocks, detectedTitle };
}

export function parseSource(format: "markdown" | "tex", source: string): ParsedSource {
  return format === "tex" ? parseTex(source) : parseMarkdown(source);
}
