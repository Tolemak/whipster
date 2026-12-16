import type { PetPose } from "./api.ts";
import { BODY, FACE_ROWS, LEFT_LEG, pixels, RIGHT_LEG, type Pixel } from "./sprite.ts";
import "./Whipster.css";

interface Props {
  readonly cracks: number;
  readonly pose: PetPose;
  readonly alert: boolean;
}

const LEG_TOP = BODY.length;

function Pixels({ cells }: { readonly cells: readonly Pixel[] }) {
  return cells.map(({ x, y, color }) => (
    <rect key={`${x}:${y}`} x={x} y={y} width="1.03" height="1.03" fill={color} />
  ));
}

export function Whipster({ cracks, pose, alert }: Props) {
  const classes = ["whipster", pose.facing, pose.moving ? "walking" : "", alert ? "alert" : ""];
  return (
    <svg className={classes.filter(Boolean).join(" ")} viewBox="0 0 40 26" aria-hidden="true">
      <g className="character">
        <path className="tail" d="M3 15h-2v-1h-2v-2h-1v-2" />
        <g className="leg-left">
          <Pixels cells={pixels(LEFT_LEG, LEG_TOP)} />
        </g>
        <g className="leg-right">
          <Pixels cells={pixels(RIGHT_LEG, LEG_TOP)} />
        </g>
        <Pixels cells={pixels(BODY)} />
        <g key={cracks} className={cracks > 0 ? "whip crack" : "whip"}>
          <g className="rest">
            <path className="arm" d="M12 14.5h2v2" />
            <path className="lash" d="M14 17v2h3v-2h-2" />
          </g>
          <g className="raised">
            <Pixels cells={pixels(FACE_ROWS.fierce, FACE_ROWS.top)} />
            <path className="arm" d="M12 14.5h3v-3h1" />
            <path className="lash" d="M16 11V5h3V1h5v2" />
          </g>
          <g className="strike">
            <Pixels cells={pixels(FACE_ROWS.fierce, FACE_ROWS.top)} />
            <path className="arm" d="M12 14.5h4" />
            <path className="lash" d="M16 14h4v-1h4v1h4" />
            <path className="spark" d="M30 9v3M30 16v3M32 14h3M32 11l1 -1M32 17l1 1" />
          </g>
        </g>
      </g>
      {alert && <path className="bang" d="M24 1v5M24 8v2" />}
    </svg>
  );
}
