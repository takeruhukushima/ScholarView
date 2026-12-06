/**
 * sci.peer.article constraints (lexicons/sci.peer.article.json + the
 * Wadachi app limits). Violations are errors, never silent truncation.
 */
import type { ArticleBlock } from "./blocks.js";
import { MAX_BIBLIOGRAPHY_ENTRIES, type BibliographyEntry } from "./citations.js";

export const ARTICLE_COLLECTION = "sci.peer.article";
export const MAX_TITLE_LENGTH = 300;
export const MAX_BLOCKS = 200;
export const MAX_HEADING_LENGTH = 200;
export const MAX_CONTENT_LENGTH = 20_000;
export const MAX_IMAGE_BYTES = 10_000_000;
export { MAX_BIBLIOGRAPHY_ENTRIES };

export type ArticleAuthor = { name: string; did?: string; affiliation?: string };

/** JSON form of an AT Protocol blob ref, as returned by uploadBlob. */
export type BlobRefJson = {
  $type: "blob";
  ref: { $link: string };
  mimeType: string;
  size: number;
};

export type ArticleImage = { path: string; alt?: string; blob: BlobRefJson };

/** The public record shape. `sourcePath` is deliberately absent. */
export type ArticleRecord = {
  $type: typeof ARTICLE_COLLECTION;
  title: string;
  authors: ArticleAuthor[];
  blocks: ArticleBlock[];
  bibliography?: BibliographyEntry[];
  images?: ArticleImage[];
  createdAt: string;
};

const DID_REGEX = /^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/;
const DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function isDid(value: string): boolean {
  return DID_REGEX.test(value) && value.length <= 2048;
}

export function utf8Length(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

export type RecordLike = {
  title: string;
  authors: ArticleAuthor[];
  blocks: ArticleBlock[];
  bibliography: BibliographyEntry[];
  images: Array<{ path: string; alt?: string; mimeType: string; size: number }>;
  createdAt: string;
  sourcePath?: unknown;
};

/** Returns a list of human-readable errors; empty when the record is publishable. */
export function validateArticle(record: RecordLike): string[] {
  const errors: string[] = [];

  if ("sourcePath" in record && record.sourcePath !== undefined) {
    errors.push("sourcePath must not be included in a published record.");
  }

  const title = record.title.trim();
  if (!title) errors.push("title is required.");
  // Lexicon maxLength is measured in UTF-8 bytes; that is the stricter bound.
  if (utf8Length(record.title) > MAX_TITLE_LENGTH) {
    errors.push(
      `title is ${utf8Length(record.title)} UTF-8 bytes; the lexicon maximum is ${MAX_TITLE_LENGTH}.`,
    );
  }

  if (record.authors.length === 0) errors.push("at least one author is required.");
  record.authors.forEach((author, i) => {
    if (!author.name || !author.name.trim()) errors.push(`authors[${i}].name is required.`);
    if (author.did !== undefined && !isDid(author.did)) {
      errors.push(`authors[${i}].did "${author.did}" is not a valid DID.`);
    }
  });

  if (record.blocks.length === 0) errors.push("the article has no content blocks.");
  if (record.blocks.length > MAX_BLOCKS) {
    errors.push(`the article has ${record.blocks.length} blocks; the maximum is ${MAX_BLOCKS}.`);
  }
  record.blocks.forEach((block, i) => {
    if (!Number.isInteger(block.level) || block.level < 1 || block.level > 6) {
      errors.push(`blocks[${i}].level must be an integer 1-6.`);
    }
    if (block.heading.length > MAX_HEADING_LENGTH) {
      errors.push(
        `blocks[${i}] heading "${block.heading.slice(0, 40)}…" is ${block.heading.length} characters; the maximum is ${MAX_HEADING_LENGTH}.`,
      );
    }
    if (block.content.length > MAX_CONTENT_LENGTH) {
      errors.push(
        `blocks[${i}] ("${block.heading.slice(0, 40)}") content is ${block.content.length} characters; the maximum is ${MAX_CONTENT_LENGTH}. Split it into more sections.`,
      );
    }
  });

  if (record.bibliography.length > MAX_BIBLIOGRAPHY_ENTRIES) {
    errors.push(
      `bibliography has ${record.bibliography.length} entries; the maximum is ${MAX_BIBLIOGRAPHY_ENTRIES}.`,
    );
  }
  record.bibliography.forEach((entry, i) => {
    if (!entry.key) errors.push(`bibliography[${i}].key is required.`);
    if (!entry.rawBibtex) errors.push(`bibliography[${i}].rawBibtex is required.`);
  });

  const paths = new Set<string>();
  record.images.forEach((image, i) => {
    if (!image.path || !image.path.trim()) errors.push(`images[${i}].path is required.`);
    if (paths.has(image.path)) errors.push(`images[${i}].path "${image.path}" is duplicated.`);
    paths.add(image.path);
    if (!image.mimeType.startsWith("image/")) {
      errors.push(`images[${i}] (${image.path}) has MIME type ${image.mimeType}; only image/* is allowed.`);
    }
    if (image.size > MAX_IMAGE_BYTES) {
      errors.push(
        `images[${i}] (${image.path}) is ${image.size} bytes; the maximum is ${MAX_IMAGE_BYTES} bytes (10 MB).`,
      );
    }
    if (image.size <= 0) errors.push(`images[${i}] (${image.path}) is empty.`);
  });

  if (!DATETIME_REGEX.test(record.createdAt) || Number.isNaN(Date.parse(record.createdAt))) {
    errors.push("createdAt must be an RFC 3339 datetime.");
  }

  return errors;
}
