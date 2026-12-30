// @effect-diagnostics nodeBuiltinImport:off - synthetic service fixture, outside any Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

// A synthetic drive that follows the documented rules, not the live service. It proves how the client
// behaves when the docs hold; it cannot prove that the docs hold.

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Uint8Array;
}

export interface FakeResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
}

/**
 * `lost-request` never reaches the service. `lost-answer` is handled, then the answer is lost.
 * `gateway-timeout` is handled too, but a proxy answers 504 in its place.
 */
export type Fault =
  | "lost-request"
  | "lost-answer"
  | "gateway-timeout"
  | "short-body"
  | "hang"
  | FakeResponse;

interface StoredFile {
  readonly id: string;
  externalId: string;
  filename: string;
  folderId: string | null;
  format: string;
  metadata: Record<string, unknown>;
  revision: number;
  contentRevision: number;
  bytes: Uint8Array;
}

interface PreparedFile {
  readonly external_id: string;
  readonly filename: string;
  readonly format: string;
  readonly folder_id?: string | null;
  readonly metadata?: Record<string, unknown>;
  readonly size_bytes: number;
  readonly sha256: string;
  readonly document_id?: string;
  readonly expected_revision?: string;
}

interface StoredUpload {
  readonly id: string;
  readonly file: PreparedFile;
  state: string;
  bytes: Uint8Array | undefined;
  documentId: string | null;
  revision: string | null;
  committedRevision: string | null;
}

export const TOKEN = "synthetic-token";
export const DRIVE = "drive-1";

const encode = (value: string) => new TextEncoder().encode(value);
const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

export const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): FakeResponse => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: encode(JSON.stringify(body)),
});

const ADVICE: Record<string, readonly [type: string, retryable: string, retryKey: string]> = {
  400: ["invalid", "never", "new"],
  401: ["auth", "never", "new"],
  402: ["payment_required", "after_change", "new"],
  403: ["permission", "never", "new"],
  404: ["not_found", "never", "new"],
  409: ["conflict", "after_change", "new"],
  410: ["not_found", "never", "new"],
  412: ["precondition", "after_change", "new"],
  415: ["invalid", "never", "new"],
  428: ["precondition", "after_change", "new"],
  429: ["rate_limit", "after_retry_after", "same"],
  503: ["unavailable", "after_backoff", "same"],
};

/** A documented error envelope. `overrides` changes its advice, details or type. */
export const refusal = (
  status: number,
  code: string,
  overrides: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): FakeResponse => {
  const [type, retryable, retry_key] = ADVICE[status] ?? ["unavailable", "after_backoff", "same"];
  return json(
    status,
    {
      error: {
        type,
        code,
        status,
        message: "synthetic",
        retryable,
        retry_key,
        request_id: "request-1",
        details: {},
        ...overrides,
      },
    },
    headers,
  );
};

