import type { IndirectUploadRoute } from "@t3tools/client-runtime/connection";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { PlusIcon, ArrowUpIcon, XIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import {
  DraftId,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
} from "../../composerDraftStore";
import { releaseDraftAttachment } from "../../lib/attachmentUploadQueue";
import { randomUUID } from "../../lib/utils";
import { shouldHandleComposerAttachmentPaste } from "../chat/composerAttachmentFiles";
import {
  countPreparingComposerImages,
  removePreparingComposerImages,
  usePreparingComposerImages,
} from "../chat/preparingComposerImages";
import { useComposerAttachmentIntake } from "../chat/useComposerAttachmentIntake";
import { Button } from "../ui/button";

export type SuperbotDraftAttachment = ComposerImageAttachment | ComposerFileAttachment;

function disposeAttachment(attachment: SuperbotDraftAttachment) {
  releaseDraftAttachment(attachment);
  if (attachment.type === "image" && attachment.previewUrl.startsWith("blob:")) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

function clearAttachments(
  images: RefObject<ComposerImageAttachment[]>,
  files: RefObject<ComposerFileAttachment[]>,
) {
  for (const attachment of [...images.current, ...files.current]) {
    disposeAttachment(attachment);
  }
  images.current = [];
  files.current = [];
}

export function SuperbotAttachmentComposer(props: {
  threadId: ThreadId | null;
  fileStagingLimit: number | null;
  readonly indirectUploadRoute: IndirectUploadRoute | null;
  onSend: (text: string, attachments: ReadonlyArray<SuperbotDraftAttachment>) => Promise<void>;
  disabled: boolean;
  allowAttachments: boolean;
}) {
  const gt = useGT();
  const [draftId] = useState(() => ThreadId.make(randomUUID()));
  const attachmentTargetKey = `superbot-popout:${draftId}`;
  const preparing = usePreparingComposerImages(attachmentTargetKey);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<SuperbotDraftAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const mounted = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const promptRef = useRef("");
  const composerImagesRef = useRef<ComposerImageAttachment[]>([]);
  const composerFilesRef = useRef<ComposerFileAttachment[]>([]);
  const composerEditorRef = useRef<null>(null);
  const isRevertingCheckpointRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Releases draft upload jobs and preview URLs when the popout unmounts.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!sendingRef.current) clearAttachments(composerImagesRef, composerFilesRef);
    };
  }, []);

  function refresh() {
    setAttachments([...composerImagesRef.current, ...composerFilesRef.current]);
  }
  function addImages(images: ComposerImageAttachment[]) {
    if (!mounted.current) return [];
    composerImagesRef.current.push(...images);
    refresh();
    return images.map((image) => image.id);
  }
  function remove(id: string) {
    removePreparingComposerImages(attachmentTargetKey, new Set([id]));
    const attachment = [...composerImagesRef.current, ...composerFilesRef.current].find(
      (item) => item.id === id,
    );
    if (!attachment) return;
    disposeAttachment(attachment);
    composerImagesRef.current = composerImagesRef.current.filter((item) => item.id !== id);
    composerFilesRef.current = composerFilesRef.current.filter((item) => item.id !== id);
    refresh();
  }
  const { addComposerAttachments } = useComposerAttachmentIntake({
    activeThreadId: props.threadId ?? draftId,
    activePendingProgress: null,
    activePendingIsResponding: false,
    pendingUserInputs: [],
    supportsQuestionAttachments: false,
    isLiteralPendingAnswer: false,
    projectSelectionRequired: false,
    questionAttachmentTarget: null,
    attachmentTargetKey,
    attachmentDraftTarget: DraftId.make(attachmentTargetKey),
    fileStagingLimit: props.fileStagingLimit,
    indirectUploadRoute: props.indirectUploadRoute,
    isPasteAsTextShortcutTaken: () => false,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerEditorRef,
    isRevertingCheckpointRef,
    setThreadError: (_threadId, message) => {
      if (mounted.current) setError(message);
    },
    countReservedAttachments: () =>
      composerImagesRef.current.length +
      composerFilesRef.current.length +
      countPreparingComposerImages(attachmentTargetKey),
    addComposerImage: (image) => addImages([image]),
    addComposerImagesToDraft: addImages,
    addComposerFilesToDraft: (files) => {
      if (!mounted.current) return { addedIds: [], committedIds: [] };
      const existingIds = new Set(composerFilesRef.current.map((file) => file.id));
      const addedIds: string[] = [];
      for (const file of files) {
        if (!existingIds.has(file.id)) {
          existingIds.add(file.id);
          composerFilesRef.current.push(file);
          addedIds.push(file.id);
        }
      }
      refresh();
      return { addedIds, committedIds: addedIds };
    },
    removeComposerImageFromDraft: remove,
    insertAttachmentReferences: () => false,
  });

  function add(files: File[]) {
    if (!props.disabled && props.allowAttachments && !sendingRef.current && files.length > 0) {
      setError(null);
      void addComposerAttachments(files, { skipImageInlineChip: true });
    }
  }
  async function submit() {
    const text = promptRef.current.trim();
    const snapshot = [...composerImagesRef.current, ...composerFilesRef.current];
    if (
      props.disabled ||
      sendingRef.current ||
      countPreparingComposerImages(attachmentTargetKey) > 0 ||
      (!text && snapshot.length === 0)
    )
      return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      await props.onSend(text, snapshot);
      clearAttachments(composerImagesRef, composerFilesRef);
      if (mounted.current) {
        promptRef.current = "";
        setDraft("");
        refresh();
      }
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : gt`Could not send message to Kilne.`);
    }
    sendingRef.current = false;
    if (mounted.current) setSending(false);
    else clearAttachments(composerImagesRef, composerFilesRef);
  }

  const sendDisabled =
    props.disabled ||
    sending ||
    preparing.length > 0 ||
    (!draft.trim() && attachments.length === 0);

  return (
    <form
      aria-label={gt`Kilne message composer`}
      data-slot="superbot-composer-bar"
      className="shrink-0 rounded-2xl px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onDragOver={(event) => {
        if (props.allowAttachments && event.dataTransfer.types.includes("Files"))
          event.preventDefault();
      }}
      onDrop={(event) => {
        if (!props.allowAttachments || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        add(Array.from(event.dataTransfer.files));
      }}
    >
      {(attachments.length > 0 || preparing.length > 0) && (
        <ul aria-label={gt`Attachments`} className="mb-2 flex flex-wrap gap-1.5">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              data-slot="superbot-attachment-chip"
              className="flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs"
            >
              {attachment.type === "image" && (
                <img alt="" src={attachment.previewUrl} className="size-5 rounded object-cover" />
              )}
              <span className="truncate">{attachment.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-slot="superbot-attachment-remove"
                aria-label={gt`Remove ${{ name: attachment.name }}`}
                disabled={sending}
                onClick={() => remove(attachment.id)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
          {preparing.length > 0 && (
            <li data-slot="superbot-attachment-status" className="text-xs" role="status">
              <T>Preparing attachments…</T>
            </li>
          )}
        </ul>
      )}
      {error && (
        <p role="alert" data-slot="superbot-composer-error" className="mb-1.5 px-1 text-xs">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <input
          type="file"
          multiple
          hidden
          ref={input}
          aria-label={gt`Choose files for Kilne`}
          onChange={(event) => {
            add(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Attach files`}
          disabled={props.disabled || sending || !props.allowAttachments}
          onClick={() => input.current?.click()}
          data-slot="superbot-icon-button"
        >
          <PlusIcon className="size-4" aria-hidden="true" />
        </Button>
        <input
          aria-label={gt`Send a text message to Kilne`}
          data-slot="superbot-composer-input"
          className="min-w-0 flex-1 px-1 text-sm focus:outline-none"
          placeholder={gt`Message Kilne…`}
          value={draft}
          disabled={props.disabled || sending}
          onChange={(event) => {
            promptRef.current = event.target.value;
            setDraft(event.target.value);
          }}
          onPaste={(event) => {
            if (!props.allowAttachments) return;
            const files = Array.from(event.clipboardData.files);
            if (
              !shouldHandleComposerAttachmentPaste({
                files,
                plainText: event.clipboardData.getData("text/plain"),
              })
            )
              return;
            event.preventDefault();
            add(files);
          }}
        />
        <Button
          type="submit"
          size="icon-sm"
          aria-label={gt`Send message`}
          data-slot="superbot-send-button"
          disabled={sendDisabled}
        >
          <ArrowUpIcon className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}
