import { T, useGT } from "gt-react";
import { SendHorizontal } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Button } from "../../../../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../../../ui/tooltip";
import { HIDDEN_SCROLLBAR_CLASS, useFollowLatestScroll } from "../../../../useFollowLatestScroll";
import { cn } from "../../../lib/utils";
import {
  HALO_SESSION_COLORS,
  VoiceAgentControls,
  VoiceAgentOrb,
  type VoiceAgentProps,
  VoiceAgentStatusLabel,
  VoiceAgentTranscript,
  VoiceAgentTransportBadge,
} from "./voice-agent-shared";

export interface VoiceTranscriptItem {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly status?: "streaming" | "final" | "interrupted" | undefined;
  readonly sourceLabel?: string | undefined;
}

export interface VoiceAgentSessionProps extends VoiceAgentProps {
  /** Reconciled live transcript items shared across docked & popped-out surfaces. */
  transcriptItems?: readonly VoiceTranscriptItem[] | undefined;
  /** Stable key identifying the active conversation scope for scroll-to-latest resets. */
  transcriptScopeKey?: string | undefined;
  /** Optional header slot (e.g., thread target selector or status badge). */
  headerSlot?: ReactNode | undefined;
  /** Optional T3 harness/model control kept independent of Gemini speech. */
  harnessSlot?: ReactNode | undefined;
  /** Optional read-only secondary pane (e.g., selected regular task dialogue). */
  secondaryPane?: ReactNode | undefined;
  /** Optional alternate text input handler sending a message to the active thread. */
  onSendText?: ((text: string) => void | Promise<void>) | undefined;
  textInputPlaceholder?: string | undefined;
  textInputDisabled?: boolean | undefined;
}

