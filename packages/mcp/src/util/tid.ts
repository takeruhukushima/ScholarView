import { randomInt } from "node:crypto";

const S32 = "234567abcdefghijklmnopqrstuvwxyz";
export const TID_REGEX = /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/;

let lastTimestamp = 0;

function s32encode(value: bigint, length: number): string {
  let out = "";
  let v = value;
  for (let i = 0; i < length; i += 1) {
    out = S32[Number(v % 32n)] + out;
    v /= 32n;
  }
  return out;
}

/** Generate an AT Protocol TID record key (microsecond timestamp + clock id). */
export function generateTid(nowMs: number = Date.now()): string {
  let micros = nowMs * 1000;
  if (micros <= lastTimestamp) micros = lastTimestamp + 1;
  lastTimestamp = micros;
  const clockId = BigInt(randomInt(0, 1024));
  const value = (BigInt(micros) << 10n) | clockId;
  return s32encode(value, 13);
}
