import type { GuestList, InviteFor, Person, Tree } from '../types';
import { ageOf, birthSortKey, compareByBirth } from './dates';
import { isNameless } from './fan';
import { memoRecent } from './lru';
import { nameScript } from './gujaratiNames';
import { tidyBlood } from './facts';
import { indexOf, parentsOf, partnerIn, partnersOf, shortName, shown } from './tree';

/*
 * The circle: the homes of everyone linked to one person, in rings around them by how
 * near they are. Two questions are asked of it - who is invited, and who can give blood.
 */

// ---------------------------------------------------------------------------
// Homes
// ---------------------------------------------------------------------------

export interface Home {
  /** The head's id, which the guest list knows the home by */
  id: string;
  head: Person;
  partner: Person | null;
  /** Everyone living there: the head, their partner, then the rest eldest first */
  members: Person[];
}

/** Older than this with no death recorded, someone has almost certainly died. */
const OLDEST = 105;

const living = (p: Person) => !p.deceased && !p.deathDate && !isNameless(p) && (ageOf(p) ?? 0) <= OLDEST;

function groupHomes(tree: Tree, joint: boolean): Map<string, Home> {
  const heads = new Map<string, string>();
  const { children, unions } = indexOf(tree);
  const spouseOf = (id: string) =>
    partnersOf(tree, id).find((x) => x.union.status !== 'divorced' && living(x.person))?.person ?? null;

  /** Whose home someone is counted in. */
  const headOf = (id: string): string => {
    const known = heads.get(id);
    if (known) return known;
    heads.set(id, id); // stops a tangled tree from going round for ever
    const p = tree.people[id];
    const spouse = spouseOf(id);
    let head = id;
    if (spouse) {
      const lead =
        p.gender === 'male' && spouse.gender !== 'male'
          ? p
          : spouse.gender === 'male' && p.gender !== 'male'
            ? spouse
            : [p, spouse].sort((a, b) => birthSortKey(a) - birthSortKey(b) || (a.id < b.id ? -1 : 1))[0];
      if (lead.id !== id) head = headOf(lead.id);
      else if (joint) {
        const parent = parentsOf(tree, id).find(living);
        if (parent) head = headOf(parent.id);
      }
    } else {
      const parent = parentsOf(tree, id).find(living);
      const ownFamily = Boolean(unions.get(id)?.length || children.get(id)?.length);
      if (parent && (!ownFamily || (joint && p.gender === 'male'))) head = headOf(parent.id);
      else if (!parent && !ownFamily && p.parentIds.length) {
        // Unmarried brothers and sisters whose parents have died stay together.
        const left = (children.get(p.parentIds[0]) ?? [])
          .map((c) => tree.people[c])
          .filter((c) => c && living(c) && !unions.get(c.id)?.length && !children.get(c.id)?.length)
          .sort(compareByBirth);
        if (left[0]) head = left[0].id;
      }
    }
    heads.set(id, head);
    return head;
  };

  const homes = new Map<string, Home>();
  for (const p of Object.values(tree.people)) {
    if (!living(p)) continue;
    const id = headOf(p.id);
    let home = homes.get(id);
    if (!home) homes.set(id, (home = { id, head: tree.people[id], partner: spouseOf(id), members: [] }));
    home.members.push(p);
  }
  const place = (h: Home, p: Person) => (p.id === h.id ? 0 : p.id === h.partner?.id ? 1 : 2);
  for (const h of homes.values()) h.members.sort((a, b) => place(h, a) - place(h, b) || compareByBirth(a, b));
  return homes;
}

const separateHomes = memoRecent((tree: Tree) => groupHomes(tree, false));
const jointHomes = memoRecent((tree: Tree) => groupHomes(tree, true));

/** "Bharatbhai & Jyotiben Prajapati", as an invitation is addressed. */
export function homeName(home: Home): string {
  const { head, partner } = home;
  const surname = shown(head.lastName);
  if (!partner) return [shortName(head), shown(head.firstName) ? surname : ''].filter(Boolean).join(' ');
  const and = nameScript().gujarati ? 'તથા' : '&';
  return `${shortName(head)} ${and} ${shortName(partner)} ${surname}`.trim();
}

