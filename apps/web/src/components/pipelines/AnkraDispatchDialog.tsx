import type { AnkraPipelineRunSummary, AnkraRepository } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

export function AnkraDispatchDialog({
  open,
  onOpenChange,
  repository,
  defaultRef,
  canDispatch,
  onDispatch,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly repository: AnkraRepository | null;
  readonly defaultRef: string;
  readonly canDispatch: boolean;
  readonly onDispatch: (input: {
    readonly repositoryId: string;
    readonly ref?: string;
    readonly headSha?: string;
    readonly fullRun?: boolean;
    readonly reason?: string;
  }) => Promise<
    | { readonly ok: true; readonly run: AnkraPipelineRunSummary }
    | { readonly ok: false; readonly error: string }
  >;
}) {
  const gt = useGT();
  const [refInput, setRefInput] = useState(defaultRef);
  const [headShaInput, setHeadShaInput] = useState("");
  const [fullRun, setFullRun] = useState(false);
  const [reasonInput, setReasonInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastOpen, setLastOpen] = useState(open);

  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setRefInput(defaultRef);
      setHeadShaInput("");
      setFullRun(false);
      setReasonInput("");
      setErrorMessage(null);
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!repository || submitting || !canDispatch) return;

    setSubmitting(true);
    setErrorMessage(null);
    const trimmedRef = refInput.trim();
    const trimmedHeadSha = headShaInput.trim();
    const trimmedReason = reasonInput.trim();
    const result = await onDispatch({
      repositoryId: repository.id,
      ...(trimmedRef.length > 0 ? { ref: trimmedRef } : {}),
      ...(trimmedHeadSha.length > 0 ? { headSha: trimmedHeadSha } : {}),
      ...(fullRun ? { fullRun: true } : {}),
      ...(trimmedReason.length > 0 ? { reason: trimmedReason } : {}),
    });
    setSubmitting(false);

    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <DialogHeader>
            <DialogTitle>
              <T>Dispatch workflow</T>
            </DialogTitle>
            <DialogDescription>
              {repository ? (
                <T>
                  Trigger a pipeline run for <Var>{repository.owner}</Var>/
                  <Var>{repository.name}</Var>.
                </T>
              ) : (
                <T>Select a repository to dispatch an Ankra pipeline run.</T>
              )}
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            {errorMessage ? (
              <Alert variant="error">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="ankra-dispatch-ref"
                className="block font-medium text-xs text-foreground"
              >
                <T>Git ref or branch</T>
              </label>
              <Input
                id="ankra-dispatch-ref"
                value={refInput}
                onChange={(event) => setRefInput(event.target.value)}
                placeholder={repository?.defaultBranch ?? "main"}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ankra-dispatch-sha"
                className="block font-medium text-xs text-foreground"
              >
                <T>Commit SHA (optional)</T>
              </label>
              <Input
                id="ankra-dispatch-sha"
                font="mono"
                value={headShaInput}
                onChange={(event) => setHeadShaInput(event.target.value)}
                placeholder={gt`Leave blank for branch head`}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="min-w-0">
                <label
                  htmlFor="ankra-dispatch-full-run"
                  className="block font-medium text-xs text-foreground"
                >
                  <T>Full run</T>
                </label>
                <p className="text-xs text-muted-foreground">
                  <T>Bypass incremental step caching and execute all pipeline stages.</T>
                </p>
              </div>
              <Switch
                id="ankra-dispatch-full-run"
                checked={fullRun}
                onCheckedChange={(checked) => setFullRun(checked)}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ankra-dispatch-reason"
                className="block font-medium text-xs text-foreground"
              >
                <T>Reason (optional)</T>
              </label>
              <Input
                id="ankra-dispatch-reason"
                value={reasonInput}
                onChange={(event) => setReasonInput(event.target.value)}
                placeholder={gt`Manual verification after rebase`}
              />
            </div>
          </DialogPanel>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!repository || !canDispatch || submitting}>
              <PlayIcon />
              {submitting ? <T>Dispatching...</T> : <T>Dispatch run</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
