import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Wire contracts for https://docs.flashdrive.space/reference. The API may add fields and enum values,
// so unknown fields are dropped and documented enums decode as plain strings.

/** Absent and null both decode to null: the docs use them interchangeably for "not known yet". */
const nullable = <S extends Schema.Constraint>(schema: S) =>
  Schema.NullOr(schema).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

/** Counts arrive as integers on some routes and as decimal strings on others. */
const ByteCount = Schema.Union([Schema.Number, Schema.String]);

const MetadataValue = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.String),
]);
export const FlashDriveMetadata = Schema.Record(Schema.String, MetadataValue);
export type FlashDriveMetadata = typeof FlashDriveMetadata.Type;

/** `status` is `creating`, `ready` or `failed`; the SDK docs also name `provisioning`. */
export const FlashDriveDrive = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: nullable(Schema.String),
  status: nullable(Schema.String),
  documentCount: nullable(ByteCount),
  etag: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ documentCount: "document_count" }));
export type FlashDriveDrive = typeof FlashDriveDrive.Type;

export const FlashDriveDriveUsage = Schema.Struct({
  documentCount: Schema.Number,
  sourceBytes: Schema.Number,
  deletedDocumentCount: Schema.Number,
  deletedSourceBytes: Schema.Number,
  storedBytes: Schema.Number,
}).pipe(
  Schema.encodeKeys({
    documentCount: "document_count",
    sourceBytes: "source_bytes",
    deletedDocumentCount: "deleted_document_count",
    deletedSourceBytes: "deleted_source_bytes",
    storedBytes: "stored_bytes",
  }),
);
export type FlashDriveDriveUsage = typeof FlashDriveDriveUsage.Type;

export const FlashDriveDefaultDrive = Schema.Struct({
  defaultDriveId: nullable(Schema.String),
  version: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ defaultDriveId: "default_drive_id" }));
export type FlashDriveDefaultDrive = typeof FlashDriveDefaultDrive.Type;

export const FlashDriveFolder = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentFolderId: nullable(Schema.String),
  version: nullable(Schema.String),
  path: nullable(Schema.String),
  depth: nullable(Schema.Number),
  createdAt: nullable(Schema.String),
  etag: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ parentFolderId: "parent_folder_id", createdAt: "created_at" }));
export type FlashDriveFolder = typeof FlashDriveFolder.Type;

export const FlashDriveEnsuredFolders = Schema.Struct({
  folders: Schema.Array(Schema.Struct({ path: Schema.String, id: Schema.String })),
});

export const FlashDriveFolderSummary = Schema.Struct({
  folders: Schema.Number,
  documents: Schema.Number,
  bytes: ByteCount,
  capped: Schema.Boolean,
});
export type FlashDriveFolderSummary = typeof FlashDriveFolderSummary.Type;

export const FlashDriveFolderDeletion = Schema.Struct({
  operationId: Schema.String,
  state: nullable(Schema.String),
  foldersTotal: Schema.Number,
  documentsTotal: Schema.Number,
  documentsDeleted: nullable(Schema.Number),
}).pipe(
  Schema.encodeKeys({
    operationId: "operation_id",
    foldersTotal: "folders_total",
    documentsTotal: "documents_total",
    documentsDeleted: "documents_deleted",
  }),
);
export type FlashDriveFolderDeletion = typeof FlashDriveFolderDeletion.Type;

/**
 * One row of the file listing. The docs define `path` both as the external ID and as folder names
 * plus file name, and those differ after a move or rename. Derive a location from `folderId` and
 * `filename`, and identify the file by `documentId`.
 */
export const FlashDriveFileEntry = Schema.Struct({
  documentId: Schema.String,
  path: Schema.String,
  externalId: nullable(Schema.String),
  filename: nullable(Schema.String),
  folderId: nullable(Schema.String),
  format: nullable(Schema.String),
  sizeBytes: nullable(ByteCount),
  revision: Schema.String,
  searchable: nullable(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    documentId: "document_id",
    externalId: "external_id",
    folderId: "folder_id",
    sizeBytes: "size_bytes",
  }),
);
export type FlashDriveFileEntry = typeof FlashDriveFileEntry.Type;

/**
 * `contentRevision` identifies the current bytes. `latestRevision` guards the next change, and also
 * rises when only the name or folder changes. Before a change, check that `contentRevision` is still
 * the one you read, then name `latestRevision`: a fresh `latestRevision` alone would let you
 * overwrite another writer.
 */
