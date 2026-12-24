import type { KeyboardEvent } from "react";

export interface Tab<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly badge: number;
}

interface Props<Id extends string> {
  readonly tabs: readonly Tab<Id>[];
  readonly current: Id;
  readonly onChange: (id: Id) => void;
}

const MOVES: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  ArrowRight: (index, count) => (index + 1) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
};

export function Tabs<Id extends string>({ tabs, current, onChange }: Props<Id>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex(({ id }) => id === current);
    const next = tabs[MOVES[event.key]?.(index, tabs.length) ?? -1];
    if (next !== undefined) {
      event.preventDefault();
      onChange(next.id);
      event.currentTarget.querySelector<HTMLElement>(`#tab-${next.id}`)?.focus();
    }
  };
  return (
    <div className="tabs" role="tablist" onKeyDown={onKeyDown}>
      {tabs.map(({ id, label, badge }) => (
        <button
          key={id}
          id={`tab-${id}`}
          type="button"
          role="tab"
          aria-selected={id === current}
          aria-controls="tab-panel"
          tabIndex={id === current ? 0 : -1}
          onClick={() => onChange(id)}
        >
          {label}
          {badge > 0 && <b>{badge}</b>}
        </button>
      ))}
    </div>
  );
}
