import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { select as d3select } from 'd3-selection';
import 'd3-transition';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom';
import { Check, ChevronDown, Droplet, GripHorizontal, Mail, Maximize, Minus, Plus } from 'lucide-react';
import type { Person } from '../types';
import { useFamily, useStore } from '../store';
import {
  NO_GUESTS,
  askedOf,
  bloodOf,
  canGive,
  circleOf,
  donorAge,
  edgeOf,
  homeName,
  isInvited,
  layoutCircle,
  toggleInvite,
  type Circle,
  type CircleLayout,
  type RingHome,
} from '../lib/circle';
import { hoverHome, useHoveredHome, useIsHovered } from '../lib/circleHover';
import { ageOf } from '../lib/dates';
import { relationName, selfLabel } from '../lib/naming';
import { shortName } from '../lib/tree';
import { Avatar } from './Avatar';
import { BloodPanel, CentrePicker, GuestPanel, findDonors, people, type ChangeGuests } from './CirclePanels';
import { useSlidingThumb } from './SlidingThumb';

/*
 * The circle: relatives' homes in rings around one person. Asked "who is invited?", an
 * edge is pulled out from the middle and every home inside it joins the guest list; asked
 * "who can give blood?", the homes of those whose blood suits light up, with the line of
 * family that leads to each of them.
 */

type Lens = 'invite' | 'blood';

const LENS_KEY = 'kindred.circle.lens';

function loadLens(): Lens {
  try {
    return localStorage.getItem(LENS_KEY) === 'blood' ? 'blood' : 'invite';
  } catch {
    return 'invite';
  }
}

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Spot {
  x: number;
  y: number;
}

/**
 * The line from a home in to the one it is linked through: straight in half way, then
 * round and in again. `r` is the size of the ring each is on, 0 for the middle.
 */
function threadPath(from: Spot, fromR: number, to: Spot, toR: number): string {
  const n = (p: Spot, k = 1) => `${(p.x * k).toFixed(1)} ${(p.y * k).toFixed(1)}`;
  if (!toR) return `M${n(from)}L0 0`;
  const mid = (fromR + toR) / 2;
  return `M${n(from)}C${n(from, mid / fromR)} ${n(to, mid / toR)} ${n(to)}`;
}

interface NodeProps {
  home: RingHome;
  x: number;
  y: number;
  /** 'in': asked, or a donor lives there. 'skipped': within reach but left out. */
  state: 'in' | 'out' | 'skipped';
  given: boolean;
  /** Who can give blood here, the best match first; null when that isn't the question */
  donors: Person[] | null;
  asked: number;
  label: string;
  onClick: (id: string) => void;
}

const HomeNode = memo(function HomeNode({ home, x, y, state, given, donors, asked, label, onClick }: NodeProps) {
  const lit = useIsHovered(home.id);
  const lead = donors?.[0] ?? home.head;
  let badge = null;
  if (donors) badge = donors.length > 0 && <span className="circle-badge is-drop">{bloodOf(lead)}</span>;
  else if (given)
    badge = (
      <span className="circle-badge is-tick">
        <Check size={11} strokeWidth={3.2} />
      </span>
    );
  else badge = <span className="circle-badge">{asked}</span>;
  return (
    <button
      type="button"
      className={`circle-home is-${state}${given ? ' is-given' : ''}${lit ? ' is-lit' : ''}`}
      style={{ left: x, top: y, '--ring': home.ring } as CSSProperties}
      aria-label={label}
      aria-pressed={donors ? undefined : state === 'in'}
      onClick={() => onClick(home.id)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && hoverHome(home.id)}
      onPointerLeave={() => hoverHome(null)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && hoverHome(home.id)}
      onBlur={() => hoverHome(null)}
    >
      <span className="circle-faces">
        <Avatar person={lead} size={32} />
        {!donors?.length && home.partner && <Avatar person={home.partner} size={24} />}
        {badge}
      </span>
      <span className="circle-name">
        {shortName(lead)}
        {donors && donors.length > 1 && <b> +{donors.length - 1}</b>}
      </span>
    </button>
  );
});

