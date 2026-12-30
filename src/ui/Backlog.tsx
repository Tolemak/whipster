import { useEffect, useState } from "react";
import { isOld, isStuck, OLD_AFTER_DAYS, type Hold, type SavedTask } from "../core/backlog.ts";
import { PRESETS } from "../core/flow.ts";
import type { Lang, Messages } from "../i18n.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { projectName } from "./folder.ts";
import { PagedList } from "./PagedList.tsx";
import { RequestText } from "./RequestText.tsx";
import { titleOf } from "./title.ts";
import { useGuard } from "./useGuard.ts";
import "./TaskList.css";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

interface Props {
  readonly tasks: readonly SavedTask[];
  readonly text: Messages;
  readonly lang: Lang;
}

function ageOf(ms: number, lang: Lang): string {
  const words = new Intl.RelativeTimeFormat(lang);
  if (ms >= DAY_MS) {
    return words.format(-Math.floor(ms / DAY_MS), "day");
  }
  return ms >= HOUR_MS ? words.format(-Math.floor(ms / HOUR_MS), "hour") : words.format(-Math.floor(ms / MINUTE_MS), "minute");
}

function reasonOf(hold: Hold | null, text: Messages, lang: Lang): string {
  if (hold === null) {
    return text.holdFirst;
  }
  return hold.kind === "early" ? text.holdEarly(new Date(hold.at).toLocaleString(lang)) : text.holds[hold.kind];
}

function ApproveButton({ label, onApprove }: { readonly label: string; readonly onApprove: () => void }) {
  const [ready] = useGuard();
  return (
    <button type="button" disabled={!ready} onClick={onApprove}>
      {label}
    </button>
  );
}

export function Backlog({ tasks, text, lang }: Props) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  const items = tasks.map((task) => {
    const { id, cwd, hold, kind, savedAt = task.sentAt } = task;
    const preset = PRESETS.find((name) => name === kind);
    const request = hold?.kind === "consent" ? hold.request : undefined;
    const start = () => void window.whipster.startSaved(id, request);
    return (
      <li key={id}>
        <b>{text.savedAge(ageOf(Math.max(0, now - savedAt), lang))}</b>
        <strong>{titleOf(task)}</strong>
        <span title={cwd}>
          {projectName(task)} · {preset === undefined ? kind : text.presets[preset]}
          {isOld(task, now) && ` · ${text.savedOld(OLD_AFTER_DAYS)}`}
        </span>
        <span>{reasonOf(hold, text, lang)}</span>
        {request !== undefined && (
          <div className="request">
            <strong>{request.title}</strong>
            <RequestText request={request} text={text} />
          </div>
        )}
        <span className="actions">
          {request === undefined ? (
            <button type="button" disabled={isStuck(hold?.kind ?? null)} onClick={start}>
              {text.startNow}
            </button>
          ) : (
            <ApproveButton key={JSON.stringify(request)} label={text.approveStart} onApprove={start} />
          )}
          <ConfirmButton
            text={text}
            words={{ button: text.remove, question: text.askRemoveSaved, confirm: text.remove }}
            onConfirm={() => void window.whipster.removeSaved(id)}
          />
        </span>
        <details className="order">
          <summary>{text.fullTask}</summary>
          <pre>{task.text}</pre>
        </details>
      </li>
    );
  });
  return <PagedList className="tasks" items={items} text={text} />;
}
