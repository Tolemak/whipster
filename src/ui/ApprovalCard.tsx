import { useEffect, useState } from "react";
import type { Approval, Choice } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";
import "./ApprovalCard.css";

const GUARD_MS = 600;

interface Props {
  readonly approval: Approval;
  readonly text: Messages;
}

export function ApprovalCard({ approval, text }: Props) {
  const { role } = approval;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  const choose = (choice: Choice) => {
    setReady(false);
    void window.whipster.decide(approval.id, choice);
  };
  return (
    <section className="approval">
      <strong>
        {SOURCE_NAMES[approval.source]}: {approval.toolName}
      </strong>
      <small>{approval.cwd}</small>
      <pre>{approval.detail}</pre>
      {role !== undefined && (
        <details>
          <summary>{text.fullRole(role.name)}</summary>
          <pre role="region" aria-label={text.fullRole(role.name)} tabIndex={0}>
            {role.text}
          </pre>
        </details>
      )}
      {approval.remembers && <small>{text.remembers}</small>}
      <div className="choices">
        <button type="button" className="allow" disabled={!ready} onClick={() => choose("allow")}>
          {text.allow}
        </button>
        <button type="button" className="deny" disabled={!ready} onClick={() => choose("deny")}>
          {text.deny}
        </button>
        {!approval.handover && (
          <button type="button" disabled={!ready} onClick={() => choose("pass")}>
            {text.pass}
          </button>
        )}
      </div>
    </section>
  );
}