export const FlashDriveDocument = Schema.Struct({
  id: Schema.String,
  externalId: Schema.String,
  filename: nullable(Schema.String),
  sourceFormat: nullable(Schema.String),
  sourceBytes: nullable(ByteCount),
  textStatus: nullable(Schema.String),
  textStatusReason: nullable(Schema.String),
  latestRevision: Schema.String,
  contentRevision: nullable(Schema.String),
  folderId: nullable(Schema.String),
  metadata: FlashDriveMetadata.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  operationId: nullable(Schema.String),
  operationState: nullable(Schema.String),
  kind: nullable(Schema.String),
  createdAt: nullable(Schema.String),
  updatedAt: nullable(Schema.String),
}).pipe(
  Schema.encodeKeys({
    externalId: "external_id",
    sourceFormat: "source_format",
    sourceBytes: "source_bytes",
    textStatus: "text_status",
    textStatusReason: "text_status_reason",
    latestRevision: "latest_revision",
    contentRevision: "content_revision",
    folderId: "folder_id",
    operationId: "operation_id",
    operationState: "operation_state",
    createdAt: "created_at",
    updatedAt: "updated_at",
  }),
);
export type FlashDriveDocument = typeof FlashDriveDocument.Type;

export const FlashDriveText = Schema.Struct({
  documentId: Schema.String,
  revision: Schema.String,
  mode: Schema.String,
  text: Schema.String,
  startLine: nullable(Schema.Number),
  endLine: nullable(Schema.Number),
  nextLine: nullable(Schema.Number),
  totalLines: nullable(Schema.Number),
  lineTruncated: nullable(Schema.Boolean),
  offset: nullable(Schema.Number),
  length: nullable(Schema.Number),
  nextOffset: nullable(Schema.Number),
  totalBytes: nullable(Schema.Number),
}).pipe(
  Schema.encodeKeys({
    documentId: "document_id",
    startLine: "start_line",
    endLine: "end_line",
    nextLine: "next_line",
    totalLines: "total_lines",
    lineTruncated: "line_truncated",
    nextOffset: "next_offset",
    totalBytes: "total_bytes",
  }),
);
export type FlashDriveText = typeof FlashDriveText.Type;

export const FlashDriveFileLink = Schema.Struct({
  url: Schema.RedactedFromValue(Schema.String),
  expiresAt: Schema.String,
  sizeBytes: nullable(ByteCount),
  etag: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ expiresAt: "expires_at", sizeBytes: "size_bytes" }));
export type FlashDriveFileLink = typeof FlashDriveFileLink.Type;

/** `committedRevision` is null until the service knows it. */
export const FlashDriveEditReceipt = Schema.Struct({
  uploadId: Schema.String,
  operationId: nullable(Schema.String),
  baseRevision: nullable(Schema.String),
  committedRevision: nullable(Schema.String),
  sizeBytes: ByteCount,
  sha256: Schema.String,
}).pipe(
  Schema.encodeKeys({
    uploadId: "upload_id",
    operationId: "operation_id",
    baseRevision: "base_revision",
    committedRevision: "committed_revision",
    sizeBytes: "size_bytes",
  }),
);
export type FlashDriveEditReceipt = typeof FlashDriveEditReceipt.Type;

/**
 * Answer to a move, rename, delete or text-record write. A move that changes nothing answers 200 in a
 * form the docs do not spell out, so every field may be missing.
 */
export const FlashDriveMutationReceipt = Schema.Struct({
  operationId: nullable(Schema.String),
  documents: Schema.Array(
    Schema.Struct({ id: nullable(Schema.String), revision: nullable(Schema.String) }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  sequence: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ operationId: "operation_id" }));
export type FlashDriveMutationReceipt = typeof FlashDriveMutationReceipt.Type;

/**
 * One row of the version 2 change feed. `kind` is `upsert`, `delete`, or begins `folder_`. Rows can
 * repeat, and a `delete` can carry only `documentId` and `revision`.
 */
export const FlashDriveChange = Schema.Struct({
  sequence: nullable(Schema.String),
  kind: Schema.String,
  documentId: nullable(Schema.String),
  revision: nullable(Schema.String),
  externalId: nullable(Schema.String),
  folderId: nullable(Schema.String),
  filename: nullable(Schema.String),
  operationId: nullable(Schema.String),
  operationState: nullable(Schema.String),
}).pipe(
  Schema.encodeKeys({
    documentId: "document_id",
    externalId: "external_id",
    folderId: "folder_id",
    operationId: "operation_id",
    operationState: "operation_state",
  }),
);
export type FlashDriveChange = typeof FlashDriveChange.Type;

export const FlashDriveChangePage = Schema.Struct({
  changes: Schema.Array(FlashDriveChange),
  cursor: Schema.String,
  hasMore: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  sequence: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ hasMore: "has_more" }));
export type FlashDriveChangePage = typeof FlashDriveChangePage.Type;

export const FlashDrivePreparedUpload = Schema.Struct({ id: Schema.String, state: Schema.String });

export const FlashDriveTransferInstructions = Schema.Struct({
  transport: Schema.String,
  url: nullable(Schema.String),
  headers: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
});

