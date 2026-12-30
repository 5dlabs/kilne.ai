import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { captureWorkspace, WorkspaceCaptureError } from "./workspaceCapture.ts";

const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;

export const previewRoaming = Effect.fn("Roaming.preview")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.realPath(path.resolve(directory));
  const git = yield* GitVcsDriver.makeVcsDriverShape();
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
