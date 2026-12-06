type DidDocument = {
  service?: Array<{ id?: string; type?: string; serviceEndpoint?: unknown }>;
};

function didDocumentUrl(did: string): string | null {
  if (did.startsWith("did:plc:")) {
    return `https://plc.directory/${encodeURIComponent(did)}`;
  }
  if (did.startsWith("did:web:")) {
    // did:web without a path: https://<host>/.well-known/did.json
    // (atproto only supports hostname-level did:web).
    const host = decodeURIComponent(did.slice("did:web:".length));
    if (!host || host.includes("/") || host.includes(":")) return null;
    return `https://${host}/.well-known/did.json`;
  }
  return null;
}

export function pdsEndpointFromDidDocument(doc: unknown): string | null {
  if (!doc || typeof doc !== "object") return null;
  const services = (doc as DidDocument).service;
  if (!Array.isArray(services)) return null;
  const pds = services.find(
    (s) =>
      s &&
      (s.id === "#atproto_pds" || s.id?.endsWith("#atproto_pds") ||
        s.type === "AtprotoPersonalDataServer"),
  );
  return typeof pds?.serviceEndpoint === "string" ? pds.serviceEndpoint.replace(/\/+$/, "") : null;
}

/** Resolve a DID (plc or web) to its PDS endpoint via the DID Document. */
export async function resolvePdsEndpoint(
  did: string,
  fetchImpl: typeof fetch = fetch,
  init: RequestInit = { cache: "force-cache" },
): Promise<string | null> {
  const url = didDocumentUrl(did);
  if (!url) return null;
  try {
    const res = await fetchImpl(url, init);
    if (!res.ok) return null;
    return pdsEndpointFromDidDocument(await res.json());
  } catch {
    return null;
  }
}
