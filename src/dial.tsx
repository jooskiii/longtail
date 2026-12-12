// The dial, in two styles: a prism fan with one ray per token (the main site), and
// three small bursts as three buttons (/bursts). It serves both jobs through a scheme:
// rug removal asks "How sure should we be?" (DEAD_SCHEME); dumping memecoins asks
// "What else should go?" (MEME_SCHEME). Rays are drawn from CoinGecko data already in
// hand; token names are untrusted metadata and only ever rendered as text (rule 3).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { DIAL_LABEL, selectedByDial, THRESHOLDS, TIER_ALWAYS, TIER_RULES, VERDICT_LABEL, type Dial, type Verdict } from "./classify";
import { InfoTip } from "./InfoTip";
import { ping } from "./sound";

export interface DialRow {
  mint: string;
  label: string;
  verdict: Verdict;
  reasons: string[];
  /** Memecoin evidence (src/memes.ts), for the memecoin dump's dial. */
  meme?: { meme: boolean; because: string } | null;
}

/** What the dial's positions mean for one job. */
export interface DialScheme {
  question: string;
  /** The positions it offers, in order. */
  stops: Dial[];
  /** Where a position sits on the fan, in degrees, when not at its usual stop. */
  angles?: Partial<Record<Dial, number>>;
  label: Record<Dial, string>;
  /** Does this position take this token? Each position takes everything the one before it does. */
  takes: (r: DialRow, d: Dial) => boolean;
  /** The rules behind a position, for its "i". */
  rules: (d: Dial) => ReactNode;
  /** What a ray's hover label says about its token. */
  describe: (r: DialRow) => { tag: string; why?: string };
  empty: string;
}

const dollars = (n: number) => `$${n.toLocaleString("en-GB")}`;

export const DEAD_SCHEME: DialScheme = {
  question: "How sure should we be?",
  stops: ["definitely", "probably", "maybe"],
  label: DIAL_LABEL,
  takes: (r, d) => selectedByDial(r.verdict, d),
  rules: (d) => `${TIER_RULES[d]} ${TIER_ALWAYS}`,
  describe: (r) => ({ tag: VERDICT_LABEL[r.verdict], why: r.reasons[0] }),
  empty: "Nothing is dead enough at this setting. Turn the dial to let more in.",
};

/** Is this an untagged memecoin: no memecoin data, but the autopsy finds it dead or dying? */
export const untaggedMeme = (r: DialRow) => !r.meme?.meme && selectedByDial(r.verdict, "maybe");

/**
 * The memecoin dump. Small memecoins often never get a category or launchpad record, so the
 * dial's second position also takes untagged tokens whose trading has died or is dying, as memecoins.
 */
export const MEME_SCHEME: DialScheme = {
  question: "Which memecoins?",
  stops: ["definitely", "maybe"],
  // Tagged memecoins sit two-thirds of the way round the fan (from -95° to -5°).
  angles: { definitely: -95 + (2 / 3) * 90 },
  label: { definitely: "Tagged memecoins", probably: "Tagged memecoins", maybe: "All memecoins" },
  takes: (r, d) => Boolean(r.meme?.meme) || (d === "maybe" && untaggedMeme(r)),
  rules: (d) =>
    d === "maybe"
      ? `The tagged memecoins, plus the ones CoinGecko never tagged: tokens with no memecoin data whose trading has died or is dying (under ${dollars(THRESHOLDS.unlikely.vol30)} traded in 30 days, or under ${dollars(THRESHOLDS.unlikely.fadedVol30)} and down to ${Math.round(THRESHOLDS.unlikely.peakShare * 100)}% or less of their busiest week in the last year). Small memecoins rarely get a category. Check the review: an untagged token could be something you'd keep.`
      : "Memecoins CoinGecko's data names: a category with \"meme\" in the name, GeckoTerminal's meme, animal or Pump.fun categories, or a token GeckoTerminal tracks as launched on a launchpad such as pump.fun. The ones still trading are sold for SOL.",
  describe: (r) => ({ tag: "Memecoin", why: r.meme?.meme ? r.meme.because : `Untagged, and its trading is dying: ${r.reasons[0] ?? ""}` }),
  empty: "No tagged memecoins here. Turn the dial to take the untagged ones too.",
};

interface DialProps {
  /** Every token that the loosest position would take, in review order. */
  rays: DialRow[];
  dial: Dial;
  setDial: (d: Dial) => void;
  counts: Record<Dial, number>;
  removed: Set<string>;
  disabled: boolean;
  scheme?: DialScheme;
}

const COLOURS = ["#82daff", "#f9e471", "#86d59c", "#fbb6ec", "#efbc6b", "#f8ac9e", "#cebeef"];
/** Ray i's colour, spread so neighbours differ; also its note in the hover-sound scale. */
const colourOf = (i: number) => (i * 3) % COLOURS.length;

// The fan opens from straight up (-95°) clockwise; each position has its own stop.
const START = -95;
const STOP: Record<Dial, number> = { definitely: -70, probably: -45, maybe: -5 };
const W = 520;
const H = 430;
const O = { x: 60, y: 400 };
const R = 330;