// ---------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------

export interface RingHome extends Home {
  /** Steps from the person in the middle to the nearest one living there */
  ring: number;
  /** That nearest one: the relative the home is known through */
  kin: Person;
  /** The home one step in, on the way to the middle; null when that is the middle itself */
  via: string | null;
  /** Where round the circle it belongs, 0 to 1, so each branch of the family keeps together */
  at: number;
}

export interface Circle {
  centre: Person;
  /** The middle's own home */
  own: Home | null;
  homes: RingHome[];
  byId: Map<string, RingHome>;
  /** How many rings there are */
  rings: number;
  /** Steps to everyone linked to the middle */
  steps: Map<string, number>;
}

interface Walk {
  steps: Map<string, number>;
  from: Map<string, string>;
}

/**
 * Steps from someone to everyone linked to them: one to a parent, child, brother or
 * sister; none to a husband or wife, whose family is as near as one's own.
 */
function walk(tree: Tree, id: string): Walk {
  const { children, unions } = indexOf(tree);
  const steps = new Map<string, number>([[id, 0]]);
  const from = new Map<string, string>();
  let row = [id];
  for (let d = 0; row.length; d++) {
    const next: string[] = [];
    // `row` grows as it is read: partners are taken in at the same distance.
    for (let i = 0; i < row.length; i++) {
      const cur = row[i];
      if (steps.get(cur) !== d) continue;
      const visit = (other: string, cost: number) => {
        if (!tree.people[other] || (steps.get(other) ?? Infinity) <= d + cost) return;
        steps.set(other, d + cost);
        from.set(other, cur);
        (cost ? next : row).push(other);
      };
      for (const u of unions.get(cur) ?? []) visit(partnerIn(u, cur), u.status === 'divorced' ? 1 : 0);
      const parents = parentsOf(tree, cur).sort((a, b) => Number(b.gender === 'male') - Number(a.gender === 'male'));
      for (const p of parents) visit(p.id, 1);
      for (const p of parents) for (const s of children.get(p.id) ?? []) visit(s, 1);
      for (const c of children.get(cur) ?? []) visit(c, 1);
    }
    row = next;
  }
  return { steps, from };
}

export function circleOf(tree: Tree, centreId: string, joint: boolean): Circle {
  const homes = (joint ? jointHomes : separateHomes)(tree);
  const { steps, from } = walk(tree, centreId);
  const homeOf = new Map<string, string>();
  for (const h of homes.values()) for (const m of h.members) homeOf.set(m.id, h.id);
  const ownId = homeOf.get(centreId) ?? null;

  // Each home hangs from its nearest member.
  const list: RingHome[] = [];
  const hung = new Map<string, RingHome[]>();
  for (const h of homes.values()) {
    if (h.id === ownId) continue;
    let kin: Person | null = null;
    for (const m of h.members) {
      const s = steps.get(m.id);
      if (s !== undefined && (!kin || s < steps.get(kin.id)!)) kin = m;
    }
    if (!kin) continue;
    let via: string | null = null;
    for (let cur = from.get(kin.id); cur && cur !== centreId; cur = from.get(cur)) {
      const there = homeOf.get(cur);
      if (there && there !== h.id) {
        via = there === ownId ? null : there;
        break;
      }
    }
    // A married-in partner's family can be no steps away (a widow's own parents are one).
    const home: RingHome = { ...h, ring: Math.max(1, steps.get(kin.id)!), kin, via, at: 0 };
    list.push(home);
    hung.set(kin.id, [...(hung.get(kin.id) ?? []), home]);
  }

  // Round the circle in the order of the walk, so a branch and everything that hangs
  // from it - the living and those who linked them - share a stretch of it.
  const below = new Map<string, string[]>();
  for (const [id, f] of from) {
    const kids = below.get(f);
    if (kids) kids.push(id);
    else below.set(f, [id]);
  }
  let n = 0;
  const visit = (id: string): void => {
    const own = hung.get(id) ?? [];
    const kids = below.get(id) ?? [];
    const start = n;
    // A home sits over the middle of what hangs from it.
    for (const k of kids) visit(k);
    if (n === start) n += own.length;
    own.forEach((h, i) => (h.at = n === start ? start : start + ((i + 0.5) * (n - start)) / own.length));
  };
  visit(centreId);
  for (const h of list) h.at = n ? h.at / n : 0;

  return {
    centre: tree.people[centreId],
    own: ownId ? homes.get(ownId)! : null,
    homes: list,
    byId: new Map(list.map((h) => [h.id, h])),
    rings: list.reduce((m, h) => Math.max(m, h.ring), 0),
    steps,
  };
}

