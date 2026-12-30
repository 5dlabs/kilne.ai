import {
  AnkraListAuthorityRequestsResult,
  AnkraListRepositoriesResult,
  AnkraListRunsResult,
  AnkraPipelineError,
  AnkraPipelineRunDetail,
  AnkraPipelineRunExtrasResult,
  AnkraPipelineStepLogsResult,
} from "./ankraPipeline.ts";
import { AuthSourceControlWriteScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  AssetCreateUrlInput,
  AssetCreateUrlResult,
  AttachmentCreateUploadUrlResult,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "./assets.ts";
import { ThreadId } from "./baseSchemas.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

const decodeAssetInput = Schema.decodeUnknownSync(AssetCreateUrlInput);
const decodeAssetResult = Schema.decodeSync(AssetCreateUrlResult);

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("keeps edge spaces in asset paths and workspaces", () => {
    const threadId = ThreadId.make("thread-1");

    for (const resource of [
      { _tag: "workspace-file", threadId, path: " report.png" },
      { _tag: "media-file", threadId, path: "/tmp/project/report.png " },
      { _tag: "draft-workspace-file", cwd: "/tmp/project ", path: " dir /report.png" },
      { _tag: "project-favicon", cwd: "/tmp/project ", path: " icon.png" },
      { _tag: "native-app-icon", app: { _tag: "app-path", path: "/Applications/My.app " } },
      {
        _tag: SOURCE_CONTROL_MEDIA_ASSET,
        cwd: "/tmp/project ",
        url: "https://raw.githubusercontent.com/owner/repo/main/shot.png",
      },
    ]) {
      expect(decodeAssetInput({ resource }).resource).toEqual(resource);
    }

    expect(
      decodeAssetResult({
        relativeUrl: "/api/assets/token.sig/%20icon.png",
        expiresAt: 10_000,
        sourcePath: " icon.png",
      }).sourcePath,
    ).toBe(" icon.png");
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });

  it("registers Ankra pipeline RPCs and round-trips tolerant run statuses", () => {
    const expectedMethods = [
      WS_METHODS.ankraListRepositories,
      WS_METHODS.ankraListRuns,
      WS_METHODS.ankraGetRun,
      WS_METHODS.ankraGetStepLogs,
      WS_METHODS.ankraGetRunExtras,
      WS_METHODS.ankraListAuthorityRequests,
      WS_METHODS.ankraDispatchRun,
      WS_METHODS.ankraRerun,
      WS_METHODS.ankraCancel,
    ] as const;

    for (const method of expectedMethods) {
      expect(WsRpcGroup.requests.get(method)).toBeDefined();
    }

    const getRun = WsRpcGroup.requests.get(WS_METHODS.ankraGetRun);
    if (getRun === undefined) throw new Error("ankra.getRun is not registered");
    expect(getRun.successSchema).toBe(AnkraPipelineRunDetail);

    const runCodec = Schema.toCodecJson(AnkraPipelineRunDetail);
    const rawDetail: unknown = {
      id: "run-id-1",
      runId: "umbrella-1",
      organisationId: "org-1",
      repositoryId: "repo-1",
      applicationId: null,
      definitionId: "def-1",
      runNumber: 42,
      trigger: "pull_request",
      triggerRef: "refs/pull/7/merge",
      headSha: "abcdef123456",
      baseSha: "123456abcdef",
      pullRequestNumber: 7,
      status: "future_ankra_status",
      outcome: null,
      errorClass: null,
      errorMessage: null,
      requestedBy: "github:octocat",
      authorityState: "approved",
      authorityDefinitionId: "def-1",
      queuedAt: "2026-12-11T00:00:00Z",
      startedAt: null,
      finishedAt: null,
      displayTitle: "CI check",
      headBranch: "feat/ankra",
      portalUrl: "https://platform.ankra.app/org/org-1/pipelines/repo-1/runs/run-id-1",
      steps: [],
      fullRunMessage: null,
    };
    const decodedRun = Schema.decodeUnknownSync(runCodec)(rawDetail);
    expect(decodedRun.status).toBe("unknown");
    expect(Schema.decodeSync(runCodec)(Schema.encodeSync(runCodec)(decodedRun))).toEqual(
      decodedRun,
    );

    const reposCodec = Schema.toCodecJson(AnkraListRepositoriesResult);
    const reposPayload: AnkraListRepositoriesResult = {
      configured: true,
      baseUrl: "https://platform.ankra.app",
      authSource: "settings",
      repositories: [
        {
          id: "repo-1",
          organisationId: "org-1",
          provider: "github",
          owner: "5dlabs",
          name: "kilne.ai",
          credentialName: "github-app",
          defaultBranch: "main",
          applicationId: null,
          clusterId: "cluster-1",
          mergeTrainEnabled: true,
          workspacesOnly: false,
          updatedAt: "2026-12-11T00:00:00Z",
        },
      ],
    };
    expect(Schema.decodeSync(reposCodec)(Schema.encodeSync(reposCodec)(reposPayload))).toEqual(
      reposPayload,
    );

    const logsCodec = Schema.toCodecJson(AnkraPipelineStepLogsResult);
    const logsPayload: AnkraPipelineStepLogsResult = {
      stepId: "step-1",
      source: "stream",
      lines: [{ seq: 1, line: "ok", stream: "stdout" }],
      nextSeq: 2,
      retentionExpired: false,
      note: null,
    };
    expect(Schema.decodeSync(logsCodec)(Schema.encodeSync(logsCodec)(logsPayload))).toEqual(
      logsPayload,
    );

    const extrasCodec = Schema.toCodecJson(AnkraPipelineRunExtrasResult);
    const extrasPayload: AnkraPipelineRunExtrasResult = {
      artifacts: [],
      tests: {
        runId: "run-id-1",
        hasReports: true,
        counts: { total: 10, passed: 9, failed: 1, skipped: 0, flaky: 0 },
        durationMs: 1200,
        failed: [{ name: "should pass", suite: "unit", durationMs: 42, message: "boom" }],
      },
      findings: [],
    };
    expect(Schema.decodeSync(extrasCodec)(Schema.encodeSync(extrasCodec)(extrasPayload))).toEqual(
      extrasPayload,
    );

    const runsCodec = Schema.toCodecJson(AnkraListRunsResult);
    expect(
      Schema.decodeSync(runsCodec)(Schema.encodeSync(runsCodec)({ runs: [], nextCursor: null })),
    ).toEqual({ runs: [], nextCursor: null });

    const authorityCodec = Schema.toCodecJson(AnkraListAuthorityRequestsResult);
    expect(
      Schema.decodeSync(authorityCodec)(Schema.encodeSync(authorityCodec)({ requests: [] })),
    ).toEqual({ requests: [] });

    const errCodec = Schema.toCodecJson(AnkraPipelineError);
    const err = new AnkraPipelineError({
      operation: "getRun",
      detail: "Not found",
      reason: "not-found",
      statusCode: 404,
    });
    expect(Schema.decodeSync(errCodec)(Schema.encodeSync(errCodec)(err)).message).toBe("Not found");
  });

  it("guards Ankra pipeline mutations behind source-control write scope", () => {
    for (const method of [
      WS_METHODS.ankraDispatchRun,
      WS_METHODS.ankraRerun,
      WS_METHODS.ankraCancel,
    ]) {
      expect(clientRpcRequiredScopes(method, {})).toEqual([AuthSourceControlWriteScope]);
    }
    for (const method of [
      WS_METHODS.ankraListRepositories,
      WS_METHODS.ankraListRuns,
      WS_METHODS.ankraGetRun,
      WS_METHODS.ankraGetStepLogs,
      WS_METHODS.ankraGetRunExtras,
      WS_METHODS.ankraListAuthorityRequests,
    ]) {
      expect(clientRpcRequiredScopes(method, {})).toEqual([]);
    }
  });
});
