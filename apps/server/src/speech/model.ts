import type { EnvironmentSpeechModel } from "@t3tools/contracts";
import catalog from "./catalog.json" with { type: "json" };

/** Local engines: transcribe.cpp GGUF models (default) or TinyASR `.tzf` language packs. */
export type SpeechEngine = "transcribe-cpp" | "tinyasr";

/** A pinned, hash-verified file the model store can fetch and install. */
export type SpeechModelFile = {
  readonly id: string;
  readonly revision: string;
  readonly filename: string;
  readonly size: number;
  readonly sha256: string;
  /** Exact source when the file is not `huggingface.co/{id}/resolve/{revision}/{filename}`. */
  readonly url?: string;
};

export type SpeechModel = SpeechModelFile & {
  readonly name: string;
  readonly description: string;
  readonly languages: readonly string[];
  readonly accuracy: number;
  readonly speed: number;
  readonly benchmark: NonNullable<EnvironmentSpeechModel["benchmark"]>;
  readonly recommended: boolean;
  readonly supportsStreaming: boolean;
  readonly supportsLanguageDetection: boolean;
  readonly supportsTranslation: boolean;
  /** Omitted for transcribe.cpp models. */
  readonly engine?: SpeechEngine;
};

/** Files every TinyASR language pack needs: the wasm engine and its Silero VAD weights. */
export type TinyAsrRuntime = {
  readonly wasm: SpeechModelFile;
  readonly vad: SpeechModelFile;
};

type CatalogModel = Omit<SpeechModel, "accuracy" | "speed">;
type Catalog = {
  readonly models: readonly CatalogModel[];
  /** Pinned TinyASR runtime; TinyASR catalog entries are offered only when it is present. */
  readonly tinyasr?: TinyAsrRuntime;
};
const speechCatalog = catalog as Catalog;

export const TINYASR_RUNTIME: TinyAsrRuntime | undefined = speechCatalog.tinyasr;

export const speechModelEngine = (model: Pick<SpeechModel, "engine">): SpeechEngine =>
  model.engine ?? "transcribe-cpp";

/** Companion files a model needs besides its own weights. */
export const speechModelRuntimeFiles = (
  model: Pick<SpeechModel, "engine">,
  runtime: TinyAsrRuntime | undefined = TINYASR_RUNTIME,
): readonly SpeechModelFile[] =>
  speechModelEngine(model) === "tinyasr" && runtime ? [runtime.wasm, runtime.vad] : [];

/** Drops TinyASR entries when the catalog does not pin a runtime to run them. */
export const offeredSpeechModels = (
  models: readonly CatalogModel[],
  runtime: TinyAsrRuntime | undefined,
): readonly SpeechModel[] =>
  models
    .filter((model) => speechModelEngine(model) !== "tinyasr" || runtime !== undefined)
    // Scores remain required by the wire schema but are not displayed.
    .map((model) => ({ ...model, accuracy: 0, speed: 0 }));

export const SPEECH_MODELS: readonly SpeechModel[] = offeredSpeechModels(
  speechCatalog.models,
  TINYASR_RUNTIME,
);

export const DEFAULT_SPEECH_MODEL_ID = "handy-computer/parakeet-unified-en-0.6b-gguf";
export const getSpeechModel = (modelId: string): SpeechModel | undefined =>
  SPEECH_MODELS.find((model) => model.id === modelId);

export { effectiveSpeechLanguage } from "@t3tools/shared/speech";
