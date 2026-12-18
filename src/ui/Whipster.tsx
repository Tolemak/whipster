import type { PetPose } from "./api.ts";
import { BODY, FACE_ROWS, HEART, HIP_BODY, layers, LEFT_LEG, pixels, RIGHT_LEG, type Pixel } from "./sprite.ts";
import "./Whipster.css";

interface Props {
  readonly cracks: number;
  readonly pose: PetPose;
  readonly alert: boolean;
}

const LEG_TOP = BODY.length;
const WALK = layers(BODY);
const HIP = layers(HIP_BODY);
const WINK = pixels(FACE_ROWS.wink, FACE_ROWS.top);
const LOVE = pixels(HEART, 2);

function Pixels({ cells }: { readonly cells: readonly Pixel[] }) {
  return cells.map(({ x, y, color }) => (
    <rect key={`${x}:${y}`} x={x} y={y} width="1.03" height="1.03" fill={color} />
  ));
}

export function Whipster({ cracks, pose, alert }: Props) {
  const classes = ["whipster", pose.facing, pose.moving ? "walking" : "", alert ? "alert" : ""];
  return (
    <svg className={classes.filter(Boolean).join(" ")} viewBox="0 0 40 36" aria-hidden="true">
      <g className="character">
        <path className="tail" d="M3 19h-2v-1h-2v-2h-1v-2" />
        <g className="leg-left">
          <Pixels cells={pixels(LEFT_LEG, LEG_TOP)} />
        </g>
        <g className="leg-right">
          <Pixels cells={pixels(RIGHT_LEG, LEG_TOP)} />
        </g>
        <Pixels cells={(pose.moving ? WALK : HIP).still} />
        <g className="hair-tips">
          <Pixels cells={(pose.moving ? WALK : HIP).hair} />
        </g>
        <g className="hem">
          <Pixels cells={(pose.moving ? WALK : HIP).hem} />
        </g>
        <g className="wink">
          <Pixels cells={WINK} />
          <g transform="translate(-4 0)">
            <g className="heart">
              <Pixels cells={LOVE} />
            </g>
          </g>
        </g>
        <g key={cracks} className={cracks > 0 ? "whip crack" : "whip"}>
          <g className="rest">
            <path className="arm" d="M11.5 13.5v5h1" />
            <path className="lash" d="M13 19v2h3v-2h-2" />
          </g>
          <g className="raised">
            <Pixels cells={pixels(FACE_ROWS.fierce, FACE_ROWS.top)} />
            <path className="arm" d="M11.5 13.5h2v-4h1" />
            <path className="lash" d="M15 9.5V3h3V0h5v2" />
          </g>
          <g className="strike">
            <Pixels cells={pixels(FACE_ROWS.fierce, FACE_ROWS.top)} />
            <path className="arm" d="M11.5 13.5h4.5" />
            <path className="lash" d="M16 13h4v-1h4v1h4" />
            <path className="spark" d="M30 8v3M30 15v3M32 13h3M32 10l1 -1M32 16l1 1" />
          </g>
        </g>
      </g>
      {alert && <path className="bang" d="M24 1v5M24 8v2" />}
    </svg>
  );
}
