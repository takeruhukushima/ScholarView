import { Client } from "@atproto/lex";
import { describe, expect, it } from "vitest";
import { ConflictError, LexRepoApi, ReauthRequiredError } from "../src/pds/client.js";
import { rawBlobCid } from "../src/util/hash.js";
import { ME, PNG_BYTES } from "./helpers.js";

type Captured = { path: string; method: string; headers: Headers; body?: unknown };

function fakeAgent(responder: (req: Captured) => Response) {
  const requests: Captured[] = [];
  const agent = {
    did: ME as `did:${string}:${string}`,
    async fetchHandler(path: `/${string}`, init: RequestInit) {
      const headers = new Headers(init.headers);
      let body: unknown;
      if (init.body instanceof Uint8Array) body = init.body;
      else if (typeof init.body === "string") body = JSON.parse(init.body);
      else if (init.body) body = new Uint8Array(await new Response(init.body as ConstructorParameters<typeof Response>[0]).arrayBuffer());
      const req = { path, method: init.method ?? "GET", headers, body };
      requests.push(req);
      return responder(req);
    },
  };
  return { api: new LexRepoApi(new Client(agent)), requests };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

describe("LexRepoApi (real @atproto/lex Client, fake transport)", () => {
  it("createRecord sends repo, collection, rkey and $type", async () => {
    const { api, requests } = fakeAgent(() => json(200, { uri: `at://${ME}/sci.peer.article/3abc`, cid: CID }));
    const ref = await api.createRecord({
      repo: ME,
      collection: "sci.peer.article",
      rkey: "3l3qo2vutsw2b",
      record: { title: "T", blocks: [], createdAt: "2026-12-06T00:00:00.000Z" },
    });
    expect(ref.cid).toBe(CID);
    expect(requests[0]!.path).toMatch(/^\/xrpc\/com\.atproto\.repo\.createRecord/);
    expect(requests[0]!.body).toMatchObject({
      repo: ME,
      collection: "sci.peer.article",
      rkey: "3l3qo2vutsw2b",
      record: { $type: "sci.peer.article", title: "T" },
    });
  });

  it("putRecord sends swapRecord and maps InvalidSwap to ConflictError", async () => {
    const { api, requests } = fakeAgent(() => json(400, { error: "InvalidSwap", message: "Record was at x" }));
    await expect(
      api.putRecord({ repo: ME, collection: "sci.peer.article", rkey: "3l3qo2vutsw2b", record: { title: "T" }, swapRecord: CID }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(requests[0]!.path).toMatch(/com\.atproto\.repo\.putRecord/);
    expect(requests[0]!.body).toMatchObject({ swapRecord: CID, rkey: "3l3qo2vutsw2b" });
  });

  it("getRecord returns null for RecordNotFound and JSON blob refs otherwise", async () => {
    const blobCid = rawBlobCid(PNG_BYTES);
    let found = false;
    const { api, requests } = fakeAgent(() =>
      found
        ? json(200, {
            uri: `at://${ME}/sci.peer.article/3l3qo2vutsw2b`,
            cid: CID,
            value: {
              $type: "sci.peer.article",
              title: "T",
              images: [{ path: "a.png", blob: { $type: "blob", ref: { $link: blobCid }, mimeType: "image/png", size: 10 } }],
            },
          })
        : json(400, { error: "RecordNotFound", message: "Could not locate record" }),
    );
    expect(await api.getRecord({ repo: ME, collection: "sci.peer.article", rkey: "3l3qo2vutsw2b" })).toBeNull();
    expect(requests[0]!.path).toContain(`repo=${encodeURIComponent(ME)}`);
    found = true;
    const rec = await api.getRecord({ repo: ME, collection: "sci.peer.article", rkey: "3l3qo2vutsw2b" });
    expect((rec!.value as { images: Array<{ blob: { ref: { $link: string } } }> }).images[0]!.blob.ref.$link).toBe(blobCid);
  });

  it("uploadBlob sends raw bytes with the MIME type and maps 401 to re-login", async () => {
    const blobCid = rawBlobCid(PNG_BYTES);
    let fail = false;
    const { api, requests } = fakeAgent(() =>
      fail
        ? json(401, { error: "AuthenticationRequired", message: "expired" })
        : json(200, { blob: { $type: "blob", ref: { $link: blobCid }, mimeType: "image/png", size: PNG_BYTES.length } }),
    );
    const blob = await api.uploadBlob(new Uint8Array(PNG_BYTES), "image/png");
    expect(blob).toEqual({ $type: "blob", ref: { $link: blobCid }, mimeType: "image/png", size: PNG_BYTES.length });
    expect(requests[0]!.headers.get("content-type")).toBe("image/png");
    fail = true;
    await expect(api.uploadBlob(new Uint8Array(PNG_BYTES), "image/png")).rejects.toBeInstanceOf(ReauthRequiredError);
  });
});
