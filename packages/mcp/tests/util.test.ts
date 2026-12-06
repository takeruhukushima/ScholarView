import { isCidForBytes, parseCid } from "@atproto/lex";
import { describe, expect, it } from "vitest";
import { rawBlobCid, stableStringify } from "../src/util/hash.js";
import { TID_REGEX, generateTid } from "../src/util/tid.js";
import { PNG_BYTES } from "./helpers.js";

describe("util", () => {
  it("rawBlobCid matches the AT Protocol raw blob CID for the bytes", async () => {
    const cid = rawBlobCid(PNG_BYTES);
    expect(cid.startsWith("bafkrei")).toBe(true);
    expect(await isCidForBytes(parseCid(cid), PNG_BYTES)).toBe(true);
  });

  it("stableStringify is key-order independent", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("generates valid, increasing TIDs", () => {
    const a = generateTid(1_765_000_000_000);
    const b = generateTid(1_765_000_000_000);
    expect(a).toMatch(TID_REGEX);
    expect(b > a).toBe(true);
  });
});