/** These homes and every one on the way in from them. */
function wayIn(circle: Circle, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ids)
    for (let cur: string | null = id; cur && !out.has(cur); cur = circle.byId.get(cur)?.via ?? null) out.add(cur);
  return out;
}

interface Thread {
  home: RingHome;
  d: string;
}

/** The line of family from the home pointed at in to the middle, over the rest. */
function LitThreads({ circle, threads }: { circle: Circle; threads: Thread[] }) {
  const id = useHoveredHome();
  if (!id || !circle.byId.has(id)) return null;
  const way = wayIn(circle, [id]);
  return threads.filter(({ home }) => way.has(home.id)).map(({ home, d }) => <path key={home.id} d={d} className="circle-thread is-lit" />);
}

interface HomeCardProps {
  circle: Circle;
  layout: CircleLayout;
  size: { w: number; h: number };
  world: RefObject<HTMLDivElement | null>;
  relation: (id: string) => string;
  /** The blood group asked for, or null when that isn't the question */
  need: string | null;
}

/** Who lives in the home pointed at, above or below it, whichever has the room. */
function HomeCard({ circle, layout, size, world, relation, need }: HomeCardProps) {
  const id = useHoveredHome();
  const home = id ? circle.byId.get(id) : undefined;
  if (!home || !world.current) return null;
  const m = new DOMMatrixReadOnly(world.current.style.transform);
  const spot = layout.spots.get(home.id)!;
  const x = m.e + spot.x * m.a;
  const y = m.f + spot.y * m.a;
  const below = y < size.h / 2;
  return (
    <div
      className="circle-card"
      style={{
        left: Math.min(size.w - 130, Math.max(130, x)),
        top: below ? y + 40 * m.a + 6 : y - 20 * m.a - 6,
        transform: `translate(-50%, ${below ? '0' : '-100%'})`,
      }}
    >
      <span className="circle-kin">{relation(home.kin.id)}</span>
      <strong>{homeName(home)}</strong>
      <ul>
        {home.members.slice(0, 8).map((p) => {
          const group = need === null ? '' : bloodOf(p);
          return (
            <li key={p.id}>
              {shortName(p)}
              {ageOf(p) !== null && <span>{ageOf(p)}</span>}
              {group && <b className={canGive(group, need!) && donorAge(p) ? 'is-suits' : undefined}>{group}</b>}
            </li>
          );
        })}
        {home.members.length > 8 && <li>+{home.members.length - 8}</li>}
      </ul>
    </div>
  );
}

