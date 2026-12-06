import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ME, OTHER, SAMPLE_BIB, SAMPLE_MD, setup, writePng } from "./helpers.js";

const AUTHORS = [{ name: "Takeru Test", did: ME }];

async function prepared(opts: Parameters<typeof setup>[0] = {}) {
  const ctx = await setup(opts);
  const fig = await writePng(ctx.dir);
  const res = await ctx.service.prepareArticle({
    format: "markdown",
    source: SAMPLE_MD,
    bibtex: SAMPLE_BIB,
    authors: AUTHORS,
    images: [{ sourcePath: fig, path: "fig1.png", alt: "Figure 1" }],
  });
  if (!res.ok) throw new Error(JSON.stringify(res.error));
  return { ...ctx, fig, draftId: res.draftId as string, preview: res };
}

describe("prepare_article", () => {
  it("converts, validates and saves a local draft without touching the PDS", async () => {
    const { repo, preview, drafts, draftId } = await prepared();
    expect(repo.calls).toEqual([]);
    expect(preview.title).toBe("Magnetic Hyperthermia Notes");
    expect(preview.headings.map((h) => h.heading)).toEqual(["Introduction", "Methods"]);
    expect(preview.citedKeys).toEqual(["rosensweig2002", "hergt2006"]);
    expect(preview.unresolvedCitations).toEqual([]);
    expect(preview.publishable).toBe(true);
    expect(preview.images[0]).toMatchObject({ path: "fig1.png", mimeType: "image/png" });
    expect(preview.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(preview.plannedUri).toBe(`at://${ME}/sci.peer.article/${preview.rkey}`);
    const saved = await drafts.load(draftId);
    expect(saved?.rkey).toBe(preview.rkey);
    expect(JSON.stringify(saved)).not.toMatch(/token|dpop/i);
  });

  it("stores drafts with private file permissions", async () => {
    const { drafts, draftId } = await prepared();
    if (process.platform === "win32") return;
    const { stat } = await import("node:fs/promises");
    const info = await stat(join(drafts.location, `${draftId}.json`));
    expect(info.mode & 0o077).toBe(0);
  });

  it("warns about unresolved citations and blocks publishing unless explicitly allowed", async () => {
    const { service, repo } = await setup();
    const res = await service.prepareArticle({ format: "markdown", source: "# A\nSee [@nope].", authors: AUTHORS });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.unresolvedCitations).toEqual(["nope"]);
    expect(res.warnings.join()).toMatch(/unresolved citation/);
    expect(res.publishable).toBe(false);
    const pub = await service.publishArticle(res.draftId);
    expect(pub.ok).toBe(false);
    if (!pub.ok) expect(pub.error.code).toBe("unresolved_citations");
    expect(repo.calls).toEqual([]);

    const allowed = await service.prepareArticle({
      format: "markdown",
      source: "# A\nSee [@nope].",
      authors: AUTHORS,
      allowUnresolvedCitations: true,
    });
    expect(allowed.ok && allowed.publishable).toBe(true);
  });

  it("defaults the author to the profile display name, and refuses to guess when there is none", async () => {
    const ctx = await setup();
    const noName = await ctx.service.prepareArticle({ format: "markdown", source: "# A\nbody" });
    expect(noName.ok).toBe(false);
    if (!noName.ok) expect(noName.error.code).toBe("author_required");

    ctx.repo.seed(ME, "app.bsky.actor.profile", "self", { displayName: "Real Name" });
    const named = await ctx.service.prepareArticle({ format: "markdown", source: "# A\nbody" });
    expect(named.ok && named.authors).toEqual([{ name: "Real Name", did: ME }]);
  });

  it("rejects oversize content and missing images before creating a draft", async () => {
    const { service } = await setup();
    const big = await service.prepareArticle({ format: "markdown", source: `# A\n${"x".repeat(20_001)}`, authors: AUTHORS });
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error.code).toBe("validation_failed");
    const missing = await service.prepareArticle({
      format: "markdown",
      source: "# A\n![x](x.png)",
      authors: AUTHORS,
      images: [{ sourcePath: "/nonexistent/x.png", path: "x.png" }],
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.message).toMatch(/not found/);
  });

  it("requires sign-in", async () => {
    const { service } = await setup({ did: null });
    const res = await service.prepareArticle({ format: "markdown", source: "# A\nb", authors: AUTHORS });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("reauth_required");
  });
});

