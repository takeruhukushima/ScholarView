/**
 * PDS access for the signed-in account only.
 *
 * `RepoApi` is the minimal surface used by the tools (getRecord / createRecord /
 * putRecord / uploadBlob). `LexRepoApi` implements it on top of the official
 * `@atproto/lex` Client with the OAuth session as its agent; tests use mocks.
 *
 * `PdsClient` wraps a RepoApi and refuses any repo other than the session DID.
 */
import { Client, jsonToLex, lexToJson, type LexMap, type LexValue } from "@atproto/lex";
import type { BlobRefJson } from "../article/validate.js";

export type RecordRef = { uri: string; cid: string };
export type FetchedRecord = RecordRef & { value: unknown };

export type CreateRecordInput = {
  repo: string;
  collection: string;
  rkey?: string;
  record: Record<string, unknown>;
};

export type PutRecordInput = {
  repo: string;
  collection: string;
  rkey: string;
  record: Record<string, unknown>;
  swapRecord: string;
};

export interface RepoApi {
  /** Returns null when the record does not exist. */
  getRecord(params: { repo: string; collection: string; rkey: string }): Promise<FetchedRecord | null>;
  createRecord(input: CreateRecordInput): Promise<RecordRef>;
  putRecord(input: PutRecordInput): Promise<RecordRef>;
  uploadBlob(bytes: Uint8Array, mimeType: string): Promise<BlobRefJson>;
}

/** Re-login is required (expired/revoked token, 401, or missing scope). */
export class ReauthRequiredError extends Error {
  readonly code = "reauth_required";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ReauthRequiredError";
  }
}

/** The record changed (swapRecord mismatch) or the rkey holds different content. */
export class ConflictError extends Error {
  readonly code = "conflict";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ConflictError";
  }
}

/** The request may or may not have reached the PDS (network failure, timeout, 5xx). */
export class OutcomeUnknownError extends Error {
  readonly code = "outcome_unknown";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "OutcomeUnknownError";
  }
}

/** Write attempted against a repo other than the signed-in account. */
export class ForbiddenRepoError extends Error {
  readonly code = "forbidden_repo";
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenRepoError";
  }
}

export class PdsRequestError extends Error {
  readonly code = "pds_error";
  constructor(
    message: string,
    readonly xrpcError?: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PdsRequestError";
  }
}

export class PdsClient {
  constructor(
    readonly did: string,
    private readonly api: RepoApi,
  ) {}

  private assertOwnRepo(repo: string | undefined): string {
    const target = repo ?? this.did;
    if (target !== this.did) {
      throw new ForbiddenRepoError(
        `Refusing to access repo ${target}: this server only writes to the signed-in account (${this.did}).`,
      );
    }
    return target;
  }

  async getRecord(collection: string, rkey: string, repo?: string): Promise<FetchedRecord | null> {
    return this.api.getRecord({ repo: this.assertOwnRepo(repo), collection, rkey });
  }

  async createRecord(collection: string, rkey: string | undefined, record: Record<string, unknown>, repo?: string) {
    return this.api.createRecord({ repo: this.assertOwnRepo(repo), collection, rkey, record });
  }

  async putRecord(
    collection: string,
    rkey: string,
    record: Record<string, unknown>,
    swapRecord: string,
    repo?: string,
  ) {
    return this.api.putRecord({ repo: this.assertOwnRepo(repo), collection, rkey, record, swapRecord });
  }

  async uploadBlob(bytes: Uint8Array, mimeType: string): Promise<BlobRefJson> {
    return this.api.uploadBlob(bytes, mimeType);
  }
}

type XrpcLikeError = Error & { error?: string; status?: number; success?: false };

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 522, 524]);
const AUTH_ERRORS = new Set([
  "AuthenticationRequired",
  "ExpiredToken",
  "InvalidToken",
  "InsufficientScope",
  "Forbidden",
]);