const rad = (a: number) => (a * Math.PI) / 180;
const at = (r: number, a: number) => ({ x: O.x + r * Math.cos(rad(a)), y: O.y + r * Math.sin(rad(a)) });
const f1 = (n: number) => n.toFixed(1);
function wedge(a0: number, a1: number, r = R) {
  const p = at(r, a0);
  const q = at(r, a1);
  return `M${O.x} ${O.y}L${f1(p.x)} ${f1(p.y)}L${f1(q.x)} ${f1(q.y)}Z`;
}
const easeInOutQuint = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);

/** Where a position sits on the fan for a scheme. */
const stopOf = (scheme: DialScheme, d: Dial) => scheme.angles?.[d] ?? STOP[d];

/** Each ray's [start, end] angle at a position; rays the position doesn't take fold into its edge. */
function layout(rays: DialRow[], dial: Dial, scheme: DialScheme): [number, number][] {
  const take = rays.map((r) => scheme.takes(r, dial));
  const n = take.filter(Boolean).length;
  const end = stopOf(scheme, dial);
  const step = n ? (end - START) / n : 0;
  const gap = Math.min(0.8, step * 0.18);
  let k = 0;
  return rays.map((_, i) => {
    if (!take[i]) return [end, end];
    const a0 = START + k++ * step;
    return [a0, a0 + step - gap];
  });
}

function nearestStop(angle: number, scheme: DialScheme): Dial {
  const off = (d: Dial) => Math.abs(stopOf(scheme, d) - angle);
  return scheme.stops.reduce((best, d) => (off(d) < off(best) ? d : best), scheme.stops[0]);
}

/** Arrow keys move between positions, as in any radio group. */
function arrowKeys(e: KeyboardEvent, dial: Dial, setDial: (d: Dial) => void, stops: Dial[]) {
  const i = stops.indexOf(dial);
  const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : null;
  if (next === null || next < 0 || next >= stops.length) return;
  e.preventDefault();
  setDial(stops[next]);
  e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
}

/** The rules behind one position, on an "i" beside it. */
function TierInfo({ d, scheme }: { d: Dial; scheme: DialScheme }) {
  return (
    <InfoTip label={`What ${scheme.label[d]} means`}>
      <span className="tip-title">{scheme.label[d]}</span>
      {scheme.rules(d)}
    </InfoTip>
  );
}

function Positions({ dial, setDial, counts, disabled, scheme = DEAD_SCHEME }: Omit<DialProps, "rays" | "removed">) {
  return (
    <div className="positions" role="radiogroup" aria-label={scheme.question}>
      {scheme.stops.map((d) => (
        <div key={d} className="pos-row">
          <button
            type="button"
            role="radio"
            aria-checked={dial === d}
            tabIndex={dial === d ? 0 : -1}
            className={`pos${dial === d ? " on" : ""}`}
            disabled={disabled}
            onClick={() => setDial(d)}
            onKeyDown={(e) => arrowKeys(e, dial, setDial, scheme.stops)}
          >
            <span>{scheme.label[d]}</span>
            <span>{counts[d]}</span>
          </button>
          <TierInfo d={d} scheme={scheme} />
        </div>
      ))}
    </div>
  );
}

