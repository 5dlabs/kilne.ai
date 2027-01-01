import { cn } from "~/lib/utils";

export function BrandWordmark(props: { readonly className?: string }) {
  return (
    <span className={cn("font-semibold tracking-tight", props.className)}>
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
      {"Kilne"}
    </span>
  );
}
