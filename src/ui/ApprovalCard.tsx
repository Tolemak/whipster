import type { Approval, Choice } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";
import { RequestText } from "./RequestText.tsx";
import { useGuard } from "./useGuard.ts";
import "./ApprovalCard.css";

interface Props {
  readonly approval: Approval;
  readonly text: Messages;
}

export function ApprovalCard({ approval, text }: Props) {
  const [ready, setReady] = useGuard();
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
      <RequestText request={approval} text={text} />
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