export const makeFakeFlashDrive = () => {
  const files = new Map<string, StoredFile>();
  const uploads = new Map<string, StoredUpload>();
  const replays = new Map<string, { readonly digest: string; readonly answer: FakeResponse }>();
  const log: Array<Record<string, unknown>> = [];
  const requests: Array<FakeRequest> = [];
  const faults: Array<{ readonly on: RegExp; readonly fault: Fault; times: number }> = [];
  let ids = 0;
  const settings = {
    transport: "proxy" as "proxy" | "direct",
    signedOrigin: "https://storage.example",
    /** How many status reads pass before an accepted upload names its revision. */
    settleReads: 0,
    beforeComplete: undefined as (() => void) | undefined,
    /** Processing raises `latest_revision`, not `content_revision`, once an upload completes. */
    processingRaisesRevision: false,
    /** Listings leave out files changed since this was turned on. Reads by ID still find them. */
    listingLags: false,
    /** The docs define a listing's `path` both ways. A folder is named by its ID here. */
    pathFollows: "external_id" as "external_id" | "location",
  };
  const unlisted = new Set<string>();

  const nextId = (kind: string) => `${kind}-${++ids}`;
  const record = (kind: string, file: StoredFile) => {
    if (settings.listingLags) unlisted.add(file.id);
    log.push({
      sequence: String(log.length + 1),
      kind,
      document_id: file.id,
      revision: String(file.revision),
      ...(kind === "delete"
        ? {}
        : { external_id: file.externalId, folder_id: file.folderId, filename: file.filename }),
    });
  };
  const listed = () =>
    [...files.values()].filter((file) => !settings.listingLags || !unlisted.has(file.id));
  const pathOf = (file: StoredFile) =>
    settings.pathFollows === "external_id"
      ? file.externalId
      : [file.folderId ?? [], file.filename].flat().join("/");
  /** `*` and `?` stay within a folder, `**` crosses folders, and a bare name matches anywhere. */
  const matches = (pattern: string | null, path: string) =>
    pattern === null ||
    NodePath.posix.matchesGlob(
      pattern.includes("/") ? path : NodePath.posix.basename(path),
      pattern,
    );

  const store = (externalId: string, bytes: Uint8Array, more: Partial<StoredFile> = {}) => {
    const file: StoredFile = {
      id: nextId("document"),
      externalId,
      filename: externalId.split("/").at(-1)!,
      folderId: null,
      format: "file",
      metadata: {},
      revision: 1,
      contentRevision: 1,
      bytes,
      ...more,
    };
    files.set(file.id, file);
    return file;
  };
  const put = (externalId: string, content: string | Uint8Array, more?: Partial<StoredFile>) => {
    const bytes = typeof content === "string" ? encode(content) : content;
    const file = store(externalId, bytes, more);
    record("upsert", file);
    return file;
  };
  /** Another writer changing the file behind the client's back. */
  const overwrite = (id: string, content: string) => {
    const file = files.get(id)!;
    file.bytes = encode(content);
    file.contentRevision = ++file.revision;
    record("upsert", file);
  };

  const describe = (file: StoredFile) => ({
    id: file.id,
    external_id: file.externalId,
    filename: file.filename,
    source_format: file.format,
    source_bytes: file.bytes.length,
    text_status: "none",
    latest_revision: String(file.revision),
    content_revision: String(file.contentRevision),
    folder_id: file.folderId,
    metadata: file.metadata,
    created_at: "2026-01-01T00:00:00Z",
    a_field_added_later: { nested: true },
  });
  const describeUpload = (upload: StoredUpload) => ({
    id: upload.id,
    state: upload.state,
    document_id: upload.documentId,
    operation_id: upload.committedRevision === null ? null : `operation-${upload.id}`,
    committed_revision: upload.committedRevision,
    error_code: null,
  });
  const byExternalId = (externalId: string) =>
    [...files.values()].find((file) => file.externalId === externalId);
  const uploadConflict = (file: PreparedFile, taken: FakeResponse) => {
    if (file.document_id === undefined) {
      return byExternalId(file.external_id) === undefined ? undefined : taken;
    }
    const target = files.get(file.document_id);
    if (target === undefined) return refusal(404, "not_found");
    return String(target.revision) === file.expected_revision &&
      target.externalId === file.external_id
      ? undefined
      : refusal(412, "stale_version");
  };
  const commit = ({ file, bytes = new Uint8Array(), ...upload }: StoredUpload) => {
    const target =
      files.get(file.document_id ?? "") ?? store(file.external_id, bytes, { revision: 0 });
    target.bytes = bytes;
    target.filename = file.filename;
    target.contentRevision = ++target.revision;
    // The service replaces labels and folder; it does not merge them.
    target.metadata = file.metadata ?? {};
    target.folderId = file.folder_id ?? null;
    target.format = file.format;
    record("upsert", target);
    const revision = String(target.revision);
    if (settings.processingRaisesRevision) {
      target.revision++;
      record("upsert", target);
    }
    const committed: StoredUpload = {
      ...upload,
      file,
      bytes,
      state: "accepted",
      documentId: target.id,
      revision,
      committedRevision: settings.settleReads > 0 ? null : revision,
    };
    uploads.set(upload.id, committed);
    return committed;
  };

  const guarded = (request: FakeRequest, file: StoredFile): FakeResponse | undefined => {
    const tag = request.headers["if-match"];
    if (tag === undefined) return refusal(428, "precondition_required");
    return tag === `"${file.revision}"` ? undefined : refusal(412, "stale_version");
  };

  const documentRoute = (request: FakeRequest, id: string, tail: string): FakeResponse => {
    const file = files.get(id);
    if (file === undefined) return refusal(404, "not_found");
    const body = () => JSON.parse(new TextDecoder().decode(request.body));
    const changed = () => {
      file.contentRevision = ++file.revision;
      record("upsert", file);
      return json(202, {
        upload_id: nextId("upload"),
        operation_id: nextId("operation"),
        base_revision: String(file.revision - 1),
        committed_revision: String(file.revision),
        size_bytes: file.bytes.length,
        sha256: sha256(file.bytes),
      });
    };
    switch (`${request.method} ${tail}`) {
      case "GET ":
        return json(200, describe(file), { etag: `"${file.revision}"` });
      case "HEAD source":
      case "GET source": {
        const tag = request.headers["if-match"];
        const named = Number(tag?.slice(1, -1));
        if (tag !== undefined && !(named >= file.contentRevision && named <= file.revision)) {
          return refusal(412, "stale_version");
        }
        const headers = { etag: `"${file.revision}"`, "content-length": `${file.bytes.length}` };
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers["range"] ?? "");
        if (range === null) return { status: 200, headers, body: file.bytes };
        const start = Number(range[1]);
        if (start >= file.bytes.length) {
          return refusal(400, "invalid_json", { details: { field: "range" } });
        }
        const slice = file.bytes.slice(start, Number(range[2]) + 1);
        return {
          status: 206,
          headers: {
            ...headers,
            "content-length": `${slice.length}`,
            "content-range": `bytes ${start}-${start + slice.length - 1}/${file.bytes.length}`,
          },
          body: slice,
        };
      }
      case "PATCH source": {
        const stale = guarded(request, file);
        if (stale !== undefined) return stale;
        const kept = file.bytes.slice(
          0,
          Number(request.query.get("truncate") ?? file.bytes.length),
        );
        const offset =
          request.query.get("append") === "true"
            ? kept.length
            : Number(request.query.get("offset"));
        const next = new Uint8Array(Math.max(kept.length, offset + request.body.length));
        next.set(kept);
        next.set(request.body, offset);
        file.bytes = next;
        return changed();
      }
      case "POST edits": {
        const { expected_revision, edits } = body();
        if (expected_revision !== String(file.revision)) return refusal(412, "stale_version");
        let content = new TextDecoder().decode(file.bytes);
        for (const [index, edit] of edits.entries()) {
          if (content.split(edit.old).length !== 2) {
            return refusal(409, "edit_text_not_found", { details: { index } });
          }
          content = content.replace(edit.old, edit.new);
        }
        file.bytes = encode(content);
        return changed();
      }
      case "PATCH ": {
        const stale = guarded(request, file);
        if (stale !== undefined) return stale;
        const { folder_id, filename } = body();
        if (folder_id !== undefined) file.folderId = folder_id;
        if (filename !== undefined) file.filename = filename;
        file.revision++;
        record("upsert", file);
        return json(202, {
          operation_id: nextId("operation"),
          documents: [{ id, revision: String(file.revision) }],
        });
      }
      case "DELETE ": {
        const stale = guarded(request, file);
        if (stale !== undefined) return stale;
        files.delete(id);
        file.revision++;
        record("delete", file);
        return json(202, {
          operation_id: nextId("operation"),
          documents: [{ id, revision: String(file.revision) }],
        });
      }
    }
    return refusal(404, "not_found");
  };

  const uploadRoute = (request: FakeRequest, id: string, tail: string): FakeResponse => {
    const upload = uploads.get(id);
    if (upload === undefined) return refusal(404, "not_found");
    switch (`${request.method} ${tail}`) {
      case "GET ":
        if (upload.state === "accepted" && upload.committedRevision === null) {
          if (settings.settleReads-- <= 1) upload.committedRevision = upload.revision;
        }
        return json(200, describeUpload(upload));
      case "POST transfer":
        if (upload.state !== "awaiting_content") return refusal(409, "upload_sealed");
        return json(
          200,
          settings.transport === "proxy"
            ? { transport: "proxy" }
            : {
                transport: "direct",
                url: `${settings.signedOrigin}/signed/${id}?signature=${nextId("signature")}`,
                headers: { "x-storage-checksum": upload.file.sha256 },
                expires_in: 600,
              },
        );
      case "PUT content":
        return receive(upload, request.body);
      case "POST complete": {
        settings.beforeComplete?.();
        if (upload.bytes === undefined) return refusal(409, "upload_incomplete");
        const conflict = uploadConflict(upload.file, refusal(409, "already_exists"));
        if (conflict !== undefined) return conflict;
        return json(202, describeUpload(commit(upload)));
      }
    }
    return refusal(404, "not_found");
  };
  const receive = (upload: StoredUpload, bytes: Uint8Array): FakeResponse => {
    if (sha256(bytes) !== upload.file.sha256 || bytes.length !== upload.file.size_bytes) {
      return refusal(400, "checksum_mismatch");
    }
    upload.bytes = bytes.slice();
    return json(200, { id: upload.id, state: upload.state, uploaded: true });
  };

  const KNOWN_QUERY: Record<string, ReadonlyArray<string>> = {
    files: ["pattern", "folder_id", "limit", "cursor"],
    documents: ["folder_id", "limit", "cursor"],
    changes: ["version", "cursor", "limit"],
    source: ["offset", "append", "truncate", "disposition"],
  };

  const driveRoute = (request: FakeRequest, parts: ReadonlyArray<string>): FakeResponse => {
    const [group = "", id = "", tail = ""] = parts;
    const known = KNOWN_QUERY[tail === "" ? group : tail] ?? [];
    const unknown = [...request.query.keys()].find((name) => !known.includes(name));
    if (unknown !== undefined) {
      return refusal(400, "unknown_parameter", { details: { field: unknown } });
    }
    if (group === "files") {
      const start = Number(request.query.get("cursor") ?? 0);
      const limit = Number(request.query.get("limit") ?? 50);
      const all = listed().filter((file) => matches(request.query.get("pattern"), pathOf(file)));
      return json(200, {
        data: all.slice(start, start + limit).map((file) => ({
          document_id: file.id,
          path: pathOf(file),
          filename: file.filename,
          folder_id: file.folderId,
          format: file.format,
          size_bytes: file.bytes.length,
          revision: String(file.revision),
          searchable: true,
        })),
        next_cursor: start + limit < all.length ? String(start + limit) : null,
        complete: start + limit >= all.length && !(settings.listingLags && unlisted.size > 0),
      });
    }
    if (group === "changes") {
      if (request.query.get("version") !== "2") return refusal(410, "api_version_retired");
      const cursor = request.query.get("cursor");
      if (cursor === null) return json(200, { changes: [], cursor: `at-${log.length}` });
      const from = Number(cursor.replace("at-", ""));
      const limit = Number(request.query.get("limit") ?? 500);
      const changes = log.slice(from, from + limit);
      return json(200, {
        changes,
        cursor: `at-${from + changes.length}`,
        has_more: from + changes.length < log.length,
        sequence: String(log.length),
      });
    }
    if (group === "uploads" && id === "") {
      const file: PreparedFile = JSON.parse(new TextDecoder().decode(request.body));
      const conflict = uploadConflict(file, refusal(428, "precondition_required"));
      if (conflict !== undefined) return conflict;
      const upload: StoredUpload = {
        id: nextId("upload"),
        file,
        state: "awaiting_content",
        bytes: undefined,
        documentId: null,
        revision: null,
        committedRevision: null,
      };
      uploads.set(upload.id, upload);
      return json(201, { id: upload.id, state: upload.state, expires_in: 86_400 });
    }
    if (group === "uploads") return uploadRoute(request, id, tail);
    if (group === "documents" && id !== "") return documentRoute(request, id, tail);
    if (group === "documents" && request.method === "GET") {
      const start = Number(request.query.get("cursor") ?? 0);
      const limit = Number(request.query.get("limit") ?? 50);
      const all = listed();
      return json(200, {
        data: all.slice(start, start + limit).map(describe),
        next_cursor: start + limit < all.length ? String(start + limit) : null,
      });
    }
    return refusal(404, "not_found");
  };

  const route = (request: FakeRequest): FakeResponse => {
    const signed = /^\/signed\/([^/]+)$/.exec(request.path);
    if (signed !== null) {
      const upload = uploads.get(signed[1] ?? "");
      return upload === undefined ? refusal(404, "not_found") : receive(upload, request.body);
    }
    if (!/^[\w.-]+\/[\w.+-]+$/.test(request.headers["flashdrive-client"] ?? "")) {
      return refusal(400, "client_required");
    }
    if (request.headers["authorization"] !== `Bearer ${TOKEN}`) {
      return refusal(401, "invalid_credentials");
    }
    const parts = request.path.split("/").slice(1);
    if (parts[0] !== "v1" || parts[1] !== "drives" || parts[2] !== DRIVE) {
      return refusal(404, "not_found");
    }
    const key = request.headers["idempotency-key"];
    if (key === undefined) return driveRoute(request, parts.slice(3));
    const digest = sha256(
      encode(`${request.method} ${request.path}?${request.query} ${sha256(request.body)}`),
    );
    const seen = replays.get(key);
    if (seen !== undefined) {
      return seen.digest === digest ? seen.answer : refusal(409, "idempotency_conflict");
    }
    const answer = driveRoute(request, parts.slice(3));
    if (answer.status < 300) replays.set(key, { digest, answer });
    return answer;
  };

  /** Handles one request. `dropped` closes the connection without an answer; `hung` keeps it open. */
  const handle = (request: FakeRequest): FakeResponse | "dropped" | "hung" => {
    requests.push(request);
    const line = `${request.method} ${request.path}`;
    const planned = faults.find((entry) => entry.times > 0 && entry.on.test(line));
    if (planned === undefined) return route(request);
    planned.times--;
    if (planned.fault === "lost-request") return "dropped";
    if (planned.fault === "hang") return "hung";
    if (typeof planned.fault === "object") return planned.fault;
    const answer = route(request);
    if (planned.fault === "lost-answer") return "dropped";
    if (planned.fault === "gateway-timeout") {
      return { status: 504, headers: { "content-type": "text/html" }, body: encode("<html>") };
    }
    return {
      ...answer,
      headers: { ...answer.headers, "content-length": `${answer.body.length}` },
      body: answer.body.slice(0, Math.floor(answer.body.length / 2)),
    };
  };

  return {
    files,
    requests,
    settings,
    put,
    overwrite,
    handle,
    /** The service remembers a key for 24 hours. This is the moment after. */
    forgetKeys: () => replays.clear(),
    /** Plans a fault for the next `times` requests whose "METHOD /path" matches. */
    fail: (on: RegExp, fault: Fault, times = 1) => faults.push({ on, fault, times }),
    sent: (on: RegExp) =>
      requests.filter((request) => on.test(`${request.method} ${request.path}`)),
    content: (id: string) => new TextDecoder().decode(files.get(id)?.bytes),
  };
};
export type FakeFlashDrive = ReturnType<typeof makeFakeFlashDrive>;
