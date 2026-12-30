import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  MessageId,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  RunId,
  ThreadId,
  WsRpcGroup,
  type ModelSelection,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts";
import {
  joinSocketFrameParts,
  SOCKET_FRAME_PARTS_QUERY_PARAM,
} from "@t3tools/shared/socketFrameParts";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { assertAuthorizedThreadId, assertLoopbackT3BaseUrl } from "./config.ts";
import { type DiagnosticTrace, redactSecretText, registerRedactedSecret } from "./diagnostics.ts";

import {
  T3SteerRejectedError,
  type T3ThreadSummary,
  type T3TurnSubmitInput,
  type T3TurnResult,
  type T3CancelRunInput,
  type T3CancelRunResult,
  type T3ThreadClient,
} from "./t3ThreadClientTypes.ts";
export type {
  T3ThreadSummary,
  T3TurnSubmitInput,
  T3TurnResult,
  T3CancelRunInput,
  T3CancelRunResult,
  T3ThreadClient,
} from "./t3ThreadClientTypes.ts";

const TERMINAL_RUN_STATUSES = new Set<OrchestrationV2RunStatus>([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

export function isTerminalRunStatus(status: OrchestrationV2RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

/** A missed steer gets its own run as it settles, which can be shortly after the steered run ends. */
const STEER_FOLLOW_UP_GRACE_MS = 30_000;

const makeWsRpcProtocolClient = RpcClient.make(WsRpcGroup);
type WsRpcProtocolClient =
  typeof makeWsRpcProtocolClient extends Effect.Effect<infer Client, any, any> ? Client : never;

interface WsRpcClientHandle {
  readonly client: WsRpcProtocolClient;
  readonly scope: Scope.Closeable;
}

export interface NativeT3ThreadClientOptions {
  readonly baseUrl: string;
  readonly authToken: string;
  readonly authorizedThreadIds: ReadonlySet<string>;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly socketOpenTimeoutMs?: number | undefined;
}

interface OwnedRunRecord {
  readonly threadId: string;
  status: OrchestrationV2RunStatus;
  cancelDispatched: boolean;
  cancelPromise?: Promise<T3CancelRunResult> | undefined;
}

export class T3UnauthorizedError extends Error {
  readonly statusCode: number | undefined;
  constructor(message: string, statusCode?: number) {
    super(redactSecretText(message));
    this.name = "T3UnauthorizedError";
    this.statusCode = statusCode;
  }
}

export class NativeT3ThreadClient implements T3ThreadClient {
  readonly canSteer = true;
  private readonly baseUrl: string;
  private readonly authToken: string;
  private readonly authorizedThreadIds: ReadonlySet<string>;
  private readonly diagnostics: DiagnosticTrace | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly socketOpenTimeoutMs: number;
  private readonly ownedRuns = new Map<string, OwnedRunRecord>();
  private connection: WsRpcClientHandle | null = null;
  private connectingPromise: Promise<WsRpcClientHandle> | null = null;

  constructor(options: NativeT3ThreadClientOptions) {
    this.baseUrl = assertLoopbackT3BaseUrl(options.baseUrl);
    this.authToken = options.authToken.trim();
    if (this.authToken) {
      registerRedactedSecret(this.authToken);
    }
    this.authorizedThreadIds = new Set(options.authorizedThreadIds);
    this.diagnostics = options.diagnostics;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.socketOpenTimeoutMs = options.socketOpenTimeoutMs ?? 15_000;
  }

  isOwnedRun(runId: string): boolean {
    return this.ownedRuns.has(runId);
  }

  private assertThreadAllowed(threadId: string): ThreadId {
    try {
      const allowed = assertAuthorizedThreadId(threadId, this.authorizedThreadIds);
      return ThreadId.make(allowed);
    } catch (error) {
      this.diagnostics?.record("t3_thread_rejected", {
        threadId,
        details: { reason: error instanceof Error ? error.message : String(error) },
      });
      throw new T3UnauthorizedError(error instanceof Error ? error.message : String(error), 403);
    }
  }

  private async mintWebSocketTicket(): Promise<string> {
    if (!this.authToken) {
      this.diagnostics?.record("t3_auth_failed", {
        details: { reason: "missing_auth_token" },
      });
      throw new T3UnauthorizedError("Missing T3 native bearer auth token.", 401);
    }

    this.diagnostics?.record("t3_auth_started", {
      details: { endpoint: `${this.baseUrl}/api/auth/websocket-ticket/rpc` },
    });

    const response = await this.fetchImpl(`${this.baseUrl}/api/auth/websocket-ticket/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      const detail = bodyText.trim().slice(0, 200);
      this.diagnostics?.record("t3_auth_failed", {
        details: {
          status: response.status,
          detail,
        },
      });
      throw new T3UnauthorizedError(
        `T3 WebSocket ticket request failed (${response.status})${detail ? `: ${detail}` : ""}`,
        response.status,
      );
    }

    const payload = (await response.json()) as {
      readonly ticket?: unknown;
      readonly expiresAt?: unknown;
    };
    const ticket = typeof payload.ticket === "string" ? payload.ticket.trim() : "";
    if (!ticket) {
      this.diagnostics?.record("t3_auth_failed", {
        details: { reason: "empty_ws_ticket" },
      });
      throw new T3UnauthorizedError("T3 WebSocket ticket response did not contain a ticket.", 500);
    }

    registerRedactedSecret(ticket);
    this.diagnostics?.record("t3_auth_succeeded", {
      details: {
        expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : undefined,
      },
    });
    return ticket;
  }

  private buildWsUrl(ticket: string): string {
    const url = new URL(this.baseUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.searchParams.set("orchestrationProtocol", String(ORCHESTRATION_PROTOCOL_VERSION));
    url.searchParams.set("wsTicket", ticket);
    url.searchParams.set(SOCKET_FRAME_PARTS_QUERY_PARAM, "1");
    return url.toString();
  }

  private async ensureConnection(): Promise<WsRpcClientHandle> {
    if (this.connection) {
      return this.connection;
    }
    if (this.connectingPromise) {
      return this.connectingPromise;
    }

    const pending = (async (): Promise<WsRpcClientHandle> => {
      const ticket = await this.mintWebSocketTicket();
      const wsUrl = this.buildWsUrl(ticket);
      const scope = Scope.makeUnsafe();

      const layerSocket = Layer.effect(
        Socket.Socket,
        Effect.map(Effect.service(Socket.Socket), joinSocketFrameParts),
      ).pipe(
        Layer.provide(
          Socket.layerWebSocket(wsUrl, {
            openTimeout: `${this.socketOpenTimeoutMs} millis`,
          }),
        ),
        Layer.provide(NodeSocket.layerWebSocketConstructor),
      );

      const layerProtocol = Layer.effect(
        RpcClient.Protocol,
        RpcClient.makeProtocolSocket({
          pingTimeout: "15 seconds",
          retryTransientErrors: false,
          retryPolicy: Schedule.recurs(0),
        }),
      ).pipe(Layer.provide(Layer.mergeAll(layerSocket, RpcSerialization.layerJson)));

      try {
        const client = await Effect.runPromise(
          Effect.gen(function* () {
            const protocolContext = yield* Layer.build(layerProtocol);
            return yield* makeWsRpcProtocolClient.pipe(Effect.provide(protocolContext));
          }).pipe(Scope.provide(scope)),
        );
        const handle: WsRpcClientHandle = { client, scope };
        this.connection = handle;
        return handle;
      } catch (error) {
        await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
        throw new Error(redactSecretText(error instanceof Error ? error.message : String(error)), {
          cause: error,
        });
      } finally {
        this.connectingPromise = null;
      }
    })();

    this.connectingPromise = pending;
    return pending;
  }

  async verifyThreadAccess(threadId: string): Promise<T3ThreadSummary> {
    const brandedThreadId = this.assertThreadAllowed(threadId);
    const { client } = await this.ensureConnection();

    const projection = await Effect.runPromise(
      client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId: brandedThreadId,
      }),
    ).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      throw new T3UnauthorizedError(`Failed to read T3 thread projection: ${message}`);
    });

    if (!projection.thread) {
      throw new T3UnauthorizedError(
        `T3 thread "${threadId}" does not exist or is unavailable.`,
        404,
      );
    }

    const summary: T3ThreadSummary = {
      threadId: projection.thread.id,
      title: projection.thread.title,
      providerInstanceId: projection.thread.providerInstanceId,
      modelSelection: projection.thread.modelSelection,
    };

    this.diagnostics?.record("t3_thread_authorized", {
      threadId: summary.threadId,
      details: {
        providerInstanceId: summary.providerInstanceId,
        model: summary.modelSelection.model,
        instanceId: summary.modelSelection.instanceId,
      },
    });
    return summary;
  }

  async submitTurn(input: T3TurnSubmitInput): Promise<T3TurnResult> {
    const brandedThreadId = this.assertThreadAllowed(input.threadId);
    const trimmedText = input.text.trim();
    if (!trimmedText) {
      throw new Error("Cannot submit empty utterance to T3.");
    }

    const { client } = await this.ensureConnection();
    const messageId = MessageId.make(`msg-${NodeCrypto.randomUUID()}`);
    const commandId = CommandId.make(`cmd-${NodeCrypto.randomUUID()}`);

    const emittedLenByMessageId = new Map<string, number>();
    let threadModelSelection: ModelSelection | null = null;
    let runModelSelection: ModelSelection | null = null;
    let ownedRunId: string | null = null;
    let ownedRunStatus: OrchestrationV2RunStatus = "preparing";
    let fullText = "";
    let deltaCount = 0;
    let cancelledByWorker = false;
    let cancelPendingBeforeRunId = false;
    const { steerRunId } = input;
    let queuedForSteer = false;
    let steerRunEnded = false;
    let steerGrace: ReturnType<typeof setTimeout> | undefined;

    let resolveSynchronized!: () => void;
    let rejectSynchronized!: (error: unknown) => void;
    const synchronizedPromise = new Promise<void>((resolve, reject) => {
      resolveSynchronized = resolve;
      rejectSynchronized = reject;
    });

    let resolveDone!: (result: T3TurnResult) => void;
    let rejectDone!: (error: unknown) => void;
    const donePromise = new Promise<T3TurnResult>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
    // A stream that fails before the dispatch rejects this while nothing awaits it yet.
    void donePromise.catch(() => undefined);
    let settled = false;

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      resolveDone({
        threadId: brandedThreadId,
        messageId,
        runId: ownedRunId ?? steerRunId ?? "",
        status: ownedRunStatus,
        text: fullText,
        modelSelection: runModelSelection ??
          threadModelSelection ?? {
            instanceId: ProviderInstanceId.make("unknown"),
            model: "unknown",
          },
        deltaCount,
        cancelledByWorker,
      });
    };

    const awaitSteerFollowUp = () => {
      clearTimeout(steerGrace);
      steerGrace = setTimeout(finishSuccess, STEER_FOLLOW_UP_GRACE_MS);
    };

    const finishError = (error: unknown) => {
      if (settled) return;
      settled = true;
      rejectSynchronized(error);
      rejectDone(error);
    };

    const triggerOwnedCancel = async (reason: string) => {
      cancelledByWorker = true;
      if (!ownedRunId) {
        cancelPendingBeforeRunId = true;
        this.diagnostics?.record("t3_run_cancel_requested", {
          threadId: brandedThreadId,
          messageId,
          details: { reason, state: "pending_run_created" },
        });
        return;
      }
      await this.cancelOwnedRun({
        threadId: brandedThreadId,
        runId: ownedRunId,
        reason,
      }).catch((err) => {
        this.diagnostics?.record("error", {
          threadId: brandedThreadId,
          messageId,
          runId: ownedRunId ?? undefined,
          details: {
            stage: "cancel_owned_run",
            error: err instanceof Error ? err.message : String(err),
          },
        });
      });
    };

    const onAbort = () => {
      void triggerOwnedCancel("livekit_worker_interrupted");
    };

    if (input.signal?.aborted) {
      throw new Error("T3 turn aborted before submission.");
    }
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const processItem = (item: OrchestrationV2ThreadStreamItem) => {
      if (settled) return;
      if (item.kind === "snapshot") {
        if (item.projection.thread) {
          threadModelSelection = item.projection.thread.modelSelection;
          this.diagnostics?.record("t3_thread_authorized", {
            threadId: brandedThreadId,
            details: {
              providerInstanceId: item.projection.thread.providerInstanceId,
              instanceId: item.projection.thread.modelSelection.instanceId,
              model: item.projection.thread.modelSelection.model,
            },
          });
        }
        return;
      }

      if (item.kind === "synchronized") {
        resolveSynchronized();
        return;
      }

      if (item.kind !== "event") {
        return;
      }

      const event = item.event;
      if (event.type === "run.created") {
        if (event.payload.userMessageId !== messageId) {
          return;
        }
        ownedRunId = event.payload.id;
        ownedRunStatus = event.payload.status;
        runModelSelection = event.payload.modelSelection;
        this.ownedRuns.set(ownedRunId, {
          threadId: brandedThreadId,
          status: ownedRunStatus,
          cancelDispatched: false,
        });
        this.diagnostics?.record("t3_run_created", {
          threadId: brandedThreadId,
          messageId,
          runId: ownedRunId,
          details: {
            status: ownedRunStatus,
            instanceId: runModelSelection.instanceId,
            model: runModelSelection.model,
            providerInstanceId: event.payload.providerInstanceId,
          },
        });
        clearTimeout(steerGrace);
        // A steer sent before the target's turn starts is queued briefly, then moved into that run.
        queuedForSteer = steerRunId !== undefined && ownedRunStatus === "queued";
        if (!queuedForSteer) {
          input.onRunCreated?.({
            runId: ownedRunId,
            messageId,
            modelSelection: runModelSelection,
            status: ownedRunStatus,
          });
        }
        if (cancelPendingBeforeRunId || input.signal?.aborted) {
          cancelPendingBeforeRunId = false;
          void triggerOwnedCancel("livekit_worker_interrupted_before_run_created");
        }
        if (isTerminalRunStatus(ownedRunStatus)) {
          finishSuccess();
        }
        return;
      }

      if (event.type === "run.updated") {
        if (steerRunId !== undefined && event.payload.id === steerRunId) {
          if (isTerminalRunStatus(event.payload.status)) {
            steerRunEnded = true;
            if (ownedRunId) return;
            ownedRunStatus = event.payload.status;
            awaitSteerFollowUp();
          }
          return;
        }
        if (!ownedRunId || event.payload.id !== ownedRunId) {
          return;
        }
        ownedRunStatus = event.payload.status;
        const owned = this.ownedRuns.get(ownedRunId);
        if (owned) {
          owned.status = ownedRunStatus;
        }
        this.diagnostics?.record("t3_run_updated", {
          threadId: brandedThreadId,
          messageId,
          runId: ownedRunId,
          details: { status: ownedRunStatus },
        });
        if (queuedForSteer && ownedRunStatus !== "queued") {
          queuedForSteer = false;
          if (ownedRunStatus === "cancelled" && !cancelledByWorker) {
            ownedRunId = null;
            if (steerRunEnded) awaitSteerFollowUp();
            return;
          }
          input.onRunCreated?.({
            runId: ownedRunId,
            messageId,
            modelSelection: event.payload.modelSelection,
            status: ownedRunStatus,
          });
        }
        input.onRunUpdated?.({
          runId: ownedRunId,
          status: ownedRunStatus,
        });
        if (isTerminalRunStatus(ownedRunStatus)) {
          this.diagnostics?.record("t3_run_completed", {
            threadId: brandedThreadId,
            messageId,
            runId: ownedRunId,
            details: {
              status: ownedRunStatus,
              deltaCount,
              responseChars: fullText.length,
              cancelledByWorker,
            },
          });
          finishSuccess();
        }
        return;
      }

      if (event.type === "message.updated") {
        if (event.payload.id === messageId && steerRunId && event.payload.runId === steerRunId) {
          input.onSteered?.();
          return;
        }
        if (!ownedRunId) return;
        if (event.payload.role !== "assistant" || event.payload.runId !== ownedRunId) {
          return;
        }
        const assistantMessageId = event.payload.id;
        const prevLen = emittedLenByMessageId.get(assistantMessageId) ?? 0;
        const nextText = event.payload.text;
        if (nextText.length > prevLen) {
          const delta = nextText.slice(prevLen);
          emittedLenByMessageId.set(assistantMessageId, nextText.length);
          fullText += delta;
          deltaCount += 1;
          this.diagnostics?.record("t3_delta_received", {
            threadId: brandedThreadId,
            messageId,
            runId: ownedRunId,
            details: {
              assistantMessageId,
              deltaChars: delta.length,
              streaming: event.payload.streaming,
              deltaIndex: deltaCount,
            },
          });
          input.onDelta?.({
            text: delta,
            runId: ownedRunId,
            assistantMessageId,
            streaming: event.payload.streaming,
          });
        }
      }
    };

    const subscriptionFiber = Effect.runFork(
      Stream.runForEach(
        client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
          threadId: brandedThreadId,
          requestCompletionMarker: true,
        }),
        (item) => Effect.sync(() => processItem(item)),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!settled) {
              finishError(new Error(redactSecretText(`T3 thread stream failed: ${String(cause)}`)));
            }
          }),
        ),
      ),
    );

    try {
      await synchronizedPromise.catch((error: unknown) => {
        // Nothing was sent yet, so the correction can safely run as a normal turn.
        if (steerRunId !== undefined)
          throw new T3SteerRejectedError({ message: "T3 thread stream failed." });
        throw error;
      });

      const observedModel = threadModelSelection as ModelSelection | null;
      this.diagnostics?.record("t3_turn_submitted", {
        threadId: brandedThreadId,
        messageId,
        details: {
          commandId,
          textChars: trimmedText.length,
          usesThreadModelSelection: true,
          threadModel: observedModel?.model,
          threadInstanceId: observedModel?.instanceId,
        },
      });

      // A dispatch failure does not prove the server never committed the message.
      // Only a failure before this call is safe to resubmit as a separate turn.
      await Effect.runPromise(
        client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
          type: "message.dispatch",
          commandId,
          threadId: brandedThreadId,
          messageId,
          text: trimmedText,
          attachments: [],
          createdBy: "user",
          creationSource: "web",
          ...(steerRunId !== undefined
            ? {
                dispatchMode: {
                  type: "steer_active" as const,
                  targetRunId: RunId.make(steerRunId),
                },
              }
            : input.queueAfterActive
              ? { dispatchMode: { type: "queue_after_active" as const } }
              : {
                  deliveryIntent: "auto" as const,
                  dispatchMode: { type: "start_immediately" as const },
                }),
        }),
      );

      return await donePromise;
    } finally {
      clearTimeout(steerGrace);
      input.signal?.removeEventListener("abort", onAbort);
      await Effect.runPromise(Fiber.interrupt(subscriptionFiber)).catch(() => undefined);
    }
  }

  async cancelOwnedRun(input: T3CancelRunInput): Promise<T3CancelRunResult> {
    const brandedThreadId = this.assertThreadAllowed(input.threadId);
    const reason = input.reason?.trim() || "livekit_worker_cancelled";
    const owned = this.ownedRuns.get(input.runId);
    if (!owned || owned.threadId !== brandedThreadId) {
      this.diagnostics?.record("t3_run_cancel_ignored", {
        threadId: brandedThreadId,
        runId: input.runId,
        details: { reason: "run_not_owned_by_worker" },
      });
      return {
        cancelled: false,
        commandType: "ignored",
        runId: input.runId,
        reason: "run_not_owned_by_worker",
      };
    }

    if (owned.cancelPromise) {
      return await owned.cancelPromise;
    }

    if (owned.cancelDispatched || isTerminalRunStatus(owned.status)) {
      this.diagnostics?.record("t3_run_cancel_ignored", {
        threadId: brandedThreadId,
        runId: input.runId,
        details: {
          reason: owned.cancelDispatched ? "already_dispatched" : `already_${owned.status}`,
        },
      });
      return {
        cancelled: false,
        commandType: "ignored",
        runId: input.runId,
        reason: owned.cancelDispatched ? "already_dispatched" : `already_${owned.status}`,
      };
    }

    owned.cancelDispatched = true;
    const cancelTask = (async (): Promise<T3CancelRunResult> => {
      const { client } = await this.ensureConnection();
      const commandId = CommandId.make(`cmd-${NodeCrypto.randomUUID()}`);
      const brandedRunId = RunId.make(input.runId);

      this.diagnostics?.record("t3_run_cancel_requested", {
        threadId: brandedThreadId,
        runId: input.runId,
        details: { currentStatus: owned.status, reason },
      });

      const isQueued = owned.status === "queued";
      const commandType = isQueued ? "queued-run.cancel" : "run.interrupt";
      try {
        if (isQueued) {
          await Effect.runPromise(
            client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
              type: "queued-run.cancel",
              commandId,
              threadId: brandedThreadId,
              runId: brandedRunId,
            }),
          );
        } else {
          await Effect.runPromise(
            client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
              type: "run.interrupt",
              commandId,
              threadId: brandedThreadId,
              runId: brandedRunId,
              reason,
              holdQueue: false,
            }),
          );
        }
      } catch (error) {
        const message = redactSecretText(error instanceof Error ? error.message : String(error));
        if (/not interruptible/i.test(message)) {
          this.diagnostics?.record("t3_run_cancel_ignored", {
            threadId: brandedThreadId,
            runId: input.runId,
            details: {
              reason: "run_not_interruptible",
              currentStatus: owned.status,
              detail: message,
            },
          });
          return {
            cancelled: false,
            commandType: "ignored",
            runId: input.runId,
            reason: "run_not_interruptible",
          };
        }
        this.diagnostics?.record("error", {
          threadId: brandedThreadId,
          runId: input.runId,
          details: {
            stage: "cancel_owned_run",
            commandType,
            error: message,
          },
        });
        throw error;
      }

      this.diagnostics?.record("t3_run_cancel_dispatched", {
        threadId: brandedThreadId,
        runId: input.runId,
        details: { commandType, holdQueue: false },
      });
      return {
        cancelled: true,
        commandType,
        runId: input.runId,
        reason,
      };
    })();

    owned.cancelPromise = cancelTask;
    try {
      return await cancelTask;
    } finally {
      owned.cancelPromise = undefined;
    }
  }

  async close(): Promise<void> {
    const active = this.connection;
    this.connection = null;
    if (active) {
      await Effect.runPromise(Scope.close(active.scope, Exit.void)).catch(() => undefined);
    }
  }
}

export interface FixtureT3ReplyScript {
  readonly chunks: ReadonlyArray<string>;
  readonly chunkDelayMs?: number | undefined;
}

export interface FixtureT3ThreadClientOptions {
  readonly authorizedThreadIds: ReadonlySet<string>;
  readonly threadModelSelection?: ModelSelection | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly title?: string | undefined;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly replyBuilder?: ((text: string, turnIndex: number) => FixtureT3ReplyScript) | undefined;
}

export class FixtureT3ThreadClient implements T3ThreadClient {
  private readonly authorizedThreadIds: ReadonlySet<string>;
  private readonly modelSelection: ModelSelection;
  private readonly providerInstanceId: string;
  private readonly title: string;
  private readonly diagnostics: DiagnosticTrace | undefined;
  private readonly replyBuilder: (text: string, turnIndex: number) => FixtureT3ReplyScript;
  private readonly ownedRuns = new Map<string, OwnedRunRecord>();
  private readonly cancelledRuns = new Set<string>();
  private readonly activeAbortControllers = new Map<string, AbortController>();
  private turnCount = 0;

  readonly submittedTurns: Array<{
    readonly threadId: string;
    readonly text: string;
    readonly messageId: string;
    readonly runId: string;
  }> = [];

  readonly cancelCommands: Array<{
    readonly threadId: string;
    readonly runId: string;
    readonly commandType: "run.interrupt" | "queued-run.cancel";
  }> = [];

  constructor(options: FixtureT3ThreadClientOptions) {
    this.authorizedThreadIds = new Set(options.authorizedThreadIds);
    this.modelSelection = options.threadModelSelection ?? {
      instanceId: ProviderInstanceId.make("fixture-provider"),
      model: "gpt-5.4-fixture",
    };
    this.providerInstanceId = options.providerInstanceId ?? "fixture-provider";
    this.title = options.title ?? "Fixture Superbot Test Thread";
    this.diagnostics = options.diagnostics;
    this.replyBuilder =
      options.replyBuilder ??
      ((text) => ({
        chunks: [
          "Acknowledged on T3 thread. ",
          `Heard: "${text.slice(0, 80)}". `,
          "Streaming synthetic reply complete.",
        ],
        chunkDelayMs: 40,
      }));
  }

  isOwnedRun(runId: string): boolean {
    return this.ownedRuns.has(runId);
  }

  wasRunCancelled(runId: string): boolean {
    return this.cancelledRuns.has(runId);
  }

  private assertAllowed(threadId: string): string {
    try {
      return assertAuthorizedThreadId(threadId, this.authorizedThreadIds);
    } catch (error) {
      this.diagnostics?.record("t3_thread_rejected", {
        threadId,
        details: { reason: error instanceof Error ? error.message : String(error) },
      });
      throw new T3UnauthorizedError(error instanceof Error ? error.message : String(error), 403);
    }
  }

  async verifyThreadAccess(threadId: string): Promise<T3ThreadSummary> {
    const allowed = this.assertAllowed(threadId);
    this.diagnostics?.record("t3_thread_authorized", {
      threadId: allowed,
      details: {
        providerInstanceId: this.providerInstanceId,
        instanceId: this.modelSelection.instanceId,
        model: this.modelSelection.model,
        mode: "fixture",
      },
    });
    return {
      threadId: allowed,
      title: this.title,
      providerInstanceId: this.providerInstanceId,
      modelSelection: this.modelSelection,
    };
  }

  async submitTurn(input: T3TurnSubmitInput): Promise<T3TurnResult> {
    const threadId = this.assertAllowed(input.threadId);
    this.turnCount += 1;
    const messageId = `fixture-msg-${this.turnCount}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const runId = `fixture-run-${this.turnCount}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const assistantMessageId = `fixture-asst-${this.turnCount}-${NodeCrypto.randomUUID().slice(0, 8)}`;

    const record: OwnedRunRecord = {
      threadId,
      status: "running",
      cancelDispatched: false,
    };
    this.ownedRuns.set(runId, record);

    const runAbort = new AbortController();
    this.activeAbortControllers.set(runId, runAbort);

    const onExternalAbort = () => {
      void this.cancelOwnedRun({
        threadId,
        runId,
        reason: "livekit_worker_interrupted",
      });
    };
    input.signal?.addEventListener("abort", onExternalAbort, { once: true });

    this.submittedTurns.push({
      threadId,
      text: input.text,
      messageId,
      runId,
    });

    this.diagnostics?.record("t3_turn_submitted", {
      threadId,
      messageId,
      details: {
        mode: "fixture",
        textChars: input.text.length,
        usesThreadModelSelection: true,
        threadModel: this.modelSelection.model,
        threadInstanceId: this.modelSelection.instanceId,
      },
    });

    this.diagnostics?.record("t3_run_created", {
      threadId,
      messageId,
      runId,
      details: {
        status: "running",
        instanceId: this.modelSelection.instanceId,
        model: this.modelSelection.model,
        mode: "fixture",
      },
    });
    input.onRunCreated?.({
      runId,
      messageId,
      modelSelection: this.modelSelection,
      status: "running",
    });

    const script = this.replyBuilder(input.text, this.turnCount);
    const delayMs = script.chunkDelayMs ?? 30;
    let fullText = "";
    let deltaCount = 0;

    try {
      for (let idx = 0; idx < script.chunks.length; idx += 1) {
        if (runAbort.signal.aborted || input.signal?.aborted) {
          record.status = "interrupted";
          input.onRunUpdated?.({ runId, status: "interrupted" });
          this.diagnostics?.record("t3_run_completed", {
            threadId,
            messageId,
            runId,
            details: {
              status: "interrupted",
              deltaCount,
              responseChars: fullText.length,
              cancelledByWorker: true,
            },
          });
          return {
            threadId,
            messageId,
            runId,
            status: "interrupted",
            text: fullText,
            modelSelection: this.modelSelection,
            deltaCount,
            cancelledByWorker: true,
          };
        }

        if (delayMs > 0) {
          await sleepAbortable(delayMs, runAbort.signal);
        }

        if (runAbort.signal.aborted || input.signal?.aborted) {
          record.status = "interrupted";
          input.onRunUpdated?.({ runId, status: "interrupted" });
          this.diagnostics?.record("t3_run_completed", {
            threadId,
            messageId,
            runId,
            details: {
              status: "interrupted",
              deltaCount,
              responseChars: fullText.length,
              cancelledByWorker: true,
            },
          });
          return {
            threadId,
            messageId,
            runId,
            status: "interrupted",
            text: fullText,
            modelSelection: this.modelSelection,
            deltaCount,
            cancelledByWorker: true,
          };
        }

        const chunk = script.chunks[idx] ?? "";
        const isLast = idx === script.chunks.length - 1;
        fullText += chunk;
        deltaCount += 1;
        this.diagnostics?.record("t3_delta_received", {
          threadId,
          messageId,
          runId,
          details: {
            assistantMessageId,
            deltaChars: chunk.length,
            streaming: !isLast,
            deltaIndex: deltaCount,
          },
        });
        input.onDelta?.({
          text: chunk,
          runId,
          assistantMessageId,
          streaming: !isLast,
        });
      }

      record.status = "completed";
      input.onRunUpdated?.({ runId, status: "completed" });
      this.diagnostics?.record("t3_run_completed", {
        threadId,
        messageId,
        runId,
        details: {
          status: "completed",
          deltaCount,
          responseChars: fullText.length,
          cancelledByWorker: false,
        },
      });
      return {
        threadId,
        messageId,
        runId,
        status: "completed",
        text: fullText,
        modelSelection: this.modelSelection,
        deltaCount,
        cancelledByWorker: false,
      };
    } finally {
      input.signal?.removeEventListener("abort", onExternalAbort);
      this.activeAbortControllers.delete(runId);
    }
  }

  async cancelOwnedRun(input: T3CancelRunInput): Promise<T3CancelRunResult> {
    const threadId = this.assertAllowed(input.threadId);
    const reason = input.reason?.trim() || "livekit_worker_cancelled";
    const owned = this.ownedRuns.get(input.runId);
    if (!owned || owned.threadId !== threadId) {
      this.diagnostics?.record("t3_run_cancel_ignored", {
        threadId,
        runId: input.runId,
        details: { reason: "run_not_owned_by_worker" },
      });
      return {
        cancelled: false,
        commandType: "ignored",
        runId: input.runId,
        reason: "run_not_owned_by_worker",
      };
    }
    if (owned.cancelDispatched || isTerminalRunStatus(owned.status)) {
      this.diagnostics?.record("t3_run_cancel_ignored", {
        threadId,
        runId: input.runId,
        details: {
          reason: owned.cancelDispatched ? "already_dispatched" : `already_${owned.status}`,
        },
      });
      return {
        cancelled: false,
        commandType: "ignored",
        runId: input.runId,
        reason: owned.cancelDispatched ? "already_dispatched" : `already_${owned.status}`,
      };
    }

    owned.cancelDispatched = true;
    owned.status = "interrupted";
    this.cancelledRuns.add(input.runId);
    this.cancelCommands.push({
      threadId,
      runId: input.runId,
      commandType: "run.interrupt",
    });
    this.diagnostics?.record("t3_run_cancel_dispatched", {
      threadId,
      runId: input.runId,
      details: { commandType: "run.interrupt", holdQueue: false, mode: "fixture" },
    });
    this.activeAbortControllers.get(input.runId)?.abort();
    return {
      cancelled: true,
      commandType: "run.interrupt",
      runId: input.runId,
      reason,
    };
  }

  async close(): Promise<void> {
    for (const controller of this.activeAbortControllers.values()) {
      controller.abort();
    }
    this.activeAbortControllers.clear();
  }
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