// ---------------------------------------------------------------------------
// Laying the rings out
// ---------------------------------------------------------------------------

/** The room one home takes on the map, name included. */
const SLOT_W = 106;
const SLOT_H = 60;
/** Kept clear either side of the top of every ring, for its label. */
const SPINE = 92;
const SAMPLES = 360;

export interface CircleLayout {
  /** Half the width and height of a ring of size 1 */
  a: number;
  b: number;
  /** Each ring's size, from the first */
  sizes: number[];
  /** How large the outermost ring is: over 1 when the map is bigger than the screen */
  extent: number;
  spots: Map<string, { x: number; y: number }>;
}

/** Room along a ring, measured in homes: where each slot falls, going clockwise from the top. */
function ringRoom(rx: number, ry: number): { total: number; angle: (slot: number) => number } {
  const start = Math.asin(Math.min(0.98, SPINE / rx));
  const step = (2 * Math.PI - 2 * start) / SAMPLES;
  const cum = [0];
  for (let i = 0; i < SAMPLES; i++) {
    const t = start + (i + 0.5) * step;
    const dx = Math.abs(rx * Math.cos(t)) * step;
    const dy = Math.abs(ry * Math.sin(t)) * step;
    // Two homes are clear of each other once they differ by a width or by a height.
    cum.push(cum[i] + Math.max(dx / SLOT_W, dy / SLOT_H));
  }
  return {
    total: cum[SAMPLES],
    angle: (slot) => {
      let lo = 0;
      let hi = SAMPLES;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= slot) lo = mid;
        else hi = mid;
      }
      return start + (lo + (slot - cum[lo]) / (cum[hi] - cum[lo] || 1)) * step;
    },
  };
}

/** Moves wanted places apart by at least `gap` with as little movement as possible, keeping their order. */
function spread(wanted: number[], gap: number, max: number): number[] {
  const blocks: { sum: number; n: number }[] = [];
  wanted.forEach((w, i) => {
    let block = { sum: w - i * gap, n: 1 };
    while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n > block.sum / block.n) {
      const last = blocks.pop()!;
      block = { sum: last.sum + block.sum, n: last.n + block.n };
    }
    blocks.push(block);
  });
  const top = max - (wanted.length - 1) * gap;
  const out: number[] = [];
  for (const { sum, n } of blocks)
    for (let k = 0; k < n; k++) out.push(Math.min(top, Math.max(0, sum / n)) + out.length * gap);
  return out;
}