export function CircleView() {
  const tree = useFamily();
  const list = useStore((s) => s.tree.guests ?? NO_GUESTS);
  const naming = useStore((s) => s.naming);
  const [lens, setLensState] = useState<Lens>(loadLens);
  /** Who needs blood, and the group asked for when it isn't the one written down for them */
  const [patient, setPatient] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  /** The ring the edge is over while it is being pulled */
  const [pulling, setPulling] = useState<number | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<SVGEllipseElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<ZoomBehavior<HTMLDivElement, unknown> | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useSlidingThumb(tabsRef, lens);

  const setLens = (next: Lens) => {
    try {
      localStorage.setItem(LENS_KEY, next);
    } catch {
      /* the choice just won't persist */
    }
    hoverHome(null);
    setLensState(next);
  };

  // ---- Who is shown ---------------------------------------------------------

  const fallback = tree.homeId && tree.people[tree.homeId] ? tree.homeId : Object.keys(tree.people)[0];
  const wanted = lens === 'invite' ? list.centre : patient;
  const centreId = wanted && tree.people[wanted] ? wanted : fallback;
  const joint = lens === 'invite' && list.joint;
  const circle = useMemo(() => circleOf(tree, centreId, joint), [tree, centreId, joint]);
  const { centre } = circle;
  const saved = Math.min(Math.max(1, list.reach), Math.max(1, circle.rings));
  const reach = pulling ?? saved;
  // The list follows just behind the map, so pulling the edge never waits for its rows.
  const listed = useDeferredValue(reach);

  const relationTo = useCallback(
    (from: string, id: string) =>
      id === tree.homeId ? selfLabel(naming) : id === from ? '' : (relationName(tree, from, id, naming)?.label ?? ''),
    [tree, naming],
  );
  const relation = useCallback((id: string) => relationTo(centreId, id), [relationTo, centreId]);

  /** The commonest relationships in each ring: "Uncle, Grandfather". */
  const titles = useMemo(() => {
    const counts = Array.from({ length: circle.rings }, () => new Map<string, number>());
    for (const h of circle.homes) {
      const label = relation(h.kin.id);
      if (label) counts[h.ring - 1].set(label, (counts[h.ring - 1].get(label) ?? 0) + 1);
    }
    return counts.map((m, i) => {
      const common = [...m].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([label]) => label);
      const first = common[0];
      if (!first) return `${i + 1} steps away`;
      // A second one only if it says something new: not "Uncle, Uncle's wife".
      const second = common.find(
        (label) => label.length <= 20 && label !== first && !label.toLowerCase().includes(first.toLowerCase()),
      );
      return second ? `${first}, ${second}` : first;
    });
  }, [circle, relation]);

  const homeOf = useMemo(() => {
    const out = new Map<string, string>();
    for (const h of circle.homes) for (const m of h.members) out.set(m.id, h.id);
    return out;
  }, [circle]);

  const need = picked ?? bloodOf(centre);
  const donors = useMemo(() => (lens === 'blood' ? findDonors(tree, circle, need) : null), [lens, tree, circle, need]);
  const donorsAt = useMemo(() => {
    if (!donors) return null;
    const out = new Map<string, Person[]>();
    for (const p of donors.linked) {
      const home = homeOf.get(p.id);
      if (!home) continue;
      const there = out.get(home);
      if (there) there.push(p);
      else out.set(home, [p]);
    }
    for (const there of out.values()) there.sort((a, b) => Number(bloodOf(b) === need) - Number(bloodOf(a) === need));
    return out;
  }, [donors, homeOf, need]);

  // ---- The map: size, pan and zoom ------------------------------------------

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const read = () =>
      setSize((s) =>
        s && s.w === stage.clientWidth && s.h === stage.clientHeight ? s : { w: stage.clientWidth, h: stage.clientHeight },
      );
    read();
    const ro = new ResizeObserver(read);
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo<CircleLayout | null>(
    () => (size && size.w && size.h ? layoutCircle(circle, size.w, size.h) : null),
    [circle, size],
  );

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const zoom = d3zoom<HTMLDivElement, unknown>()
      .scaleExtent([0.15, 3])
      .filter((e: Event) => !(e.target as Element).closest('.circle-knob, .circle-zoom') && !(e as MouseEvent).button)
      .on('zoom', (e) => {
        const { x, y, k } = e.transform;
        if (worldRef.current) worldRef.current.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
        // The card over a home is placed on the screen, not on the map.
        hoverHome(null);
      });
    zoomRef.current = zoom;
    d3select(stage).call(zoom).on('dblclick.zoom', null);
    return () => {
      hoverHome(null);
      d3select(stage).on('.zoom', null);
    };
  }, []);

  /** Shows every ring - or, as the map opens, at least the ones invited, at a size names can be read. */
  const fit = useCallback(
    (opening = false) => {
      const stage = stageRef.current;
      const zoom = zoomRef.current;
      if (!stage || !zoom || !layout || !size) return;
      let k = Math.min(1, size.w / 2 / (layout.a * layout.extent + 60), size.h / 2 / (layout.b * layout.extent + 44));
      if (opening) k = Math.max(k, Math.min(0.8, size.h / 2 / (layout.b * edgeOf(layout, saved) + 60)));
      const to = zoomIdentity.translate(size.w / 2, size.h / 2).scale(k);
      const sel = d3select(stage);
      if (!opening && !still()) sel.transition().duration(420).call(zoom.transform, to);
      else sel.call(zoom.transform, to);
    },
    [layout, size, saved],
  );
  // A new map is shown whole; changing the guest list leaves the view where it is.
  const mapKey = layout ? `${centreId}|${layout.a}|${layout.b}|${layout.extent.toFixed(3)}` : '';
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useLayoutEffect(() => {
    if (mapKey) fitRef.current(true);
  }, [mapKey]);

  const zoomBy = useCallback((factor: number) => {
    const stage = stageRef.current;
    if (stage && zoomRef.current) d3select(stage).transition().duration(still() ? 0 : 200).call(zoomRef.current.scaleBy, factor);
  }, []);

  // ---- The guest list ---------------------------------------------------------

  // From the list as it is when the change is made, not as it was last drawn.
  const changeList = useCallback<ChangeGuests>((change) => {
    const { tree: now, commit } = useStore.getState();
    const before = now.guests ?? NO_GUESTS;
    const guests = change(before);
    if (guests !== before) commit({ ...now, guests });
  }, []);
  const { rings } = circle;
  const setReach = useCallback(
    (next: number) =>
      changeList((now) => {
        const to = Math.min(rings, Math.max(1, next));
        return to === Math.min(rings, now.reach) ? now : { ...now, reach: to };
      }),
    [rings, changeList],
  );

  const onHome = useCallback(
    (id: string) => {
      const home = circle.byId.get(id);
      if (lens === 'invite' && home) changeList((now) => toggleInvite(now, home));
    },
    [lens, circle, changeList],
  );

  // The edge is moved on the two things drawn at it, so following the pointer restyles
  // only them, and only crossing a ring draws anything again.
  const moveEdge = (to: number) => {
    areaRef.current?.style.setProperty('--edge', String(to));
    knobRef.current?.style.setProperty('--edge', String(to));
  };
  const edge = layout ? edgeOf(layout, saved) : 0;
  const drawn = layout !== null;
  useLayoutEffect(() => {
    moveEdge(edge);
  }, [edge, lens, drawn]);

  const onPull = (e: ReactPointerEvent<HTMLElement>) => {
    const world = worldRef.current;
    if (!layout || !world || e.button) return;
    e.preventDefault();
    const knob = e.currentTarget;
    knob.focus({ preventScroll: true });
    knob.setPointerCapture(e.pointerId);
    let at = saved;
    const move = (ev: PointerEvent) => {
      const box = stageRef.current!.getBoundingClientRect();
      const m = new DOMMatrixReadOnly(world.style.transform);
      const r = Math.hypot((ev.clientX - box.left - m.e) / m.a / layout.a, (ev.clientY - box.top - m.f) / m.a / layout.b);
      const pulled = Math.min(edgeOf(layout, circle.rings), Math.max(layout.sizes[0] * 1.1, r));
      moveEdge(pulled);
      at = Math.max(1, layout.sizes.filter((s) => s <= pulled).length);
      setPulling(at);
    };
    const end = () => {
      knob.removeEventListener('pointermove', move);
      knob.removeEventListener('pointerup', end);
      knob.removeEventListener('pointercancel', end);
      setPulling(null);
      // Let go between rings, the edge settles half way between them.
      moveEdge(edgeOf(layout, at));
      setReach(at);
    };
    setPulling(saved);
    knob.addEventListener('pointermove', move);
    knob.addEventListener('pointerup', end);
    knob.addEventListener('pointercancel', end);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (useStore.getState().dialog || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'f') fit();
      else if (e.key === '+' || e.key === '=') zoomBy(1.35);
      else if (e.key === '-') zoomBy(1 / 1.35);
      else if (lens === 'invite' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        setReach(saved + (e.key === 'ArrowUp' ? 1 : -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fit, zoomBy, lens, saved, setReach]);

  // ---- Lines of family ----------------------------------------------------------

  const threads = useMemo<Thread[]>(
    () =>
      layout
        ? circle.homes.map((home) => {
            const via = home.via ? circle.byId.get(home.via) : undefined;
            const to = via ? layout.spots.get(via.id)! : { x: 0, y: 0 };
            return {
              home,
              d: threadPath(layout.spots.get(home.id)!, layout.sizes[home.ring - 1], to, via ? layout.sizes[via.ring - 1] : 0),
            };
          })
        : [],
    [circle, layout],
  );

  const bloodWay = useMemo(() => (donorsAt ? wayIn(circle, donorsAt.keys()) : null), [donorsAt, circle]);

  const guestCount = circle.homes.reduce((n, h) => n + (isInvited(list, h, reach) ? askedOf(list, h).length : 0), 0);

  return (
    <div className={`circle is-${lens}`}>
      <div className="circle-stage" ref={stageRef}>
        <div className={`circle-world${pulling !== null ? ' is-pulling' : ''}`} ref={worldRef}>
          {layout && (
            <>
              <svg className="circle-rings" aria-hidden="true" width="1" height="1">
                {lens === 'invite' && circle.rings > 0 && (
                  <ellipse ref={areaRef} className="circle-area" rx={layout.a} ry={layout.b} vectorEffect="non-scaling-stroke" />
                )}
                {layout.sizes.map((s, i) => (
                  <ellipse
                    key={i}
                    className={`circle-ring${lens === 'invite' && i < reach ? ' is-in' : ''}`}
                    rx={layout.a * s}
                    ry={layout.b * s}
                  />
                ))}
                {threads.map(({ home, d }) => (
                  <path
                    key={home.id}
                    d={d}
                    className={`circle-thread${lens === 'invite' && isInvited(list, home, reach) ? ' is-in' : ''}`}
                  />
                ))}
                {bloodWay && (
                  <g key={`${need}|${centreId}`}>
                    {threads
                      .filter(({ home }) => bloodWay.has(home.id))
                      .map(({ home, d }) => (
                        <path
                          key={home.id}
                          d={d}
                          pathLength={1}
                          className="circle-vein"
                          style={{ animationDelay: `${(circle.rings - home.ring) * 130}ms` }}
                        />
                      ))}
                  </g>
                )}
                <LitThreads circle={circle} threads={threads} />
              </svg>

              {circle.homes.map((h) => {
                const spot = layout.spots.get(h.id)!;
                const there = donorsAt ? (donorsAt.get(h.id) ?? NOBODY) : null;
                const invited = isInvited(list, h, reach);
                const state = there ? (there.length ? 'in' : 'out') : invited ? 'in' : h.ring <= reach ? 'skipped' : 'out';
                return (
                  <HomeNode
                    key={h.id}
                    home={h}
                    x={spot.x}
                    y={spot.y}
                    state={state}
                    given={!there && invited && list.given.includes(h.id)}
                    donors={there}
                    asked={askedOf(list, h).length}
                    label={`${homeName(h)}, ${relation(h.kin.id)}, ${people(h.members.length)}`}
                    onClick={onHome}
                  />
                );
              })}

              {layout.sizes.map((s, i) =>
                lens === 'invite' ? (
                  <button
                    key={i}
                    type="button"
                    className={`circle-label${i < reach ? ' is-in' : ''}`}
                    style={{ top: -layout.b * s }}
                    aria-label={`Invite as far as: ${titles[i]}`}
                    onClick={() => setReach(i + 1)}
                  >
                    {titles[i]}
                  </button>
                ) : (
                  <span key={i} className="circle-label" style={{ top: -layout.b * s }}>
                    {titles[i]}
                  </span>
                ),
              )}

              {lens === 'invite' && circle.rings > 0 && (
                <div
                  ref={knobRef}
                  className="circle-knob"
                  role="slider"
                  tabIndex={0}
                  aria-label="How far the invitation reaches"
                  aria-orientation="vertical"
                  aria-valuemin={1}
                  aria-valuemax={circle.rings}
                  aria-valuenow={reach}
                  aria-valuetext={`${titles[reach - 1]}, ${people(guestCount)}`}
                  style={{ '--b': `${-layout.b}px` } as CSSProperties}
                  onPointerDown={onPull}
                >
                  <GripHorizontal size={14} />
                  {guestCount}
                </div>
              )}

              <div className="circle-centre">
                <span className="circle-faces">
                  <Avatar person={centre} size={54} />
                  {lens === 'blood' && need && (
                    <span className="circle-badge is-drop" key={need}>
                      {need}
                    </span>
                  )}
                </span>
                <span className="circle-name">{shortName(centre)}</span>
              </div>
            </>
          )}
        </div>

        {layout && size && (
          <HomeCard circle={circle} layout={layout} size={size} world={worldRef} relation={relation} need={lens === 'blood' ? need : null} />
        )}

        <div className="view-foot circle-zoom">
          <div className="control-group">
            <button type="button" className="icon-btn" onClick={() => zoomBy(1 / 1.35)} aria-label="Zoom out" data-tip="Zoom out (−)">
              <Minus size={17} />
            </button>
            <button type="button" className="icon-btn" onClick={() => zoomBy(1.35)} aria-label="Zoom in" data-tip="Zoom in (+)">
              <Plus size={17} />
            </button>
            <button type="button" className="icon-btn" onClick={() => fit()} aria-label="Fit every ring" data-tip="Fit (F)">
              <Maximize size={16} />
            </button>
          </div>
        </div>
      </div>

      <div className="view-bar circle-bar">
        <div className="segmented cards-tabs" role="tablist" aria-label="Circle" ref={tabsRef}>
          <span className="seg-thumb" aria-hidden="true" />
          <button type="button" role="tab" aria-selected={lens === 'invite'} onClick={() => setLens('invite')}>
            <Mail size={14} /> Invite
          </button>
          <button type="button" role="tab" aria-selected={lens === 'blood'} onClick={() => setLens('blood')}>
            <Droplet size={14} /> Blood
          </button>
        </div>
        <span className="view-bar-sep" aria-hidden="true" />
        <CentrePicker
          tree={tree}
          centre={centre}
          tip={lens === 'invite' ? 'Whose function it is' : 'Who needs blood'}
          relation={(id) => relationTo(tree.homeId ?? id, id)}
          onPick={(id) => {
            if (lens === 'invite') changeList((now) => ({ ...now, centre: id === tree.homeId ? null : id }));
            else {
              setPatient(id);
              setPicked(null);
            }
          }}
        />
        {lens === 'invite' && (
          <>
            <span className="view-bar-sep" aria-hidden="true" />
            <span className="fan-lineage" data-tip="Married sons: homes of their own, or with their parents">
              <select
                aria-label="How homes are counted"
                value={list.joint ? 'joint' : 'separate'}
                onChange={(e) => {
                  const together = e.target.value === 'joint';
                  changeList((now) => ({ ...now, joint: together }));
                }}
              >
                <option value="separate">Separate</option>
                <option value="joint">Joint</option>
              </select>
              <ChevronDown size={15} />
            </span>
          </>
        )}
      </div>

      <aside className="circle-panel" aria-label={lens === 'invite' ? 'Guest list' : 'Who can give blood'}>
        {donors ? (
          <BloodPanel
            tree={tree}
            centre={centre}
            need={need}
            donors={donors}
            relation={relation}
            homeOf={homeOf}
            onNeed={setPicked}
          />
        ) : (
          <GuestPanel
            tree={tree}
            list={list}
            circle={circle}
            reach={listed}
            naming={naming}
            relation={relation}
            titles={titles}
            onChange={changeList}
          />
        )}
      </aside>
    </div>
  );
}

/** One empty list for every home without a donor, so those homes needn't be drawn again. */
const NOBODY: Person[] = [];
