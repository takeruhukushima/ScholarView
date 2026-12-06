import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import { localImageCid } from "./drafts.js";
import { MAX_IMAGE_BYTES } from "./validate.js";

export type InspectedImage = {
  sourcePath: string;
  mimeType: string;
  size: number;
  cid: string;
};

function sniffMime(bytes: Uint8Array, filePath: string): string | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const head = Buffer.from(b.subarray(0, 32)).toString("latin1");
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.slice(4, 8) === "ftyp" && /^(avif|avis)/.test(head.slice(8, 12))) return "image/avif";
  if (extname(filePath).toLowerCase() === ".svg") {
    const text = Buffer.from(b.subarray(0, 512)).toString("utf8").trimStart();
    if (text.startsWith("<svg") || text.startsWith("<?xml")) return "image/svg+xml";
  }
  return null;
}

/** Validate a local image: exists, is a regular file, is image/*, and is <= 10 MB. */
export async function inspectImage(
  sourcePath: string,
  baseDir: string = process.cwd(),
): Promise<{ ok: true; image: InspectedImage } | { ok: false; error: string }> {
  const absolute = isAbsolute(sourcePath) ? sourcePath : resolve(baseDir, sourcePath);
  let info;
  try {
    info = await stat(absolute);
  } catch {
    return { ok: false, error: `image file not found: ${absolute}` };
  }
  if (!info.isFile()) return { ok: false, error: `not a regular file: ${absolute}` };
  if (info.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: `${absolute} is ${info.size} bytes; the maximum is ${MAX_IMAGE_BYTES} bytes (10 MB).` };
  }
  const bytes = await readFile(absolute);
  const mimeType = sniffMime(bytes, absolute);
  if (!mimeType) {
    return { ok: false, error: `${absolute} is not a supported image (png, jpeg, gif, webp, avif, svg).` };
  }
  return { ok: true, image: { sourcePath: absolute, mimeType, size: bytes.length, cid: localImageCid(bytes) } };
}
