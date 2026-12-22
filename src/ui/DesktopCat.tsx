import { initialLang, MESSAGES } from "../i18n.ts";
import { LANG_KEY } from "../keys.ts";
import { readStored } from "../storage.ts";
import { Overseer, type Desktop } from "./Overseer.tsx";
import { useAppState } from "./useAppState.ts";
import "./DesktopCat.css";

const ignoreHit = () => {};
const DESKTOP: Desktop = {
  catchMouse: (caught) => void window.whipster.catchMouse(caught),
  poke: () => void window.whipster.openPanel(),
};

export function DesktopCat() {
  const state = useAppState();
  const text = MESSAGES[initialLang(readStored(LANG_KEY), navigator.languages)];
  return state === null ? null : <Overseer state={state} text={text} onHit={ignoreHit} desktop={DESKTOP} />;
}
