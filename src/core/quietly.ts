/** Runs a side effect whose failure must not stop a decision or a report on its way. The failure goes to the log. */
export function quietly(effect: () => void): void {
  try {
    effect();
  } catch (error) {
    console.error(`Whipster could not save or show a change: ${String(error)}`);
  }
}