describe("publish_article", () => {
  it("uploads blobs before creating the record, without sourcePath", async () => {
    const { service, repo, draftId, preview } = await prepared();
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(true);
    const uploadIdx = repo.calls.findIndex((c) => c.startsWith("uploadBlob"));
    const createIdx = repo.calls.findIndex((c) => c.startsWith("createRecord"));
    expect(uploadIdx).toBeGreaterThan(-1);
    expect(createIdx).toBeGreaterThan(uploadIdx);
    if (!res.ok) return;
    expect(res.rkey).toBe(preview.rkey);
    const stored = repo.records.get(`${ME}/sci.peer.article/${preview.rkey}`)!;
    expect(stored.value).not.toHaveProperty("sourcePath");
    expect(JSON.stringify(stored.value)).not.toContain(repo.calls.length ? "/tmp" : "");
    expect(stored.value).toMatchObject({ $type: "sci.peer.article", title: "Magnetic Hyperthermia Notes" });
  });

  it("is idempotent: re-sending the same draft does not publish twice", async () => {
    const { service, repo, draftId } = await prepared();
    const first = await service.publishArticle(draftId);
    const second = await service.publishArticle(draftId);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.alreadyPublished).toBe(true);
    expect(second.uri).toBe(first.uri);
    expect(repo.calls.filter((c) => c.startsWith("createRecord"))).toHaveLength(1);
  });

  it("stops on a hash mismatch when the saved draft was modified", async () => {
    const { service, repo, drafts, draftId } = await prepared();
    const file = join(drafts.location, `${draftId}.json`);
    const json = JSON.parse(await readFile(file, "utf8"));
    json.content.title = "Tampered";
    await writeFile(file, JSON.stringify(json));
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("draft_modified");
    expect(repo.calls).toEqual([]);
  });

  it("stops when a local image changed after prepare", async () => {
    const { service, repo, dir, draftId } = await prepared();
    await writePng(dir, "fig1.png", "changed");
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("image_changed");
    expect(repo.calls).toEqual([]);
  });

  it("reports a conflict if different content already sits at the rkey", async () => {
    const { service, repo, draftId, preview } = await prepared();
    repo.seed(ME, "sci.peer.article", preview.rkey, { title: "something else" });
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("conflict");
    expect(repo.calls.some((c) => c.startsWith("createRecord"))).toBe(false);
  });

  it("re-checks the rkey after a network error and reports success if the write landed", async () => {
    const { service, repo, draftId } = await prepared();
    repo.failCreate = "network-after-write";
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res).toMatchObject({ recovered: true });
  });

  it("re-checks after a network error and says retry is safe if nothing was written", async () => {
    const { service, repo, draftId } = await prepared();
    repo.failCreate = "network-before-write";
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("publish_failed");
      expect(res.error.message).toMatch(/safe to call publish_article again/);
      expect(res.error.message).toMatch(/unreferenced blobs/);
    }
    const retry = await service.publishArticle(draftId);
    expect(retry.ok).toBe(true);
  });

  it("mentions possibly orphaned blobs when record creation fails", async () => {
    const { service, repo, draftId } = await prepared();
    repo.failCreate = new Error("boom");
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toMatch(/unreferenced blobs/);
  });

  it("refuses to publish a draft prepared by another account", async () => {
    const { service, auth, repo, draftId } = await prepared();
    auth.did = OTHER;
    const res = await service.publishArticle(draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("forbidden_repo");
    expect(repo.calls).toEqual([]);
  });

  it("rejects unknown and malformed draft ids", async () => {
    const { service } = await setup();
    const a = await service.publishArticle("00000000-0000-4000-8000-000000000000");
    expect(!a.ok && a.error.code).toBe("not_found");
    const b = await service.publishArticle("../../etc/passwd");
    expect(b.ok).toBe(false);
  });
});

