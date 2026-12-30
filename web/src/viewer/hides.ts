/** What one click on Hide took away, oldest click first. */
export type HideStep = readonly string[];

/** What undo brings back: the latest step with something still hidden in it, and the steps before that. */
export function undoStep(steps: readonly HideStep[], hidden: ReadonlySet<string>): { back: string[]; left: HideStep[] } {
  for (let i = steps.length - 1; i >= 0; i--) {
    const back = steps[i]!.filter((u) => hidden.has(u));
    if (back.length) return { back, left: steps.slice(0, i) };
  }
  return { back: [], left: [] };
}

/** Takes objects out of the steps, once something else decides whether they show. */
export function forget(steps: readonly HideStep[], gone: ReadonlySet<string>): HideStep[] {
  return steps.map((s) => s.filter((u) => !gone.has(u))).filter((s) => s.length);
}
