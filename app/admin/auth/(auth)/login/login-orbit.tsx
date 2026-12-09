import type { ReactNode } from "react";
import { Banknote, Droplets, Fuel, Truck } from "lucide-react";

// Decorative orbit from the Calm UI login-02 block. The avatars are replaced
// by the tenant's own logo in the centre seal, so nothing here is made up.
const WIDTH = 704;
const HEIGHT = 696;
const CENTER_X = WIDTH / 2;
const CENTER_Y = HEIGHT / 2;
const RING_RADII = [140, 220, 300];

const MARKERS =
  "M467 278a6 6 0 1 0 12 0a6 6 0 1 0-12 0ZM155.5 458a6 6 0 1 0 12 0a6 6 0 1 0-12 0ZM346 48a6 6 0 1 0 12 0a6 6 0 1 0-12 0ZM346 648a6 6 0 1 0 12 0a6 6 0 1 0-12 0ZM349.5 482h5a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1-3.5 3.5h-5a3.5 3.5 0 0 1-3.5-3.5v-5a3.5 3.5 0 0 1 3.5-3.5ZM349.5 122h5a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1-3.5 3.5h-5a3.5 3.5 0 0 1-3.5-3.5v-5a3.5 3.5 0 0 1 3.5-3.5ZM609.5 192h5a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1-3.5 3.5h-5a3.5 3.5 0 0 1-3.5-3.5v-5a3.5 3.5 0 0 1 3.5-3.5ZM89.5 492h5a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1-3.5 3.5h-5a3.5 3.5 0 0 1-3.5-3.5v-5a3.5 3.5 0 0 1 3.5-3.5ZM229.61 271.8Q231 271 232.39 271.8L235.68 273.7Q237.06 274.5 237.06 276.1L237.06 279.9Q237.06 281.5 235.68 282.3L232.39 284.2Q231 285 229.61 284.2L226.32 282.3Q224.94 281.5 224.94 279.9L224.94 276.1Q224.94 274.5 226.32 273.7ZM541.11 451.8Q542.5 451 543.89 451.8L547.18 453.7Q548.56 454.5 548.56 456.1L548.56 459.9Q548.56 461.5 547.18 462.3L543.89 464.2Q542.5 465 541.11 464.2L537.82 462.3Q536.44 461.5 536.44 459.9L536.44 456.1Q536.44 454.5 537.82 453.7ZM610.36 491.8Q611.75 491 613.14 491.8L616.43 493.7Q617.81 494.5 617.81 496.1L617.81 499.9Q617.81 501.5 616.43 502.3L613.14 504.2Q611.75 505 610.36 504.2L607.07 502.3Q605.69 501.5 605.69 499.9L605.69 496.1Q605.69 494.5 607.07 493.7ZM90.86 191.8Q92.25 191 93.64 191.8L96.93 193.7Q98.31 194.5 98.31 196.1L98.31 199.9Q98.31 201.5 96.93 202.3L93.64 204.2Q92.25 205 90.86 204.2L87.57 202.3Q86.19 201.5 86.19 199.9L86.19 196.1Q86.19 194.5 87.57 193.7Z";

const ICONS = [Truck, Fuel, Droplets, Banknote];
// Centres of the twelve markers on the rings; each becomes an icon bubble.
const NODES: [number, number][] = [
  [352, 48], [473, 278], [612, 198], [612.75, 498], [352, 648], [161.5, 458],
  [92, 498], [92.25, 198], [352, 125], [231, 278], [543.5, 458], [352, 485],
];
const NODE_SIZE = 40;

const SEAL_EDGE =
  "M72 13A13 13 0 0 1 94.58 17.49A13 13 0 0 1 113.72 30.28A13 13 0 0 1 126.51 49.42A13 13 0 0 1 131 72A13 13 0 0 1 126.51 94.58A13 13 0 0 1 113.72 113.72A13 13 0 0 1 94.58 126.51A13 13 0 0 1 72 131A13 13 0 0 1 49.42 126.51A13 13 0 0 1 30.28 113.72A13 13 0 0 1 17.49 94.58A13 13 0 0 1 13 72A13 13 0 0 1 17.49 49.42A13 13 0 0 1 30.28 30.28A13 13 0 0 1 49.42 17.49A13 13 0 0 1 72 13Z";

const SEAL_DOTS = [
  [83.41, 14.62], [104.5, 23.36], [120.64, 39.5], [129.38, 60.59],
  [129.38, 83.41], [120.64, 104.5], [104.5, 120.64], [83.41, 129.38],
  [60.59, 129.38], [39.5, 120.64], [23.36, 104.5], [14.62, 83.41],
  [14.62, 60.59], [23.36, 39.5], [39.5, 23.36], [60.59, 14.62],
];

export function LoginOrbit({ center }: { center?: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className="relative aspect-704/696 w-[min(68cqw,calc(68cqh*704/696))] shrink-0"
    >
      <div className="absolute inset-0 [animation:spin_90s_linear_infinite] motion-reduce:[animation:none]">
      <svg
        aria-hidden="true"
        className="absolute inset-0 size-full"
        fill="none"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        xmlns="http://www.w3.org/2000/svg"
      >
        {RING_RADII.map((radius) => (
          <circle
            className="stroke-muted-foreground/32"
            cx={CENTER_X}
            cy={CENTER_Y}
            key={radius}
            r={radius}
            strokeDasharray="6 6"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path className="fill-background" d={MARKERS} />
        <path
          className="stroke-muted-foreground/50"
          d={MARKERS}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <g transform={`translate(${CENTER_X - 72} ${CENTER_Y - 72})`}>
          <path className="fill-background stroke-muted-foreground/50" d={SEAL_EDGE} strokeWidth="1.5" />
          <g className="fill-muted-foreground/30">
            {SEAL_DOTS.map(([cx, cy]) => (
              <circle cx={cx} cy={cy} key={`${cx}-${cy}`} r="1.6" />
            ))}
          </g>
        </g>
      </svg>
      {NODES.map(([x, y], i) => {
        const Icon = ICONS[i % ICONS.length];
        return (
          <div
            key={`${x}-${y}`}
            className="absolute flex items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm ring-1 ring-foreground/10"
            style={{
              left: `${((x - NODE_SIZE / 2) / WIDTH) * 100}%`,
              top: `${((y - NODE_SIZE / 2) / HEIGHT) * 100}%`,
              width: `${(NODE_SIZE / WIDTH) * 100}%`,
              aspectRatio: "1",
            }}
          >
            <span className="flex size-1/2 [animation:spin_90s_linear_infinite_reverse] motion-reduce:[animation:none]">
              <Icon className="size-full" strokeWidth={1.75} />
            </span>
          </div>
        );
      })}
      </div>
      {center ? (
        <div
          className="absolute flex items-center justify-center overflow-hidden rounded-full"
          style={{
            left: `${((CENTER_X - 44) / WIDTH) * 100}%`,
            top: `${((CENTER_Y - 44) / HEIGHT) * 100}%`,
            width: `${(88 / WIDTH) * 100}%`,
            aspectRatio: "1",
          }}
        >
          {center}
        </div>
      ) : null}
    </div>
  );
}
