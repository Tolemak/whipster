import { useRef, useState } from "react";
import type { Messages } from "../i18n.ts";

interface Words {
  readonly button: string;
  readonly question: string;
  readonly confirm: string;
}

interface Props {
  readonly name?: string;
  readonly words?: Words;
  readonly text: Messages;
  readonly onAsk?: () => void;
  readonly onConfirm: () => void;
  readonly short?: boolean;
}

export function ConfirmButton({ name = "", text, onAsk, onConfirm, short = false, words }: Props) {
  const said = words ?? { button: text.removeFlow, question: text.askRemove(name), confirm: text.remove };
  const [isAsking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const ask = () => {
    onAsk?.();
    setAsking(true);
  };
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
        onClick={ask}
      >
        {short ? "×" : said.button}
      </button>
      {isAsking && (
        <span className="confirm" role="group" aria-label={said.question}>
          <strong>{said.question}</strong>
          <button type="button" onClick={confirm}>
            {said.confirm}
          </button>
          <button type="button" autoFocus onClick={cancel}>
            {text.cancel}
          </button>
        </span>
      )}
    </>
  );
}