/** One ray per token: turning the dial opens the fan and new rays join at its edge. */
export function FanDial(props: DialProps) {
  const { rays, dial, setDial, removed, disabled, scheme = DEAD_SCHEME } = props;
  const takes = scheme.takes;
  const paths = useRef<(SVGPathElement | null)[]>([]);
  const handle = useRef<SVGCircleElement | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const angles = useRef<[number, number][] | null>(null);
  const handleAngle = useRef(START);
  const shown = useRef<Dial | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const target = layout(rays, dial, scheme);
    const from = angles.current?.length === target.length ? angles.current : target.map((): [number, number] => [START, START]);
    const hFrom = handleAngle.current;
    const hTo = stopOf(scheme, dial);
    const draw = (a: [number, number][], h: number) => {
      a.forEach(([a0, a1], i) => paths.current[i]?.setAttribute("d", a1 - a0 < 0.05 ? "" : wedge(a0, a1)));
      const p = at(R + 12, h);
      handle.current?.setAttribute("cx", f1(p.x));
      handle.current?.setAttribute("cy", f1(p.y));
      angles.current = a;
      handleAngle.current = h;
    };
    // A sound for the turn: a quick run up through the new rays' notes, or two falling notes when it closes.
    if (shown.current && shown.current !== dial) {
      const before = rays.filter((r) => takes(r, shown.current!)).length;
      const after = rays.filter((r) => takes(r, dial)).length;
      if (after > before) {
        const fresh = Math.min(after - before, 10);
        for (let k = 0; k < fresh; k++) setTimeout(() => ping(colourOf(before + k), 0.09, 0.12), k * 45);
      } else if (after < before) {
        [4, 1].forEach((n, k) => setTimeout(() => ping(n, 0.09, 0.16), k * 90));
      }
    }
    shown.current = dial;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(target, hTo);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / 1000);
      const e = easeInOutQuint(t);
      draw(
        target.map(([b0, b1], i): [number, number] => [from[i][0] + (b0 - from[i][0]) * e, from[i][1] + (b1 - from[i][1]) * e]),
        hFrom + (hTo - hFrom) * e,
      );
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rays, dial, scheme]);

  const angleAt = (e: PointerEvent) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return (Math.atan2(p.y - O.y, p.x - O.x) * 180) / Math.PI;
  };
  const turnTo = (e: PointerEvent) => {
    const a = angleAt(e);
    if (a === null) return;
    const d = nearestStop(Math.max(START, Math.min(STOP.maybe, a)), scheme);
    if (d !== dial) setDial(d);
  };

  const taken = rays.filter((r) => takes(r, dial)).length;
  const hovered = hover !== null && angles.current ? angles.current[hover] : null;
  const tip = hovered ? at(R * 0.78, (hovered[0] + hovered[1]) / 2) : null;
  const row = hover !== null ? rays[hover] : null;

  return (
    <div className="fan-dial">
      <div className={`fan${disabled ? " off" : ""}`}>
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          aria-hidden="true"
          onPointerDown={(e) => {
            if (disabled) return;
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            turnTo(e);
          }}
          onPointerMove={(e) => dragging.current && turnTo(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <path
            d={`M${f1(at(R + 12, START).x)} ${f1(at(R + 12, START).y)}A${R + 12} ${R + 12} 0 0 1 ${f1(at(R + 12, STOP.maybe).x)} ${f1(at(R + 12, STOP.maybe).y)}`}
            className="track"
          />
          {scheme.stops.map((d) => {
            const end = at(R + 26, stopOf(scheme, d));
            const label = at(R + 36, stopOf(scheme, d));
            return (
              <g key={d}>
                <line x1={O.x} y1={O.y} x2={f1(end.x)} y2={f1(end.y)} className="track" />
                <text x={f1(label.x)} y={f1(label.y)} dx={d === "maybe" ? 2 : -10} dy={d === "maybe" ? 4 : -4} className="stop">
                  {scheme.label[d]}
                </text>
              </g>
            );
          })}
          {taken === 0 && <path d={`${wedge(START, stopOf(scheme, dial))}`} className="empty" />}
          {rays.map((r, i) => (
            <path
              key={r.mint}
              ref={(el) => {
                paths.current[i] = el;
              }}
              fill={COLOURS[colourOf(i)]}
              opacity={removed.has(r.mint) ? 0.18 : hover !== null && hover !== i ? 0.3 : 1}
              onPointerEnter={() => {
                setHover(i);
                ping(colourOf(i));
              }}
              onPointerLeave={() => setHover((h) => (h === i ? null : h))}
            />
          ))}
          <circle ref={handle} r="11" className="handle" />
          <circle cx={O.x} cy={O.y} r="9" className="hub" />
        </svg>
        {row && tip && (
          <div className="ray-label" style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / H) * 100}%` }}>
            <div>
              {row.label} · {scheme.describe(row).tag}
            </div>
            {scheme.describe(row).why && <div className="small">{scheme.describe(row).why}</div>}
            {removed.has(row.mint) && <div className="small">Unticked: it stays in your wallet.</div>}
          </div>
        )}
      </div>
      <div>
        <Positions {...props} />
        <p className="small">
          {taken === 0 ? scheme.empty : `One ray per token: ${taken} at this setting. Point at a ray to see which token it is.`}
        </p>
      </div>
    </div>
  );
}

/** Three buttons, each with its own small burst: the number of rays is the number of tokens it takes. */
export function BurstDial(props: DialProps) {
  const { rays, dial, setDial, counts, disabled, scheme = DEAD_SCHEME } = props;
  const bursts = useMemo(
    () =>
      scheme.stops.map((d) => {
        const n = counts[d];
        const step = n ? 90 / n : 0;
        const gap = Math.min(0.8, step * 0.18);
        return Array.from({ length: n }, (_, k) => wedge(START + k * step, START + k * step + step - gap, 300));
      }),
    [counts, scheme.stops],
  );
  void rays;
  return (
    <div className="bursts" role="radiogroup" aria-label={scheme.question}>
      {scheme.stops.map((d, i) => (
        <div key={d} className="burst-cell">
        <button
          type="button"
          role="radio"
          aria-checked={dial === d}
          tabIndex={dial === d ? 0 : -1}
          className={`burst${dial === d ? " on" : ""}`}
          disabled={disabled}
          onClick={() => setDial(d)}
          onKeyDown={(e) => arrowKeys(e, dial, setDial, scheme.stops)}
        >
          <svg viewBox="20 80 380 340" aria-hidden="true">
            {bursts[i].length === 0 ? (
              <path d={wedge(START, -5, 300)} className="empty" />
            ) : (
              bursts[i].map((p, k) => <path key={k} d={p} fill={COLOURS[colourOf(k)]} />)
            )}
            <circle cx={O.x} cy={O.y} r="12" className="hub" />
          </svg>
          <span className="burst-label">
            <span>{scheme.label[d]}</span>
            <span>{counts[d]}</span>
          </span>
        </button>
        <TierInfo d={d} scheme={scheme} />
        </div>
      ))}
    </div>
  );
}
