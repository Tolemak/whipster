import { CLIENTS, type AppState, type Client } from "../core/types.ts";
import { CLIENT_NAMES, type Messages } from "../i18n.ts";

interface Props {
  readonly state: AppState;
  readonly text: Messages;
}

function statusOf(client: Client, { connected, routerConnected }: AppState, text: Messages): string {
  const tool = connected[client] ? `✔ ${text.toolConnected}` : text.notConnected;
  if (client === "opencode") {
    return tool;
  }
  return `${tool} · ${routerConnected[client] ? `✔ ${text.router.toLowerCase()}` : text.routerOff}`;
}

export function Connections({ state, text }: Props) {
  return (
    <section className="connected">
      <h2>{text.connections}</h2>
      <ul className="connections">
        {CLIENTS.map((client) => (
          <li key={client}>
            <strong>{CLIENT_NAMES[client]}</strong>
            <small>{statusOf(client, state, text)}</small>
            <button type="button" onClick={() => void window.whipster.setConnected(client, !state.connected[client])}>
              {state.connected[client] ? text.disconnect : text.connect}
            </button>
            {client !== "opencode" && (
              <button type="button" onClick={() => void window.whipster.setRouterConnected(client, !state.routerConnected[client])}>
                {state.routerConnected[client] ? text.routerDisconnect : text.routerConnect}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
