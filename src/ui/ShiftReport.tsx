import { COUNTERS, type Shift } from "../core/shift.ts";
import type { Messages } from "../i18n.ts";

interface Props {
  readonly shift: Shift;
  readonly text: Messages;
}

export function ShiftReport({ shift, text }: Props) {
  return (
    <dl className="shift" data-platform="shift">
      {COUNTERS.map((counter) => (
        <div key={counter}>
          <dd>{shift[counter]}</dd>
          <dt>{text.counters[counter]}</dt>
        </div>
      ))}
    </dl>
  );
}
