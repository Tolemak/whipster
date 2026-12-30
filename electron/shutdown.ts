/** Holds back the first quit until `stop` has ended, then quits for good. Further quits in the meantime change nothing. */
export function quitAfter(stop: () => Promise<void>, quit: () => void): (event: { readonly preventDefault: () => void }) => void {
  let state: "open" | "closing" | "closed" = "open";
  const leave = () => {
    state = "closed";
    quit();
  };
  return (event) => {
    if (state === "closed") {
      return;
    }
    event.preventDefault();
    if (state === "open") {
      state = "closing";
      stop().then(leave, (error: unknown) => {
        console.error(`Whipster could not stop its agents: ${String(error)}`);
        leave();
      });
    }
  };
}
