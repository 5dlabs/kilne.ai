# @t3tools/flashdrive

Our own TypeScript client for [FlashDrive's documented HTTP API](https://docs.flashdrive.space/reference). It is not FlashDrive's official Python SDK and does not promise the same behavior.

**Tested only offline**, against the text of the docs and a synthetic service built from them. It has never called the live API. Settle the [unknowns](#unknowns) against a real drive before you rely on it.

## Use

```ts
import { FlashDriveClient } from "@t3tools/flashdrive";

const layer = FlashDriveClient.layer({
  credential, // Effect<Redacted, FlashDriveCredentialError>, read before every attempt
  client: { name: "kiln", version },
}); // needs an HttpClient

const save = Effect.gen(function* () {
  const flashDrive = yield* FlashDriveClient.FlashDriveClient;
  const { document, bytes } = yield* flashDrive.files.snapshot({ driveId, documentId });
  return yield* flashDrive.uploads.replace({ driveId, base: document, bytes: change(bytes) });
});
```

The client never reads the environment or the disk. Interrupting the calling fiber closes the request.

Tests of code that uses this client can import `setup` from `@t3tools/flashdrive/testing`: the client joined to the synthetic service in memory, with settings for lost answers, a lagging listing and rising revisions.

## Rules callers rely on

### Two revisions

- **`contentRevision` identifies the bytes.** Compare and read by it. `uploads.create` and `uploads.replace` return it as `committedRevision`.
- **`latestRevision` guards the next change.** It also rises when only the name or folder changes, and perhaps after processing.
- To change a file, read it with `files.get`. If its `contentRevision` is still the one you know, name its `latestRevision`. Without that comparison you would overwrite another writer.

A change that names an older revision is `FlashDriveStaleVersionError`, and nothing is written.

### Creating and finding files

- **Creates never overwrite.** A taken `externalId` is `FlashDriveAlreadyExistsError`, whichever of the two documented answers (428 or 409) the service gives.
- **Confirm your own upload with `files.get`** and the returned `documentId`. A listing can lag.
- **Listings fail or are complete.** `files.listAll` fails if any page fails. Its `complete: false` means the index is still catching up, so a missing file is not evidence of deletion.
- **To list by key, compare `externalId` in `files.listAllDocuments`.** The docs disagree on what `pattern` matches after a move.
- **Use a distinct `filename` for each file in a folder**, without `/`. Moves refuse a name that is taken; the docs don't say whether uploads do.

### Lost answers

- **`FlashDriveOutcomeUnknownError` means the change may have applied.** Repeat the call with its `idempotencyKey` and the same input within 24 hours, or pass its `uploadId` to `uploads.resume`. Save your own key before the call if you must recover after a restart. If the repeat fails for another reason, such as a rejected credential, the first call is still unknown.
- **`FlashDriveUploadPendingError` means the service accepted the upload.** Pass its `uploadId` to `uploads.resume`.
- **`FlashDriveUploadInterruptedError` means no file changed.** Repeat with the same key to continue.
- **A repeat answers with the first result**, even if the file was changed or deleted since. Check with `files.get`.
- **After 24 hours** a repeated create fails as already existing and a repeated replace as stale, if the first one applied. Neither writes twice.
- **Only safe calls are repeated for you.** Reads and keyed changes are tried up to three times. Moves, renames, links and sandbox tokens have no documented key, so a lost answer to one is never repeated.

### Local files

Git data and `.env` files are always refused. Credentials, dependencies, caches and system files are refused by default; replace those rules with `localOnly`. This is a backstop on names, not a scan of contents: choose what roams before you call.

## API compatibility

Checked against the public docs on 2026-12-27. **Matches** means the client matches the docs, not that the service was seen to behave this way. Every request also sends `Authorization: Bearer` and `Flashdrive-Client`. Any of them can answer 401, 403, 404, 429 or 503.

| Operation                  | Route under `/v1/drives/{drive_id}`                                                                                                               | Specific headers                                      | Success                 | Documented refusals                                                                                                                                                                                                                        | Verdict                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `files.listAll`            | `GET /files`                                                                                                                                      | none                                                  | 200                     | 400 `invalid_cursor`, `invalid_limit`, `unknown_parameter`                                                                                                                                                                                 | Docs contradict: meaning of `path`, and whether a new file can be missing                 |
| `files.listAllDocuments`   | `GET /documents`                                                                                                                                  | none                                                  | 200                     | 400 as above                                                                                                                                                                                                                               | Matches. Completeness undocumented                                                        |
| `files.get`                | `GET /documents/{id}`                                                                                                                             | none                                                  | 200                     | 404 `not_found`                                                                                                                                                                                                                            | Matches                                                                                   |
| `files.readBytes`          | `GET /documents/{id}/source`                                                                                                                      | `If-Match`, `Range`                                   | 200, 206                | 400 `invalid_json` (range), 404 `source_unavailable`, 412 `stale_version`                                                                                                                                                                  | Matches. Which revision its `ETag` names is undocumented                                  |
| `uploads.create`           | `POST /uploads`, `POST /uploads/{id}/transfer`, `PUT /uploads/{id}/content` or the signed URL, `POST /uploads/{id}/complete`, `GET /uploads/{id}` | `Idempotency-Key` on each `POST` and `PUT` to the API | 201, 200, 200, 202, 200 | 428 `precondition_required` or 409 `already_exists` (key taken), 400 `checksum_mismatch`, `invalid_filename`, 409 `drive_limit_exceeded`, `upload_expired`, `upload_incomplete`, `upload_sealed`, 413 `file_too_large`, 429 `upload_limit` | Matches. Undocumented: size that needs multipart, and a taken `filename`                  |
| `uploads.replace`          | the same, with `document_id` and `expected_revision`                                                                                              | the same                                              | the same                | the same, and 412 `stale_version` at prepare or complete                                                                                                                                                                                   | Matches. Whether processing raises `latest_revision` is undocumented                      |
| `files.remove`             | `DELETE /documents/{id}`                                                                                                                          | `If-Match`, `Idempotency-Key`                         | 202                     | 412 `stale_version`, 428 `precondition_required`                                                                                                                                                                                           | Matches                                                                                   |
| `files.changes`            | `GET /changes?version=2`                                                                                                                          | none                                                  | 200                     | 400 `invalid_cursor`, 410 `cursor_reset`                                                                                                                                                                                                   | Matches. Whether it shows an upload before the listing does is undocumented               |
| Repeat after a lost answer | the same request                                                                                                                                  | the same key and body                                 | the first answer        | 409 `idempotency_conflict`, `request_in_progress`                                                                                                                                                                                          | Matches. That `/transfer` answers `upload_sealed` for a completed upload is our inference |

| Operation    | Docs                                                                                                                                                                                                                                                                                                  | Tests                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Listing      | [Find files](https://docs.flashdrive.space/reference/content-api#find-files), [SDK files](https://docs.flashdrive.space/sdk/files), [Find files guide](https://docs.flashdrive.space/getting-started/find-files), [Uploads and indexing](https://docs.flashdrive.space/platform/uploads-and-indexing) | `wireContract` "list files"; `files` "files.listAll"                                                                                            |
| Get by ID    | [Resources](https://docs.flashdrive.space/reference/content-api#resources)                                                                                                                                                                                                                            | `wireContract` "read a file's details and its bytes"; `uploads` "is found by ID and read by its revision while the listing still leaves it out" |
| Read bytes   | [Read files](https://docs.flashdrive.space/reference/content-api#read-files)                                                                                                                                                                                                                          | `wireContract` as above; `files` "files.readBytes"; `loopback`                                                                                  |
| Create       | [Uploads API](https://docs.flashdrive.space/reference/uploads-api)                                                                                                                                                                                                                                    | `wireContract` "create, replace and look up an upload"; `uploads` "uploads.create"; `loopback`                                                  |
| Replace      | [Replace a specific revision](https://docs.flashdrive.space/reference/uploads-api#replace-a-specific-revision)                                                                                                                                                                                        | `wireContract` as above; `uploads` "uploads.replace" and "when processing raises latestRevision after an upload"                                |
| Remove       | [Change files](https://docs.flashdrive.space/reference/content-api#change-files)                                                                                                                                                                                                                      | `wireContract` "remove a file and follow changes"; `files` "refuses every stale change and leaves the newer file alone"                         |
| Change feed  | [Follow changes](https://docs.flashdrive.space/reference/content-api#follow-changes)                                                                                                                                                                                                                  | `wireContract` as above; `files` "files.changes"                                                                                                |
| Lost answers | [Repeat an operation safely](https://docs.flashdrive.space/reference/authentication#repeat-an-operation-safely), [Retry safely](https://docs.flashdrive.space/reference/errors#retry-safely), [Upload recovery](https://docs.flashdrive.space/sdk/upload-recovery)                                    | `FlashDriveClient` "retries"; `uploads` "after an unknown outcome" and "after the service accepts an upload"; `loopback`                        |

## Untested

These are written from the docs and have no behavior tests: all of `drives`, `folders` and `sandboxTokens`; `files.createLink`, `readText`, `createText`, `replaceText` and `removeMany`; `uploads.operation` and `capacity`; `describeCredential` and `limits`.

## Not covered

| Gap                                                   | Why                                       |
| ----------------------------------------------------- | ----------------------------------------- |
| Recovery copies, full-text search and grep            | The docs don't give their bodies          |
| Restoring files or drives, listing deleted ones       | No documented HTTP route                  |
| Multipart, bulk uploads and imports                   | Not needed yet. A file must fit in memory |
| Moving a drive, or deleting one with its contents     | Needs a signed-in person                  |
| Setting the default drive                             | Changes the whole workspace               |
| Organizations, members, API keys, billing             | Needs a user session                      |
| Workspace files by kind, NDJSON and multi-record text | Not needed yet                            |

## Unknowns

Only a live drive can settle these. The docs leave them open or contradict themselves:

- Whether a file's `path`, and the `pattern` that filters it, follow the `externalId` (HTTP reference) or the folder and file name (SDK and MCP pages).
- Whether a finished upload can be missing from a listing. One page says a file appears as soon as its transfer finishes; another says the index can still be catching up. `/documents` has no flag for it.
- Whether processing raises `latestRevision`, or can raise `contentRevision`, after an upload.
- Whether a new upload may take a `filename` that another file in its folder has.
- Which revision the `ETag` of `/source` names.
- What `/transfer` answers for an upload that was already completed. The client checks the upload's status after `upload_sealed` or `upload_expired`; after other transfer instructions, it repeats the remaining steps with their first keys.
- Whether a file can still fail after `committed_revision` is known, and what state an expired upload reports. The client reports a state it does not know as pending.
- The size at which the service asks for multipart. The client then fails without sending bytes.
- Whether moves, renames, links and sandbox tokens accept an `Idempotency-Key`.
- Whether a sandbox token can read `/source`, and whether a key can be limited to one drive.
- How executable bits and symlinks travel. The API has no field for either.
