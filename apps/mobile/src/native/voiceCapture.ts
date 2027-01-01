import { translatableMessage } from "@t3tools/client-runtime/errors";
import { VoiceTranscriptionError } from "@t3tools/client-runtime/voice-input";
import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";

const native = requireOptionalNativeModule<{
  decodeRecording?: (uri: string) => Promise<Uint8Array>;
}>("T3VoiceTranscription");
export const hasEnvironmentVoiceCapture = typeof native?.decodeRecording === "function";

export function decodeRecording(uri: string) {
  if (!native?.decodeRecording)
    throw new VoiceTranscriptionError({
      code: "unavailable",
      ...translatableMessage(msg("Update T3 Code to transcribe on an environment.")),
    });
  return native.decodeRecording(uri);
}