/** Map SDK / XRPC errors to the error classes above. */
export function mapPdsError(error: unknown, action: string): Error {
  if (
    error instanceof ReauthRequiredError ||
    error instanceof ConflictError ||
    error instanceof OutcomeUnknownError ||
    error instanceof ForbiddenRepoError
  ) {
    return error;
  }
  const e = error as XrpcLikeError;
  const name = e?.name ?? "";
  const code = typeof e?.error === "string" ? e.error : undefined;
  const status = typeof e?.status === "number" ? e.status : undefined;
  const message = e?.message || String(error);

  // OAuth session errors from @atproto/oauth-client.
  if (/^Token(Refresh|Revoked|Invalid)Error$/.test(name)) {
    return new ReauthRequiredError(
      `The saved session is no longer valid (${name}). Run "wadachi-mcp login" again.`,
      { cause: error },
    );
  }
  if (code === "InvalidSwap") {
    return new ConflictError(`${action}: the record was changed elsewhere (InvalidSwap).`, { cause: error });
  }
  if (status === 401 || (code && AUTH_ERRORS.has(code)) || (status === 403 && /scope/i.test(message))) {
    return new ReauthRequiredError(
      `${action} was rejected by the PDS (${code ?? status}): ${message}. ` +
        `The token may be expired or missing a scope. Run "wadachi-mcp login" again.`,
      { cause: error },
    );
  }
  if (
    name === "XrpcFetchError" ||
    name === "XrpcInternalError" ||
    name === "TypeError" ||
    name === "AbortError" ||
    name === "TimeoutError" ||
    (status !== undefined && RETRYABLE_STATUS.has(status))
  ) {
    return new OutcomeUnknownError(`${action}: network or server error (${code ?? status ?? name}): ${message}`, {
      cause: error,
    });
  }
  return new PdsRequestError(`${action} failed (${code ?? status ?? name}): ${message}`, code, status, {
    cause: error,
  });
}

function isNotFound(error: unknown): boolean {
  const e = error as XrpcLikeError;
  return e?.error === "RecordNotFound" || (e?.status === 400 && /not found/i.test(e?.message ?? ""));
}

/** RepoApi backed by the official @atproto/lex Client. */
export class LexRepoApi implements RepoApi {
  constructor(private readonly client: Client) {}

  async getRecord(params: { repo: string; collection: string; rkey: string }): Promise<FetchedRecord | null> {
    try {
      const res = await this.client.getRecord(params.collection as `${string}.${string}.${string}`, params.rkey, {
        repo: params.repo as `did:${string}:${string}`,
      });
      const body = res.body as { uri: string; cid?: string; value: LexValue };
      if (!body.cid) throw new PdsRequestError("getRecord returned no CID");
      return { uri: body.uri, cid: body.cid, value: lexToJson(body.value) };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw mapPdsError(error, "getRecord");
    }
  }

  async createRecord(input: CreateRecordInput): Promise<RecordRef> {
    try {
      const record = jsonToLex({ ...input.record, $type: input.collection }) as LexMap & {
        $type: `${string}.${string}.${string}`;
      };
      const res = await this.client.createRecord(record, input.rkey, {
        repo: input.repo as `did:${string}:${string}`,
      });
      return { uri: res.body.uri, cid: res.body.cid };
    } catch (error) {
      throw mapPdsError(error, "createRecord");
    }
  }

  async putRecord(input: PutRecordInput): Promise<RecordRef> {
    try {
      const record = jsonToLex({ ...input.record, $type: input.collection }) as LexMap & {
        $type: `${string}.${string}.${string}`;
      };
      const res = await this.client.putRecord(record, input.rkey, {
        repo: input.repo as `did:${string}:${string}`,
        swapRecord: input.swapRecord,
      });
      return { uri: res.body.uri, cid: res.body.cid };
    } catch (error) {
      throw mapPdsError(error, "putRecord");
    }
  }

  async uploadBlob(bytes: Uint8Array, mimeType: string): Promise<BlobRefJson> {
    try {
      const res = await this.client.uploadBlob(bytes, { encoding: mimeType as `${string}/${string}` });
      return lexToJson(res.body.blob as unknown as LexValue) as unknown as BlobRefJson;
    } catch (error) {
      throw mapPdsError(error, "uploadBlob");
    }
  }
}
