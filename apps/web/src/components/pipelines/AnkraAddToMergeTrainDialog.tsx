import type { AnkraRepository } from "@t3tools/contracts";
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
import { type AddToMergeTrainForm, parseAddToMergeTrainForm } from "./mergeTrain.logic";

export type AddToMergeTrainInput = Extract<AddToMergeTrainForm, { ok: true }>["input"];

function Field({
  id,
  label,
  value,
  placeholder,
  mono = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly mono?: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium text-xs text-foreground">
        {label}
      </label>
      <Input
        id={id}
        {...(mono ? { font: "mono" as const } : {})}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Mount only while open, so each opening starts from an empty form. */
export function AnkraAddToMergeTrainDialog({
  repository,
  onClose,
  onAdd,
}: {
  readonly repository: AnkraRepository;
  readonly onClose: () => void;
  /** Resolves to an error message, or null once Ankra accepted the pull request. */
  readonly onAdd: (input: AddToMergeTrainInput) => Promise<string | null>;
}) {
  const [pullRequest, setPullRequest] = useState("");
  const [headSha, setHeadSha] = useState("");
  const [readdReason, setReaddReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const form = parseAddToMergeTrainForm({ pullRequest, headSha, readdReason });
    if (!form.ok) {
      setError(form.error);
      return;
    }
    setSubmitting(true);
    setError(null);
    const failure = await onAdd(form.input);
    setSubmitting(false);
    if (failure === null) onClose();
    else setError(failure);
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogPopup>
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <DialogHeader>
            <DialogTitle>Add a pull request to the merge train</DialogTitle>
            <DialogDescription>
              Ankra tests it, then squash-merges it into {repository.owner}/{repository.name}{" "}
              automatically if the test passes. Test runs use your Ankra CI capacity.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {error ? (
              <Alert variant="error">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <Field
              id="ankra-train-pr"
              label="Pull request number"
              value={pullRequest}
              placeholder="412"
              onChange={setPullRequest}
            />
            <Field
              id="ankra-train-sha"
              label="Head commit (optional)"
              value={headSha}
              placeholder="Full SHA of the commit you reviewed"
              mono
              onChange={setHeadSha}
            />
            <Field
              id="ankra-train-reason"
              label="Reason to re-add (optional)"
              value={readdReason}
              placeholder="Needed when this commit already failed on the train"
              onChange={setReaddReason}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Adding..." : "Add to merge train"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
