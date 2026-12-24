import { useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import type { Messages } from "../i18n.ts";

const PAGE = 10;

interface Props {
  readonly items: readonly ReactElement[];
  readonly text: Messages;
  readonly className?: string;
}

export function PagedList({ items, text, className }: Props) {
  const [limit, setLimit] = useState(PAGE);
  const list = useRef<HTMLUListElement>(null);
  const showMore = () => {
    flushSync(() => setLimit(limit + PAGE));
    const next = list.current?.children.item(limit);
    if (next instanceof HTMLElement) {
      next.tabIndex = -1;
      next.focus();
    }
  };
  if (items.length === 0) {
    return null;
  }
  return (
    <>
      <ul ref={list} className={className}>
        {items.slice(0, limit)}
      </ul>
      {items.length > PAGE && (
        <div className="more">
          {limit < items.length && (
            <button type="button" onClick={showMore}>
              {text.showMore}
            </button>
          )}
          <output>{text.shownOf(Math.min(limit, items.length), items.length)}</output>
        </div>
      )}
    </>
  );
}
