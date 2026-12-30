import type { Consent } from "../core/backlog.ts";
import type { Messages } from "../i18n.ts";

interface Props {
  readonly request: Pick<Consent, "detail" | "role">;
  readonly text: Messages;
}

export function RequestText({ request: { detail, role }, text }: Props) {
  return (
    <>
      <pre>{detail}</pre>
      {role !== undefined && (
        <details>
          <summary>{text.fullRole(role.name)}</summary>
          <pre role="region" aria-label={text.fullRole(role.name)} tabIndex={0}>
            {role.text}
          </pre>
        </details>
      )}
    </>
  );
}
