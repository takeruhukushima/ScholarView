import { describe, expect, it } from "vitest";
import { parseMarkdown, parseTex } from "../src/article/blocks.js";
import { checkCitations, extractCitationKeys, parseBibtex } from "../src/article/citations.js";
import { buildRecord, computeDraftHash, type ArticleDraft } from "../src/article/drafts.js";
import { MAX_IMAGE_BYTES, validateArticle, type RecordLike } from "../src/article/validate.js";
import { SAMPLE_BIB } from "./helpers.js";

describe("Markdown -> blocks", () => {
  it("splits on headings with levels and keeps body text", () => {
    const { blocks, detectedTitle } = parseMarkdown("# Intro\nHello\n\n## Detail\nMore\n### Deep\nx");
    expect(blocks).toEqual([
      { level: 1, heading: "Intro", content: "Hello" },
      { level: 2, heading: "Detail", content: "More" },
      { level: 3, heading: "Deep", content: "x" },
    ]);
    expect(detectedTitle).toBe("Intro");
  });

  it("puts preface text in a numbered section and normalizes CRLF", () => {
    const { blocks } = parseMarkdown("preface\r\n# A\r\nbody");
    expect(blocks[0]).toEqual({ level: 1, heading: "Section 1", content: "preface" });
    expect(blocks[1]).toEqual({ level: 1, heading: "A", content: "body" });
  });

  it("ignores headings inside fenced code and reads front matter title", () => {
    const { blocks, detectedTitle } = parseMarkdown("---\ntitle: \"My Paper\"\n---\n# A\n```\n# not a heading\n```\n");
    expect(detectedTitle).toBe("My Paper");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.content).toContain("# not a heading");
  });

  it("does not truncate long content (validation reports it instead)", () => {
    const long = "a".repeat(25_000);
    const { blocks } = parseMarkdown(`# A\n${long}`);
    expect(blocks[0]!.content.length).toBe(25_000);
  });
});

describe("TeX -> blocks", () => {
  it("maps section levels, uses \\title and only the document body", () => {
    const tex = String.raw`\documentclass{article}
\title{Heat \\ Transfer}
\begin{document}
\maketitle
\section{Introduction}
Intro \cite{a}.
\subsection*{Setup}
Setup text.
\subsubsection{Detail}
Deep.
\end{document}`;
    const { blocks, detectedTitle } = parseTex(tex);
    expect(detectedTitle).toBe("Heat Transfer");
    expect(blocks).toEqual([
      { level: 1, heading: "Introduction", content: "Intro \\cite{a}." },
      { level: 2, heading: "Setup", content: "Setup text." },
      { level: 3, heading: "Detail", content: "Deep." },
    ]);
  });
});

