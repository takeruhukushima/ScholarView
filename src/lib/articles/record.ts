import * as sci from "@/lexicons/sci";
import { normalizeBlocks, type ArticleBlock } from "@/lib/articles/blocks";
import { normalizeBibliography } from "@/lib/articles/citations";
import type { ArticleAuthor, ArticleImageAsset } from "@/lib/types";

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export interface ParsedArticleValue {
  title: string;
  authors: ArticleAuthor[];
  blocks: ArticleBlock[];
  bibliography: ReturnType<typeof normalizeBibliography>;
  images: ArticleImageAsset[];
  createdAt: string;
  sourcePath: string | null;
}

/**
 * Parse a `sci.peer.article` record value. Strict lexicon parse first, then a
 * lenient fallback for older/loosely-typed records. Returns null for records
 * without a title or blocks (treated as broken).
 */
export function parseArticleValue(value: unknown): ParsedArticleValue | null {
  try {
    const parsed = sci.peer.article.$parse(value);
    const blocks = normalizeBlocks(parsed.blocks);
    if (!parsed.title.trim() || blocks.length === 0) return null;
    return {
      title: parsed.title.trim(),
      authors: (parsed.authors ?? []) as ArticleAuthor[],
      blocks,
      bibliography: normalizeBibliography((parsed as { bibliography?: unknown }).bibliography),
      images: (parsed.images ?? []) as unknown as ArticleImageAsset[],
      createdAt: parsed.createdAt,
      sourcePath: typeof parsed.sourcePath === "string" ? parsed.sourcePath : null,
    };
  } catch {
    const obj = asObject(value);
    if (!obj) return null;

    const title = asString(obj.title).trim();
    const blocks = normalizeBlocks(obj.blocks);
    if (!title || blocks.length === 0) return null;

    const authorsRaw = Array.isArray(obj.authors) ? obj.authors : [];
    const authors: ArticleAuthor[] = authorsRaw.map((a) => {
      const o = asObject(a) || {};
      return {
        name: asString(o.name),
        did: o.did ? asString(o.did) : undefined,
        affiliation: o.affiliation ? asString(o.affiliation) : undefined,
      };
    });

    const imagesRaw = Array.isArray(obj.images) ? obj.images : [];
    const images: ArticleImageAsset[] = imagesRaw.map((img) => {
      const o = asObject(img) || {};
      return {
        path: asString(o.path),
        alt: o.alt ? asString(o.alt) : undefined,
        blob: o.blob as ArticleImageAsset["blob"],
      };
    });

    const createdAtRaw = asString(obj.createdAt);
    return {
      title,
      authors,
      blocks,
      bibliography: normalizeBibliography(obj.bibliography),
      images,
      createdAt: createdAtRaw || new Date().toISOString(),
      sourcePath: obj.sourcePath ? asString(obj.sourcePath) : null,
    };
  }
}
