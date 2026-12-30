import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import { isProgressMilestone, type T3TurnProgressMilestone } from "./t3ThreadClientTypes.ts";

export { isProgressMilestone };

export const ACK_MARKER = "\u001eT3_HEARD\u001e";
export const PLAN_MARKER = "\u001eT3_PLAN\u001e";
export const FOLLOWUP_MARKER = "\u001eT3_FOLLOWUP\u001e";
export const PROGRESS_MARKER = "\u001eT3_PROGRESS\u001e";
export const RESULT_MARKER = "\u001eT3_RESULT\u001e";
export const SEGMENT_END = "\u001e";

export const PROGRESS_MILESTONE_PHRASES: Readonly<Record<T3TurnProgressMilestone, string>> = {
  planning: "Planning this.",
  inspecting_files: "Reading the code.",
  searching_web: "Checking docs.",
  running_checks: "Running checks.",
  editing_files: "Making the edit.",
  delegating_work: "Handing off a subtask.",
  waiting_for_input: "Need your input.",
  wrapping_up: "Finishing up.",
};

export const SECRET_LIKE_PATTERN =
  /(?:sk-[a-z0-9]{8,}|aq\.[a-z0-9._-]{8,}|aiza[a-z0-9_-]{8,}|ghp_[a-z0-9]{10,}|xox[baprs]-[a-z0-9-]{8,}|bearer\s+\S+|api[_-]?key\s*[:=]\s*\S+|secret\s*[:=]\s*\S+|token\s*[:=]\s*\S+|password\s*[:=]\s*\S+|\b[a-f0-9]{32,}\b)/i;

/**
 * Produces a short, secret-free summary of what the user asked Superbot to check.
 * Never passes raw secrets, credentials, URLs, shell flags, or long prompts into early-plan speech.
 */
export function sanitizeEarlyPlanSummary(utterance: string): string {
  const normalized = utterance
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized || SECRET_LIKE_PATTERN.test(normalized)) {
    return "your request";
  }
  const stripped = normalized
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/(?:\/[\w.-]+){2,}/g, "")
    .replace(/--[a-z0-9-]+(?:=\S+)?/gi, "")
    .replace(/[`'"<>[\]{}|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped || stripped.length < 3) {
    return "your request";
  }
  return stripped.length > 110 ? `${stripped.slice(0, 107).trimEnd()}...` : stripped;
}

export function encodePlanSegment(turnId: string, utterance: string): string {
  return `${PLAN_MARKER}${JSON.stringify({
    turnId,
    summary: sanitizeEarlyPlanSummary(utterance),
  })}${SEGMENT_END}`;
}

export function decodePlanSegment(payload: string): { turnId: string; summary: string } | null {
  try {
    const cleaned = payload.endsWith(SEGMENT_END) ? payload.slice(0, -1) : payload;
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (typeof parsed.turnId !== "string" || !parsed.turnId) return null;
    if (typeof parsed.summary !== "string" || !parsed.summary.trim()) return null;
    return {
      turnId: parsed.turnId,
      summary: sanitizeEarlyPlanSummary(parsed.summary),
    };
  } catch {
    return null;
  }
}

export function phraseForProgressMilestone(
  milestone: T3TurnProgressMilestone | null | undefined,
): string | null {
  return milestone ? PROGRESS_MILESTONE_PHRASES[milestone] : null;
}

export function encodeFollowUpSegment(
  turnId: string,
  utterance: string,
  currentActivity?: string | null,
): string {
  const activity =
    typeof currentActivity === "string" && currentActivity.trim() ? currentActivity.trim() : null;
  return `${FOLLOWUP_MARKER}${JSON.stringify({
    turnId,
    summary: sanitizeEarlyPlanSummary(utterance),
    ...(activity ? { currentActivity: activity } : {}),
  })}${SEGMENT_END}`;
}

export function decodeFollowUpSegment(
  payload: string,
): { turnId: string; summary: string; currentActivity: string | null } | null {
  try {
    const cleaned = payload.endsWith(SEGMENT_END) ? payload.slice(0, -1) : payload;
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (typeof parsed.turnId !== "string" || !parsed.turnId) return null;
    if (typeof parsed.summary !== "string" || !parsed.summary.trim()) return null;
    const activity = parsed.currentActivity;
    return {
      turnId: parsed.turnId,
      summary: sanitizeEarlyPlanSummary(parsed.summary),
      currentActivity: typeof activity === "string" && activity.trim() ? activity.trim() : null,
    };
  } catch {
    return null;
  }
}

export function encodeProgressSegment(input: {
  readonly turnId: string;
  readonly runId: string;
  readonly milestone: T3TurnProgressMilestone;
}): string {
  return `${PROGRESS_MARKER}${JSON.stringify({
    turnId: input.turnId,
    runId: input.runId,
    milestone: input.milestone,
  })}${SEGMENT_END}`;
}

export function decodeProgressSegment(
  payload: string,
): { turnId: string; runId: string; milestone: T3TurnProgressMilestone } | null {
  try {
    const cleaned = payload.endsWith(SEGMENT_END) ? payload.slice(0, -1) : payload;
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (
      typeof parsed.turnId !== "string" ||
      !parsed.turnId ||
      typeof parsed.runId !== "string" ||
      !parsed.runId ||
      !isProgressMilestone(parsed.milestone)
    ) {
      return null;
    }
    return {
      turnId: parsed.turnId,
      runId: parsed.runId,
      milestone: parsed.milestone,
    };
  } catch {
    return null;
  }
}

// The operator attests that this exact recording only says "I heard you."
export function loadGeminiAcknowledgment(env: NodeJS.ProcessEnv): Int16Array {
  const path = env.T3_GEMINI_ACK_PCM_PATH ?? "";
  const expected = env.T3_GEMINI_ACK_PCM_SHA256 ?? "";
  if (!path.startsWith("/") || !/^[a-f0-9]{64}$/.test(expected)) {
    throw new Error("Gemini Live requires an approved acknowledgment recording and SHA-256.");
  }
  try {
    const info = NodeFS.statSync(path);
    if (!info.isFile() || !info.size || info.size > 96_000 || info.size % 2) throw new Error();
    const pcm = NodeFS.readFileSync(path);
    if (
      pcm.length !== info.size ||
      NodeCrypto.createHash("sha256").update(pcm).digest("hex") !== expected
    )
      throw new Error();
    const samples = new Int16Array(pcm.length / 2);
    for (let index = 0; index < samples.length; index++)
      samples[index] = pcm.readInt16LE(index * 2);
    return samples;
  } catch {
    throw new Error("The approved Gemini acknowledgment recording failed local verification.");
  }
}
