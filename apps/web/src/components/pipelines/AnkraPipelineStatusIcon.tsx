import { normalizeAnkraStepTone } from "@t3tools/shared/ankraPipeline";
import {
  BanIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ClockIcon,
  Loader2Icon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";

export function AnkraPipelineStatusIcon({
  status,
  outcome,
  className,
}: {
  readonly status: string | null | undefined;
  readonly outcome?: string | null | undefined;
  readonly className?: string;
}) {
  const { label, tone } = normalizeAnkraStepTone(status, outcome);

  switch (tone) {
    case "success":
      return (
        <CheckCircle2Icon
          aria-label={label}
          className={cn("size-4 shrink-0 text-success", className)}
        />
      );
    case "failure":
      return (
        <XCircleIcon aria-label={label} className={cn("size-4 shrink-0 text-error", className)} />
      );
    case "running":
      return (
        <Loader2Icon
          aria-label={label}
          className={cn("size-4 shrink-0 animate-spin text-info", className)}
        />
      );
    case "queued":
      return (
        <ClockIcon
          aria-label={label}
          className={cn("size-4 shrink-0 text-muted-foreground", className)}
        />
      );
    case "blocked":
      return (
        <ShieldAlertIcon
          aria-label={label}
          className={cn("size-4 shrink-0 text-warning", className)}
        />
      );
    case "skipped":
      return (
        <CircleDashedIcon
          aria-label={label}
          className={cn("size-4 shrink-0 text-muted-foreground", className)}
        />
      );
    case "cancelled":
      return (
        <BanIcon
          aria-label={label}
          className={cn("size-4 shrink-0 text-muted-foreground", className)}
        />
      );
    case "warning":
      return (
        <TriangleAlertIcon
          aria-label={label}
          className={cn("size-4 shrink-0 text-warning", className)}
        />
      );
  }
}
