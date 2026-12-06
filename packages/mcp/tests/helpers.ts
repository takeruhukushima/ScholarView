import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileDraftStore } from "../src/article/drafts.js";
import type { BlobRefJson } from "../src/article/validate.js";
import type { ActiveSession, AuthProvider, AuthStatus } from "../src/auth/client.js";
import {
  ConflictError,
  OutcomeUnknownError,
  PdsClient,
  type CreateRecordInput,
  type FetchedRecord,
  type PutRecordInput,
  type RecordRef,
  type RepoApi,
} from "../src/pds/client.js";
import { WadachiService } from "../src/service.js";
import { rawBlobCid, sha256Hex, stableStringify } from "../src/util/hash.js";

export const ME = "did:plc:testauthor000000000000";
export const OTHER = "did:plc:someoneelse0000000000";
export const FULL_SCOPE = "atproto blob:image/* repo:sci.peer.article?action=create&action=update";

type Failure = "network-before-write" | "network-after-write" | Error;

/** In-memory PDS. Never touches the network. */
export class MockRepo implements RepoApi {
  readonly records = new Map<string, { cid: string; value: Record<string, unknown> }>();
  readonly calls: string[] = [];
  readonly blobs = new Map<string, number>();
  failCreate?: Failure;
  failPut?: Failure;
  failGet?: Error;

  private key(repo: string, collection: string, rkey: string) {
    return `${repo}/${collection}/${rkey}`;
  }

  private cidFor(value: unknown) {
    return `bafyrei${sha256Hex(stableStringify(value)).slice(0, 40)}`;
  }

  seed(repo: string, collection: string, rkey: string, value: Record<string, unknown>) {
    const cid = this.cidFor(value);
    this.records.set(this.key(repo, collection, rkey), { cid, value: structuredClone(value) });
    return { uri: `at://${repo}/${collection}/${rkey}`, cid };
  }

  async getRecord(p: { repo: string; collection: string; rkey: string }): Promise<FetchedRecord | null> {
    this.calls.push(`getRecord:${p.collection}/${p.rkey}`);
    if (this.failGet) throw this.failGet;
    const r = this.records.get(this.key(p.repo, p.collection, p.rkey));
    return r ? { uri: `at://${p.repo}/${p.collection}/${p.rkey}`, cid: r.cid, value: structuredClone(r.value) } : null;
  }

  private write(repo: string, collection: string, rkey: string, record: Record<string, unknown>): RecordRef {
    const value = structuredClone(record);
    const cid = this.cidFor(value);
    this.records.set(this.key(repo, collection, rkey), { cid, value });
    return { uri: `at://${repo}/${collection}/${rkey}`, cid };
  }

  private consume(kind: "failCreate" | "failPut"): Failure | undefined {
    const f = this[kind];
    this[kind] = undefined;
    return f;
  }

  async createRecord(input: CreateRecordInput): Promise<RecordRef> {
    this.calls.push(`createRecord:${input.collection}/${input.rkey}`);
    const failure = this.consume("failCreate");
    if (failure instanceof Error) throw failure;
    if (failure === "network-before-write") throw new OutcomeUnknownError("fetch failed");
    const rkey = input.rkey ?? `auto${this.records.size}`;
    if (this.records.has(this.key(input.repo, input.collection, rkey))) throw new Error("record already exists");
    const ref = this.write(input.repo, input.collection, rkey, { ...input.record, $type: input.collection });
    if (failure === "network-after-write") throw new OutcomeUnknownError("socket hang up");
    return ref;
  }

  async putRecord(input: PutRecordInput): Promise<RecordRef> {
    this.calls.push(`putRecord:${input.collection}/${input.rkey}:swap=${input.swapRecord}`);
    const failure = this.consume("failPut");
    if (failure instanceof Error) throw failure;
    if (failure === "network-before-write") throw new OutcomeUnknownError("fetch failed");
    const current = this.records.get(this.key(input.repo, input.collection, input.rkey));
    if (!current || current.cid !== input.swapRecord) throw new ConflictError("putRecord: InvalidSwap");
    const ref = this.write(input.repo, input.collection, input.rkey, { ...input.record, $type: input.collection });
    if (failure === "network-after-write") throw new OutcomeUnknownError("socket hang up");
    return ref;
  }

  async uploadBlob(bytes: Uint8Array, mimeType: string): Promise<BlobRefJson> {
    const cid = rawBlobCid(bytes);
    this.calls.push(`uploadBlob:${cid}`);
    this.blobs.set(cid, bytes.length);
    return { $type: "blob", ref: { $link: cid }, mimeType, size: bytes.length };
  }
}

export class FakeAuth implements AuthProvider {
  constructor(
    public repo: MockRepo,
    public did: string | null = ME,
    public scope = FULL_SCOPE,
  ) {}

  async status(): Promise<AuthStatus> {
    return {
      authenticated: this.did !== null,
      configuredMode: "loopback",
      developmentOnly: true,
      did: this.did ?? undefined,
      canAnnounce: false,
      notes: [],
      login: "login",
    };
  }

  async session(): Promise<ActiveSession> {
    if (!this.did) throw new (await import("../src/auth/client.js")).NotLoggedInError();
    return {
      did: this.did,
      handle: "author.test",
      pdsUrl: "https://pds.invalid",
      scope: this.scope,
      mode: "loopback",
      pds: new PdsClient(this.did, this.repo),
    };
  }
}

export async function tempDir(prefix = "wadachi-mcp-test-") {
  return mkdtemp(join(tmpdir(), prefix));
}

export const PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1e5d1a40000000049454e44ae426082",
  "hex",
);

export async function writePng(dir: string, name = "fig1.png", extra = "") {
  const file = join(dir, name);
  await writeFile(file, Buffer.concat([PNG_BYTES, Buffer.from(extra)]));
  return file;
}

export async function setup(opts: { did?: string | null; scope?: string } = {}) {
  const dir = await tempDir();
  const repo = new MockRepo();
  const auth = new FakeAuth(repo, opts.did === undefined ? ME : opts.did, opts.scope ?? FULL_SCOPE);
  const drafts = new FileDraftStore(dir);
  let tick = Date.parse("2026-12-06T00:00:00.000Z");
  const service = new WadachiService({
    auth,
    drafts,
    cwd: dir,
    env: {},
    now: () => new Date((tick += 1000)),
  });
  return { dir, repo, auth, drafts, service };
}

export const SAMPLE_MD = `---
title: Magnetic Hyperthermia Notes
---

# Introduction

Heating with nanoparticles [@rosensweig2002]. See also [@hergt2006; @rosensweig2002].

## Methods

We followed the protocol[^hergt2006] and a real footnote[^note].

![Figure 1](fig1.png)

[^note]: This is a real footnote, not a citation.
`;

export const SAMPLE_BIB = `@article{rosensweig2002,
  title = {Heating magnetic fluid with alternating magnetic field},
  author = {Rosensweig, R. E.},
  year = {2002}
}

@article{hergt2006,
  title = {Magnetic particle hyperthermia},
  author = {Hergt, R. and Dutz, S.},
  year = {2006}
}`;