export const FlashDriveUpload = Schema.Struct({
  id: Schema.String,
  state: Schema.String,
  documentId: nullable(Schema.String),
  operationId: nullable(Schema.String),
  committedRevision: nullable(Schema.String),
  errorCode: nullable(Schema.String),
}).pipe(
  Schema.encodeKeys({
    documentId: "document_id",
    operationId: "operation_id",
    committedRevision: "committed_revision",
    errorCode: "error_code",
  }),
);
export type FlashDriveUpload = typeof FlashDriveUpload.Type;

/** `status` is `queued`, `running`, `searchable` (processing finished) or `failed`. */
export const FlashDriveOperation = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  errorCode: nullable(Schema.String),
  createdAt: nullable(Schema.String),
  completedAt: nullable(Schema.String),
  documentCount: nullable(Schema.Number),
}).pipe(
  Schema.encodeKeys({
    errorCode: "error_code",
    createdAt: "created_at",
    completedAt: "completed_at",
    documentCount: "document_count",
  }),
);
export type FlashDriveOperation = typeof FlashDriveOperation.Type;

export const FlashDriveIngestionMetrics = Schema.Struct({
  activeTransfers: Schema.Number,
  transferLimit: Schema.Number,
  outstandingLimit: Schema.Number,
}).pipe(
  Schema.encodeKeys({
    activeTransfers: "active_transfers",
    transferLimit: "transfer_limit",
    outstandingLimit: "outstanding_limit",
  }),
);
export type FlashDriveIngestionMetrics = typeof FlashDriveIngestionMetrics.Type;

export const FlashDriveContext = Schema.Struct({
  workspaceId: Schema.String,
  permission: nullable(Schema.String),
  defaultDriveId: nullable(Schema.String),
}).pipe(Schema.encodeKeys({ workspaceId: "workspace_id", defaultDriveId: "default_drive_id" }));
export type FlashDriveContext = typeof FlashDriveContext.Type;

export const FlashDriveLimits = Schema.Struct({
  maxDriveDocuments: Schema.Number,
  maxDriveSourceBytes: Schema.Number,
  maxFileBytes: Schema.Number,
  maxTextBytes: Schema.Number,
}).pipe(
  Schema.encodeKeys({
    maxDriveDocuments: "max_drive_documents",
    maxDriveSourceBytes: "max_drive_source_bytes",
    maxFileBytes: "max_file_bytes",
    maxTextBytes: "max_text_bytes",
  }),
);
export type FlashDriveLimits = typeof FlashDriveLimits.Type;

const sandboxTokenFields = {
  id: Schema.String,
  name: nullable(Schema.String),
  driveId: Schema.String,
  folderId: nullable(Schema.String),
  access: Schema.String,
  createdAt: nullable(Schema.String),
  expiresAt: Schema.String,
  revokedAt: nullable(Schema.String),
  state: nullable(Schema.String),
};
const sandboxTokenKeys = {
  driveId: "drive_id",
  folderId: "folder_id",
  createdAt: "created_at",
  expiresAt: "expires_at",
  revokedAt: "revoked_at",
} as const;

export const FlashDriveSandboxToken = Schema.Struct(sandboxTokenFields).pipe(
  Schema.encodeKeys(sandboxTokenKeys),
);
export type FlashDriveSandboxToken = typeof FlashDriveSandboxToken.Type;

/** `token` is the secret. The service returns it once. */
export const FlashDriveMintedSandboxToken = Schema.Struct({
  ...sandboxTokenFields,
  token: Schema.RedactedFromValue(Schema.String),
}).pipe(Schema.encodeKeys(sandboxTokenKeys));
export type FlashDriveMintedSandboxToken = typeof FlashDriveMintedSandboxToken.Type;

const page = <S extends Schema.Constraint>(entry: S) =>
  Schema.Struct({ data: Schema.Array(entry), nextCursor: nullable(Schema.String) }).pipe(
    Schema.encodeKeys({ nextCursor: "next_cursor" }),
  );

export const FlashDriveDrivePage = page(FlashDriveDrive);
export const FlashDriveFolderPage = page(FlashDriveFolder);
export const FlashDriveDocumentPage = page(FlashDriveDocument);
export const FlashDriveSandboxTokenPage = page(FlashDriveSandboxToken);

/** `complete: false` means the call stopped early: a missing file is then not evidence of deletion. */
export const FlashDriveFilePage = Schema.Struct({
  data: Schema.Array(FlashDriveFileEntry),
  nextCursor: nullable(Schema.String),
  complete: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
}).pipe(Schema.encodeKeys({ nextCursor: "next_cursor" }));
export type FlashDriveFilePage = typeof FlashDriveFilePage.Type;

export const FlashDriveErrorEnvelope = Schema.Struct({
  error: Schema.Struct({
    type: nullable(Schema.String),
    code: Schema.String,
    retryable: nullable(Schema.String),
    retryKey: nullable(Schema.String),
    requestId: nullable(Schema.String),
    details: Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
  }).pipe(Schema.encodeKeys({ retryKey: "retry_key", requestId: "request_id" })),
});
export type FlashDriveErrorEnvelope = typeof FlashDriveErrorEnvelope.Type;
