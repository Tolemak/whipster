import { useEffect, useRef, useState } from "react";
import { initialLang, MESSAGES } from "../i18n.ts";
import { LANG_KEY } from "../keys.ts";
import { readStored } from "../storage.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import type { PetPose } from "./api.ts";
import { playCrack } from "./crack-sound.ts";
import { useAppState } from "./useAppState.ts";
import { Whipster } from "./Whipster.tsx";
import "./Pet.css";

export function Pet() {
  const state = useAppState();
  const [pose, setPose] = useState<PetPose>({ moving: false, facing: "right" });
  useEffect(() => window.whipster.onPose(setPose), []);
  const cracks = state?.cracks ?? 0;
  const sound = state?.settings.sound ?? false;
  const heard = useRef(0);
  useEffect(() => {
    if (cracks > heard.current && sound) {
      playCrack();
    }
    heard.current = cracks;
  }, [cracks, sound]);
  const text = MESSAGES[initialLang(readStored(LANG_KEY), navigator.languages)];
  const approvals = state?.approvals ?? [];
  const [first] = approvals;
  const waiting = state?.sessions.some((session) => session.state === "waiting" || session.quietMinutes > 0) ?? false;
  return (
    <div className="pet">
      {first !== undefined && <ApprovalCard key={first.id} approval={first} text={text} />}
      {approvals.length > 1 && (
        <small className="more">
          {text.more}: {approvals.length - 1}
        </small>
      )}
      <button
        type="button"
        className="figure"
        aria-label={text.openPanel}
        onClick={() => void window.whipster.openPanel()}
      >
        <Whipster cracks={cracks} pose={pose} alert={waiting} />
      </button>
    </div>
  );
}