describe("citation extraction", () => {
  it("extracts [@key], multi-cite and footnote-style citations, excluding footnote definitions", () => {
    const text = "A [@a]. B [@b; @c]. C[^d][^e]. Real[^fn].\n\n[^fn]: a footnote";
    expect(extractCitationKeys(text)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("extracts \\cite variants with multiple keys and optional args", () => {
    expect(extractCitationKeys(String.raw`x \cite{k1, k2} y \citep[p.~3]{k3} z \textcite{k1}`)).toEqual([
      "k1",
      "k2",
      "k3",
    ]);
  });

  it("ignores emails, code spans and fenced code", () => {
    const text = "mail [me@example.com] `[@code]`\n```\n[@fenced]\n```\nreal [see @ok, p. 3]";
    expect(extractCitationKeys(text)).toEqual(["ok"]);
  });
});

describe("BibTeX", () => {
  it("parses entries, skips @comment, warns on duplicates", () => {
    const res = parseBibtex(`${SAMPLE_BIB}\n@comment{ignored}\n@misc{rosensweig2002, title={dup}}`);
    expect(res.entries.map((e) => e.key)).toEqual(["rosensweig2002", "hergt2006"]);
    expect(res.warnings.some((w) => w.includes("duplicate"))).toBe(true);
    expect(res.entries[0]!.rawBibtex.startsWith("@article{rosensweig2002")).toBe(true);
  });

  it("reports unresolved and uncited keys", () => {
    const { entries } = parseBibtex(SAMPLE_BIB);
    const check = checkCitations(["rosensweig2002", "missing"], entries);
    expect(check.unresolved).toEqual(["missing"]);
    expect(check.uncited).toEqual(["hergt2006"]);
  });
});

function baseRecord(over: Partial<RecordLike> = {}): RecordLike {
  return {
    title: "T",
    authors: [{ name: "A" }],
    blocks: [{ level: 1, heading: "H", content: "c" }],
    bibliography: [],
    images: [],
    createdAt: "2026-12-06T00:00:00.000Z",
    ...over,
  };
}

describe("validation limits", () => {
  it("accepts a minimal valid record", () => {
    expect(validateArticle(baseRecord())).toEqual([]);
  });

  it("rejects title over 300 (UTF-8 bytes)", () => {
    expect(validateArticle(baseRecord({ title: "a".repeat(301) })).join()).toMatch(/title/);
    expect(validateArticle(baseRecord({ title: "あ".repeat(101) })).join()).toMatch(/UTF-8 bytes/);
    expect(validateArticle(baseRecord({ title: "a".repeat(300) }))).toEqual([]);
  });

  it("rejects more than 200 blocks, long headings and long content", () => {
    const blocks = Array.from({ length: 201 }, (_, i) => ({ level: 1 as const, heading: `H${i}`, content: "c" }));
    expect(validateArticle(baseRecord({ blocks })).join()).toMatch(/201 blocks/);
    expect(
      validateArticle(baseRecord({ blocks: [{ level: 1, heading: "h".repeat(201), content: "c" }] })).join(),
    ).toMatch(/heading/);
    expect(
      validateArticle(baseRecord({ blocks: [{ level: 1, heading: "h", content: "c".repeat(20_001) }] })).join(),
    ).toMatch(/20000/);
  });

  it("rejects more than 500 bibliography entries", () => {
    const bibliography = Array.from({ length: 501 }, (_, i) => ({ key: `k${i}`, rawBibtex: `@misc{k${i},}` }));
    expect(validateArticle(baseRecord({ bibliography })).join()).toMatch(/501 entries/);
  });

  it("rejects images over 10 MB and non-image MIME types", () => {
    const big = { path: "a.png", mimeType: "image/png", size: MAX_IMAGE_BYTES + 1 };
    expect(validateArticle(baseRecord({ images: [big] })).join()).toMatch(/10 MB/);
    const pdf = { path: "a.pdf", mimeType: "application/pdf", size: 10 };
    expect(validateArticle(baseRecord({ images: [pdf] })).join()).toMatch(/image\/\*/);
  });

  it("rejects sourcePath and invalid author DIDs", () => {
    expect(validateArticle(baseRecord({ sourcePath: "/x/y.md" })).join()).toMatch(/sourcePath/);
    expect(validateArticle(baseRecord({ authors: [{ name: "A", did: "nope" }] })).join()).toMatch(/DID/);
  });
});

describe("record building", () => {
  it("never includes sourcePath or local file paths in the record", () => {
    const draft = {
      schemaVersion: 1,
      draftId: "00000000-0000-4000-8000-000000000000",
      kind: "create",
      did: "did:plc:x",
      rkey: "3l3qo2vutsw2b",
      format: "markdown",
      content: {
        title: "T",
        authors: [{ name: "A" }],
        blocks: [{ level: 1, heading: "H", content: "c" }],
        bibliography: [],
        createdAt: "2026-12-06T00:00:00.000Z",
      },
      images: [
        { kind: "local", sourcePath: "/Users/secret/fig.png", path: "fig.png", mimeType: "image/png", size: 3, cid: "bafk" },
      ],
      citedKeys: [],
      unresolvedCitations: [],
      allowUnresolvedCitations: false,
      warnings: [],
      contentHash: "",
      createdAt: "",
      updatedAt: "",
      status: "prepared",
    } as ArticleDraft;
    const record = buildRecord(
      draft,
      new Map([["fig.png", { $type: "blob", ref: { $link: "bafk" }, mimeType: "image/png", size: 3 }]]),
    );
    const json = JSON.stringify(record);
    expect(json).not.toContain("sourcePath");
    expect(json).not.toContain("/Users/secret");
    expect(record).not.toHaveProperty("sourcePath");
    expect(record.images?.[0]).toEqual({ path: "fig.png", blob: expect.objectContaining({ ref: { $link: "bafk" } }) });
    expect(computeDraftHash(draft)).toMatch(/^[0-9a-f]{64}$/);
  });
});
