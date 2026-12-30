import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { localOnlyReason } from "./roamingScope.ts";
import { captureWorkspace, WorkspaceCaptureError } from "./workspaceCapture.ts";

const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;

export const previewRoaming = Effect.fn("Roaming.preview")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!directory.trim())
    return yield* new WorkspaceCaptureError({ reason: "invalid-root", paths: [] });
  const cwd = yield* fs.realPath(path.resolve(directory));
  const git = yield* GitVcsDriver.makeVcsDriverShape();
  const repository = yield* git.detectRepository(cwd);
  if (!repository) return yield* new WorkspaceCaptureError({ reason: "invalid-root", paths: [] });
  const root = yield* fs.realPath(repository.rootPath);
  const relative = path.relative(root, cwd);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    return yield* new WorkspaceCaptureError({ reason: "invalid-root", paths: [] });
  }
  // Git lists from cwd, which would hide any excluded ancestor inside the checkout.
  const reason = localOnlyReason(relative);
  if (reason) return { files: [], totalBytes: 0, omitted: [{ path: ".", reason }] };
  const listPaths = git
    .listWorkspaceFiles(cwd)
    .pipe(
      Effect.flatMap(({ paths, truncated }) =>
        truncated
          ? Effect.fail(new WorkspaceCaptureError({ reason: "incomplete", paths: [] }))
          : Effect.succeed(paths),
      ),
    );
  const capture = yield* captureWorkspace({ cwd, listPaths, maxBytes: MAX_PREVIEW_BYTES });
  return {
    files: capture.files.map(({ path, kind, bytes }) => ({
      path,
      kind,
      sizeBytes: bytes.byteLength,
    })),
    totalBytes: capture.files.reduce((sum, file) => sum + file.bytes.byteLength, 0),
    omitted: capture.omitted,
  };
}, Effect.provide(VcsProcess.layer));