/** beUI Pro Orb Session with Halo Orb for the standalone Voice Assistant window. */
export function VoiceAgentSession({
  title: requestedTitle,
  subtitle,
  transport,
  status,
  muted = false,
  activity,
  analyser,
  colors = HALO_SESSION_COLORS,
  orbOptions,
  orb,
  surface = "card",
  showTranscript = true,
  transcript,
  transcriptItems,
  transcriptScopeKey = "superbot",
  error,
  headerSlot,
  harnessSlot,
  secondaryPane,
  onStart,
  onEnd,
  onMutedChange,
  onInterrupt,
  onDockBack,
  onSendText,
  textInputPlaceholder: requestedTextInputPlaceholder,
  textInputDisabled = false,
  primaryActionRef,
  className,
}: VoiceAgentSessionProps) {
  const gt = useGT();
  const title = requestedTitle ?? gt`Kilne`;
  const textInputPlaceholder = requestedTextInputPlaceholder ?? gt`Type a message to Kilne…`;
  const titleId = useId();
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !onSendText || submitting || textInputDisabled) return;
    setSubmitting(true);
    await (async () => {
      await onSendText(trimmed);
      setDraft("");
    })().finally(() => {
      setSubmitting(false);
    });
  };

  const hasTranscriptItems = (transcriptItems?.length ?? 0) > 0;
  const lastTranscriptItem = transcriptItems?.at(-1);
  const transcriptContentSignature = hasTranscriptItems
    ? `${transcriptItems!.length}:${lastTranscriptItem?.id ?? ""}:${lastTranscriptItem?.text.length ?? 0}:${lastTranscriptItem?.status ?? ""}`
    : typeof transcript === "string"
      ? `raw:${transcript.length}`
      : "empty";
  const transcriptScroll = useFollowLatestScroll({
    scopeKey: transcriptScopeKey,
    contentSignature: transcriptContentSignature,
  });

  return (
    <section
      aria-labelledby={titleId}
      data-slot="voice-agent-session"
      data-surface="popout"
      data-status={status}
      className={cn(
        "flex h-full min-h-0 w-full flex-col gap-3 overflow-hidden p-4 text-foreground",
        surface === "card"
          ? "rounded-3xl border border-border bg-background shadow-lg"
          : "bg-background",
        className,
      )}
    >
      <header className="relative z-20 flex shrink-0 flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <h1 id={titleId} className="truncate text-base font-semibold tracking-tight">
            {title}
          </h1>
          <VoiceAgentStatusLabel
            status={status}
            muted={muted}
            className="mt-0.5 block text-xs text-muted-foreground"
          />
          {subtitle ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground/80">{subtitle}</p>
          ) : null}
          {transport || harnessSlot ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {transport ? <VoiceAgentTransportBadge transport={transport} /> : null}
              {harnessSlot}
            </div>
          ) : null}
        </div>
        {headerSlot}
      </header>

      <div className="flex shrink-0 flex-col items-center justify-center py-0.5">
        <VoiceAgentOrb
          status={status}
          muted={muted}
          activity={activity}
          analyser={analyser}
          colors={colors}
          orbOptions={{ appearance: "halo", size: "md", ...orbOptions }}
          orb={orb}
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="shrink-0 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <p>{error}</p>
          {status === "error" && transport?.diagnosticSummary ? (
            <p
              data-slot="voice-agent-diagnostic"
              className="mt-1 truncate font-mono text-3xs text-destructive/80"
            >
              {transport.diagnosticSummary}
            </p>
          ) : null}
        </div>
      ) : null}

      {showTranscript ? (
        <div
          data-slot="superbot-panes"
          data-pane-layout={secondaryPane ? "dual" : "single"}
          className={cn(
            "grid min-h-0 flex-1 gap-3 overflow-hidden",
            secondaryPane ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1",
          )}
        >
          <div
            data-slot="superbot-conversation-pane"
            className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/60"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5 text-2xs font-medium text-muted-foreground">
              <span className="truncate">
                <T>Kilne thread</T>
              </span>
              <span className="shrink-0 text-3xs text-muted-foreground/80">
                <T>Live transcript</T>
              </span>
            </div>
            <VoiceAgentTranscript
              scrollRef={transcriptScroll.ref}
              onScroll={transcriptScroll.onScroll}
              className={cn(
                "min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-xs leading-relaxed",
                HIDDEN_SCROLLBAR_CLASS,
              )}
            >
              {hasTranscriptItems ? (
                transcriptItems!.map((entry) => (
                  <div
                    key={entry.id}
                    data-transcript-role={entry.role}
                    className={cn(
                      "min-w-0 break-words rounded-lg px-2.5 py-1.5",
                      entry.role === "user"
                        ? "ml-6 bg-primary/10 text-foreground"
                        : entry.role === "assistant"
                          ? "mr-6 bg-muted/60 text-foreground"
                          : "border border-border/60 bg-muted/30 text-muted-foreground",
                    )}
                  >
                    <span className="mr-1.5 font-semibold uppercase tracking-wider text-3xs text-muted-foreground">
                      {entry.sourceLabel
                        ? entry.sourceLabel
                        : entry.role === "user"
                          ? gt`You`
                          : entry.role === "assistant"
                            ? gt`Kilne`
                            : gt`System`}
                    </span>
                    <span className="whitespace-pre-wrap">{entry.text}</span>
                    {entry.status === "interrupted" ? (
                      <span className="ml-1.5 text-3xs text-muted-foreground">
                        <T>(interrupted)</T>
                      </span>
                    ) : null}
                  </div>
                ))
              ) : transcript ? (
                <p className="text-muted-foreground">{transcript}</p>
              ) : (
                <p className="text-muted-foreground/75">
                  <T>
                    Start talking or send a message below. Your live transcript stays synced when
                    docking back.
                  </T>
                </p>
              )}
            </VoiceAgentTranscript>
          </div>
          {secondaryPane}
        </div>
      ) : null}

      {onSendText ? (
        <form onSubmit={handleSubmit} className="flex shrink-0 items-center gap-2">
          <input
            type="text"
            value={draft}
            disabled={textInputDisabled || submitting}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={textInputPlaceholder}
            aria-label={gt`Send a text message to Kilne`}
            className="h-9 min-w-0 flex-1 rounded-full border border-input bg-background px-3.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="submit"
                  size="icon-sm-pill"
                  variant="secondary"
                  disabled={textInputDisabled || submitting || draft.trim().length === 0}
                  aria-label={gt`Send message`}
                >
                  <SendHorizontal aria-hidden="true" className="size-3.5" />
                </Button>
              }
            />
            <TooltipPopup side="top">
              <T>Send message</T>
            </TooltipPopup>
          </Tooltip>
        </form>
      ) : null}

      <footer className="flex shrink-0 flex-wrap items-center justify-center gap-2 pt-0.5">
        <VoiceAgentControls
          status={status}
          muted={muted}
          onStart={onStart}
          onEnd={onEnd}
          onMutedChange={onMutedChange}
          onInterrupt={onInterrupt}
          onDockBack={onDockBack}
          primaryActionRef={primaryActionRef}
        />
      </footer>
    </section>
  );
}
