import type { SVGProps } from "react";

import { T3_WORDMARK_PATH, T3_WORDMARK_VIEWBOX } from "./t3WordmarkPath";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  const { x, y, width, height } = T3_WORDMARK_VIEWBOX;
  return (
    <svg {...props} viewBox={[x, y, width, height].join(" ")} xmlns="http://www.w3.org/2000/svg">
      <path d={T3_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}