/** Places every home on its ring, in a map shaped like the `width` x `height` it is shown in. */
export function layoutCircle(circle: Circle, width: number, height: number): CircleLayout {
  const b = Math.max(170, height / 2 - 44);
  // Names are wider than they are tall, so rings on an upright phone stay wider than the
  // screen rather than being drawn out long: the map is moved sideways there.
  const a = width > height * 1.1 ? Math.max(150, width / 2 - 62) : b * 1.45;
  const rows = Array.from({ length: circle.rings }, (_, i) =>
    circle.homes.filter((h) => h.ring === i + 1).sort((x, y) => x.at - y.at),
  );

  // Each ring is as small as its homes allow, and clear of the one inside it.
  const step = Math.max(SLOT_W / a, SLOT_H / b) * 1.04;
  const sizes: number[] = [];
  let size = 0;
  for (const row of rows) {
    size = Math.max(size + step, (SPINE * 1.25) / a);
    while (ringRoom(a * size, b * size).total < row.length * 1.04 + 0.2) size *= 1.04;
    sizes.push(size);
  }
  // Room to spare goes to every ring alike.
  const k = size > 0 && size < 1 ? 1 / size : 1;
  const spots = new Map<string, { x: number; y: number }>();
  rows.forEach((row, i) => {
    sizes[i] *= k;
    const rx = a * sizes[i];
    const ry = b * sizes[i];
    const room = ringRoom(rx, ry);
    const places = spread(row.map((h) => h.at * room.total), 1, room.total);
    row.forEach((h, j) => {
      const t = room.angle(places[j]);
      spots.set(h.id, { x: rx * Math.sin(t), y: -ry * Math.cos(t) });
    });
  });
  return { a, b, sizes, extent: Math.max(1, size * k), spots };
}

/** Where the edge of an invitation that reaches `reach` rings falls: half way to the next ring. */
export function edgeOf(layout: CircleLayout, reach: number): number {
  const { sizes } = layout;
  if (!sizes.length) return 0;
  const k = Math.min(Math.max(1, reach), sizes.length);
  const next = sizes[k] ?? sizes[k - 1] + (sizes[k - 1] - (sizes[k - 2] ?? 0)) * 0.8;
  return (sizes[k - 1] + next) / 2;
}

// ---------------------------------------------------------------------------
// The guest list
// ---------------------------------------------------------------------------

export const NO_GUESTS: GuestList = {
  name: '',
  centre: null,
  reach: 2,
  joint: false,
  added: [],
  skipped: [],
  given: [],
  only: {},
};

/** Whether a home is asked, with an invitation that reaches `reach` rings. */
export function isInvited(list: GuestList, home: RingHome, reach = list.reach): boolean {
  return home.ring <= reach ? !list.skipped.includes(home.id) : list.added.includes(home.id);
}

/** How many of a home are asked. */
export function askedOf(list: GuestList, home: Home): Person[] {
  const only: InviteFor = list.only[home.id] ?? 'all';
  if (only === 'all') return home.members;
  return only === 'couple' && home.partner ? [home.head, home.partner] : [home.head];
}

/** Asks a home, or stops asking it, whichever it isn't already. */
export function toggleInvite(list: GuestList, home: RingHome): GuestList {
  const without = (ids: string[]) => ids.filter((id) => id !== home.id);
  const asked = isInvited(list, home);
  return {
    ...list,
    skipped: asked && home.ring <= list.reach ? [...without(list.skipped), home.id] : without(list.skipped),
    added: !asked && home.ring > list.reach ? [...without(list.added), home.id] : without(list.added),
  };
}

const CHILD = 12;
export const isChild = (p: Person) => {
  const age = ageOf(p);
  return age !== null && age < CHILD;
};

// ---------------------------------------------------------------------------
// Blood
// ---------------------------------------------------------------------------

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/** Someone's blood group if it is one of the eight, else ''. */
export function bloodOf(p: Person): string {
  const group = tidyBlood(p.bloodGroup).replace('−', '-');
  return BLOOD_GROUPS.includes(group) ? group : '';
}

/** Whether red cells of one group can be given to someone of another. */
export function canGive(donor: string, patient: string): boolean {
  if (!donor || !patient) return false;
  if (donor.endsWith('+') && !patient.endsWith('+')) return false;
  return [...donor.slice(0, -1)].every((antigen) => antigen === 'O' || patient.includes(antigen));
}

/** The ages blood is usually taken at. Someone whose age isn't known is let through. */
export function donorAge(p: Person): boolean {
  const age = ageOf(p);
  return age === null ? true : age >= 18 && age <= 65;
}

export const isLiving = living;
