import { useRef, useState } from "react";
import type { Messages } from "../i18n.ts";

interface Props {
  readonly name: string;
  readonly text: Messages;
  readonly onConfirm: () => void;
  readonly short?: boolean;
}

export function ConfirmButton({ name, text, onConfirm, short = false }: Props) {
  const [isAsking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    setAsking(false);
    trigger.current?.focus();
  };
  const confirm = () => {
    setAsking(false);
    onConfirm();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={short ? "close" : undefined}
        aria-label={short ? `${text.remove}: ${name}` : undefined}
        aria-expanded={isAsking}
        onClick={() => setAsking(true)}
      >
        {short ? "×" : text.removeFlow}
      </button>
      {isAsking && (
        <span className="confirm" role="group" aria-label={text.askRemove(name)}>
          <strong>{text.askRemove(name)}</strong>
          <button type="button" onClick={confirm}>
            {text.remove}
          </button>
          <button type="button" autoFocus onClick={cancel}>
            {text.cancel}
          </button>
        </span>
      )}
    </>
  );
}
