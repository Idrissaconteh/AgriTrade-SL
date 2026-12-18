import { useState } from "react";

/** The time when the screen opened, fixed for as long as the screen is on (so rendering stays predictable). */
export function useOpenedAt(): number {
  const [at] = useState(() => Date.now());
  return at;
}