describe("prepare_update / publish_update", () => {
  async function published() {
    const ctx = await prepared();
    const res = await ctx.service.publishArticle(ctx.draftId);
    if (!res.ok) throw new Error("publish failed");
    return { ...ctx, uri: res.uri as string, cid: res.cid as string };
  }

  it("uses swapRecord with the expected CID and keeps createdAt and existing images", async () => {
    const { service, repo, uri, cid, preview } = await published();
    const prep = await service.prepareUpdate({
      uri,
      format: "markdown",
      source: SAMPLE_MD.replace("Heating with", "Revised: heating with"),
      bibtex: SAMPLE_BIB,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.update?.expectedCid).toBe(cid);
    expect(prep.update?.diffSummary.join()).toMatch(/sections changed: Introduction/);
    expect(prep.images[0]?.source).toMatch(/existing/);

    const before = repo.records.get(`${ME}/sci.peer.article/${preview.rkey}`)!.value;
    const res = await service.publishUpdate(prep.draftId);
    expect(res.ok).toBe(true);
    expect(repo.calls.at(-1)).toBe(`putRecord:sci.peer.article/${preview.rkey}:swap=${cid}`);
    const after = repo.records.get(`${ME}/sci.peer.article/${preview.rkey}`)!.value;
    expect(after.createdAt).toBe(before.createdAt);
    expect(after.images).toEqual(before.images);
    expect(repo.calls.filter((c) => c.startsWith("uploadBlob"))).toHaveLength(1);

    const again = await service.publishUpdate(prep.draftId);
    expect(again.ok && again.alreadyApplied).toBe(true);
  });

  it("does not overwrite when the CID changed after prepare_update", async () => {
    const { service, repo, uri, preview } = await published();
    const prep = await service.prepareUpdate({ uri, format: "markdown", source: "# New\nbody", bibtex: SAMPLE_BIB });
    if (!prep.ok) throw new Error("prepare failed");
    // Someone edits the article elsewhere (e.g. the web app).
    const key = `${ME}/sci.peer.article/${preview.rkey}`;
    const current = repo.records.get(key)!;
    repo.seed(ME, "sci.peer.article", preview.rkey, { ...current.value, title: "Edited on the web" });
    const res = await service.publishUpdate(prep.draftId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("conflict");
    expect(repo.records.get(key)!.value.title).toBe("Edited on the web");
    expect(repo.calls.some((c) => c.startsWith("putRecord"))).toBe(false);
  });

  it("maps a swapRecord rejection to a conflict without overwriting", async () => {
    const { service, repo, uri } = await published();
    const prep = await service.prepareUpdate({ uri, format: "markdown", source: "# New\nbody", bibtex: SAMPLE_BIB });
    if (!prep.ok) throw new Error("prepare failed");
    const { ConflictError } = await import("../src/pds/client.js");
    repo.failPut = new ConflictError("putRecord: InvalidSwap");
    const res = await service.publishUpdate(prep.draftId);
    expect(!res.ok && res.error.code).toBe("conflict");
  });

  it("refuses to update someone else's article", async () => {
    const { service, repo } = await setup();
    repo.seed(OTHER, "sci.peer.article", "3l3qo2vutsw2b", { title: "theirs" });
    const res = await service.prepareUpdate({
      uri: `at://${OTHER}/sci.peer.article/3l3qo2vutsw2b`,
      format: "markdown",
      source: "# A\nb",
      authors: AUTHORS,
    });
    expect(!res.ok && res.error.code).toBe("forbidden_repo");
    expect(repo.calls).toEqual([]);
  });
});

describe("announce_article", () => {
  it("returns re-login instructions when the post scope was not granted", async () => {
    const { service } = await setup();
    const res = await service.announceArticle({ uri: `at://${ME}/sci.peer.article/3l3qo2vutsw2b` });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("missing_scope");
      expect(res.error.message).toMatch(/--with-announce/);
    }
  });

  it("posts title and a link when authorized", async () => {
    const ctx = await setup({
      scope: "atproto blob:image/* repo:sci.peer.article?action=create&action=update repo:app.bsky.feed.post?action=create",
    });
    ctx.repo.seed(ME, "sci.peer.article", "3l3qo2vutsw2b", { title: "My Paper" });
    const res = await ctx.service.announceArticle({ uri: `at://${ME}/sci.peer.article/3l3qo2vutsw2b` });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain("My Paper");
    expect(res.text).toContain(`/article/${ME}/3l3qo2vutsw2b`);
    const post = [...ctx.repo.records.entries()].find(([k]) => k.includes("app.bsky.feed.post"))![1].value as {
      text: string;
      facets: Array<{ index: { byteStart: number; byteEnd: number } }>;
    };
    const { byteStart, byteEnd } = post.facets[0]!.index;
    expect(Buffer.from(post.text).subarray(byteStart, byteEnd).toString()).toMatch(/^https:\/\//);
  });
});
