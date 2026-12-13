import type { GuestList, Person, PersonInput, Tree, Union, UnionStatus } from '../types';
import type { CropView } from './crop';
import { isOriginalId } from './photoStore';
import { firstLetter, nameScript, toGujarati, type Spellings } from './gujaratiNames';
import { adoptPatronymics, middleNameOf } from './names';
import { splitFacts } from './facts';
import { memoRecent } from './lru';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** Whether anyone is in the tree - without listing all of them, as this is asked on every state change. */
export function hasPeople(tree: Tree): boolean {
  for (const _ in tree.people) return true;
  return false;
}

export function emptyTree(): Tree {
  return { version: 1, name: 'My Family', people: {}, unions: [], homeId: null };
}

export function blankInput(partial: Partial<PersonInput> = {}): PersonInput {
  return {
    firstName: '',
    middleName: '',
    lastName: '',
    birthName: '',
    gender: 'other',
    birthDate: '',
    deathDate: '',
    deceased: false,
    birthPlace: '',
    photo: '',
    photoOriginal: '',
    photoCrop: null,
    bloodGroup: '',
    occupation: '',
    education: '',
    notes: '',
    ...partial,
  };
}

/**
 * Names are shown in the script chosen (see gujaratiNames.ts): "Bharatbhai Mojidra", or
 * ભરતભાઈ મોજીદ્રા in Gujarati. They are always stored in English letters.
 */
/** A name, or part of one, in the script names are shown in: "Mojidra" or મોજીદ્રા. */
export function shown(text: string): string {
  const script = nameScript();
  return script.gujarati ? toGujarati(text, script.spellings) : text.trim();
}

const unknown = () => (nameScript().gujarati ? 'અજ્ઞાત' : 'Unknown');

export function displayName(p: Person | undefined): string {
  if (!p) return unknown();
  return `${shown(p.firstName)} ${shown(p.lastName)}`.trim() || unknown();
}

export function shortName(p: Person | undefined): string {
  if (!p) return unknown();
  return shown(p.firstName) || shown(p.lastName) || unknown();
}

/** Someone's given name as shown: "Ramjibhai", or રામજીભાઈ. */
export function givenName(p: Person): string {
  return shown(p.firstName);
}

/**
 * The whole name as it is written out: given name, father's (a wife: husband's) name and
 * surname - "Prit Bharatbhai Prajapati", worked out from the tree (see names.ts).
 */
export function fullName(tree: Tree, p: Person | undefined): string {
  if (!p) return unknown();
  return [shown(p.firstName), shown(middleNameOf(tree, p)), shown(p.lastName)].filter(Boolean).join(' ') || unknown();
}

/** The whole name in English letters - for files other programs read. */
export function latinName(tree: Tree, p: Person | undefined): string {
  if (!p) return 'Unknown';
  return [p.firstName, middleNameOf(tree, p), p.lastName].map((s) => s.trim()).filter(Boolean).join(' ') || 'Unknown';
}

/** The whole name in Gujarati script, whichever script is being shown. */
export function gujaratiName(tree: Tree, p: Person, spellings?: Spellings): string {
  return [p.firstName, middleNameOf(tree, p), p.lastName]
    .map((s) => toGujarati(s, spellings))
    .filter(Boolean)
    .join(' ');
}

/** The surname someone was born with - what their parents and siblings most likely share. */
export function familyName(p: Person | undefined): string {
  if (!p) return '';
  return p.birthName.trim() || p.lastName.trim();
}

/** A stand-in created so siblings could be linked: nothing is known about them yet. */
export function isPlaceholder(p: Person | undefined): boolean {
  if (!p) return false;
  return !(p.firstName || p.middleName || p.lastName || p.birthName || p.birthDate || p.deathDate || p.birthPlace || p.photo || p.notes || p.bloodGroup || p.occupation || p.education);
}

export function initials(p: Pick<Person, 'firstName' | 'lastName'>): string {
  if (nameScript().gujarati) {
    const gu = firstLetter(shown(p.firstName)) + firstLetter(shown(p.lastName));
    if (gu) return gu;
  }
  const a = p.firstName.trim()[0] ?? '';
  const b = p.lastName.trim()[0] ?? '';
  return (a + b).toUpperCase() || '?';
}

// ---------------------------------------------------------------------------
// Index (memoised per tree object, trees are immutable)
// ---------------------------------------------------------------------------

export interface TreeIndex {
  children: Map<string, string[]>;
  unions: Map<string, Union[]>;
}

/** Who each person's children and partnerships are - for the last few trees looked at. */
export const indexOf: (tree: Tree) => TreeIndex = memoRecent((tree: Tree): TreeIndex => {
  const children = new Map<string, string[]>();
  const unions = new Map<string, Union[]>();
  for (const p of Object.values(tree.people)) {
    for (const pid of p.parentIds) {
      if (!children.has(pid)) children.set(pid, []);
      children.get(pid)!.push(p.id);
    }
  }
  for (const u of tree.unions) {
    for (const id of [u.a, u.b]) {
      if (!unions.has(id)) unions.set(id, []);
      unions.get(id)!.push(u);
    }
  }
  return { children, unions };
}, 6);

export function parentsOf(tree: Tree, id: string): Person[] {
  const p = tree.people[id];
  if (!p) return [];
  return p.parentIds.map((pid) => tree.people[pid]).filter(Boolean);
}

export function childrenOf(tree: Tree, id: string): Person[] {
  return (indexOf(tree).children.get(id) ?? []).map((cid) => tree.people[cid]).filter(Boolean);
}

export function unionsOf(tree: Tree, id: string): Union[] {
  return indexOf(tree).unions.get(id) ?? [];
}

export function partnerIn(u: Union, id: string): string {
  return u.a === id ? u.b : u.a;
}

export function partnersOf(tree: Tree, id: string): { person: Person; union: Union }[] {
  return unionsOf(tree, id)
    .map((union) => ({ person: tree.people[partnerIn(union, id)], union }))
    .filter((x) => x.person);
}

export function findUnion(tree: Tree, a: string, b: string): Union | undefined {
  return unionsOf(tree, a).find((u) => partnerIn(u, a) === b);
}

export function siblingsOf(tree: Tree, id: string): Person[] {
  const p = tree.people[id];
  if (!p) return [];
  const seen = new Set<string>();
  const out: Person[] = [];
  for (const pid of p.parentIds) {
    for (const c of childrenOf(tree, pid)) {
      if (c.id !== id && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
  }
  return out;
}

export function sharedChildren(tree: Tree, a: string, b: string): Person[] {
  return childrenOf(tree, a).filter((c) => c.parentIds.includes(b));
}

export function ancestorIds(tree: Tree, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [...(tree.people[id]?.parentIds ?? [])];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur) || !tree.people[cur]) continue;
    out.add(cur);
    stack.push(...tree.people[cur].parentIds);
  }
  return out;
}

export function descendantIds(tree: Tree, id: string): Set<string> {
  const idx = indexOf(tree);
  const out = new Set<string>();
  const stack = [...(idx.children.get(id) ?? [])];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(idx.children.get(cur) ?? []));
  }
  return out;
}

/**
 * Everyone related to someone by blood: their ancestors, and every descendant of those
 * ancestors (aunts, uncles, cousins…) and of themselves. No partners.
 */
export function bloodRelatives(tree: Tree, id: string): Set<string> {
  const out = new Set<string>();
  if (!tree.people[id]) return out;
  const children = indexOf(tree).children;
  // Keep the original ancestor/depth-first order: sides use it to break ties
  // between families. Already visited descendants never need walking again.
  for (const root of [id, ...ancestorIds(tree, id)]) {
    out.add(root);
    const stack = [...(children.get(root) ?? [])];
    while (stack.length) {
      const child = stack.pop()!;
      if (out.has(child)) continue;
      out.add(child);
      stack.push(...(children.get(child) ?? []));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mutations (all return a new tree)
// ---------------------------------------------------------------------------

function putPerson(tree: Tree, p: Person): Tree {
  return { ...tree, people: { ...tree.people, [p.id]: p } };
}

export function createPerson(tree: Tree, input: PersonInput): { tree: Tree; id: string } {
  const id = uid();
  const person: Person = { ...input, id, parentIds: [] };
  let next = putPerson(tree, person);
  // The very first person added is assumed to be "me".
  if (!next.homeId && Object.keys(tree.people).length === 0) next = { ...next, homeId: id };
  return { tree: next, id };
}

export function updatePerson(tree: Tree, id: string, input: Partial<PersonInput>): Tree {
  const cur = tree.people[id];
  if (!cur) return tree;
  return putPerson(tree, { ...cur, ...input });
}

export function ensureUnion(tree: Tree, a: string, b: string, status: UnionStatus = 'married'): Tree {
  if (a === b || findUnion(tree, a, b)) return tree;
  return { ...tree, unions: [...tree.unions, { id: uid(), a, b, status }] };
}

function setParents(tree: Tree, childId: string, parentIds: string[]): Tree {
  const child = tree.people[childId];
  const ids = [...new Set(parentIds)].filter((id) => tree.people[id] && id !== childId).slice(0, 2);
  let next = putPerson(tree, { ...child, parentIds: ids });
  if (ids.length === 2) next = ensureUnion(next, ids[0], ids[1]);
  return next;
}

/**
 * Links a parent. `alsoChildIds` are siblings who should gain the same parent - without
 * that, giving one of two single-parent siblings a second parent splits them apart.
 */
export function linkParent(tree: Tree, childId: string, parentId: string, alsoChildIds: string[] = []): Tree {
  let next = tree;
  for (const id of [childId, ...alsoChildIds]) {
    const child = next.people[id];
    if (!child || child.parentIds.length >= 2 || child.parentIds.includes(parentId)) continue;
    // Never make someone a parent of themselves or of their own ancestor.
    if (id === parentId || descendantIds(next, id).has(parentId)) continue;
    next = setParents(next, id, [...child.parentIds, parentId]);
  }
  return next;
}

/**
 * Siblings who share this person's only parent and have no second parent either -
 * the people a newly added second parent most likely belongs to as well.
 */
export function singleParentSiblings(tree: Tree, id: string): Person[] {
  const person = tree.people[id];
  if (!person || person.parentIds.length !== 1) return [];
  return childrenOf(tree, person.parentIds[0]).filter((c) => c.id !== id && c.parentIds.length === 1);
}

/**
 * Shortest chain of people connecting two relatives, through parent/child links and
 * couples. Blood links are tried first so ties prefer them. Null when unconnected.
 */
export function pathBetween(tree: Tree, fromId: string, toId: string): string[] | null {
  if (!tree.people[fromId] || !tree.people[toId]) return null;
  if (fromId === toId) return [fromId];
  const idx = indexOf(tree);
  const cameFrom = new Map<string, string | null>([[fromId, null]]);
  let frontier = [fromId];
  while (frontier.length && !cameFrom.has(toId)) {
    const next: string[] = [];
    for (const cur of frontier) {
      const neighbours = [
        ...tree.people[cur].parentIds,
        ...(idx.children.get(cur) ?? []),
        ...(idx.unions.get(cur) ?? []).map((u) => partnerIn(u, cur)),
      ];
      for (const n of neighbours) {
        if (cameFrom.has(n) || !tree.people[n]) continue;
        cameFrom.set(n, cur);
        next.push(n);
      }
    }
    frontier = next;
  }
  if (!cameFrom.has(toId)) return null;
  const path: string[] = [];
  for (let cur: string | null = toId; cur; cur = cameFrom.get(cur) ?? null) path.push(cur);
  return path.reverse();
}

export function linkPartner(tree: Tree, a: string, b: string, status: UnionStatus): Tree {
  return ensureUnion(tree, a, b, status);
}

/**
 * A wife takes her husband's surname when they marry; the one she had is kept as her
 * surname at birth (unless she has one already, from before an earlier marriage).
 * Returns the wife's id when her name changed.
 */
export function takeHusbandsName(tree: Tree, a: string, b: string): { tree: Tree; wifeId: string | null } {
  const pa = tree.people[a];
  const pb = tree.people[b];
  if (!pa || !pb) return { tree, wifeId: null };
  const [husband, wife] =
    pa.gender === 'male' && pb.gender === 'female' ? [pa, pb] : pb.gender === 'male' && pa.gender === 'female' ? [pb, pa] : [];
  const surname = husband?.lastName.trim();
  if (!husband || !wife || !surname || wife.lastName.trim().toLowerCase() === surname.toLowerCase()) {
    return { tree, wifeId: null };
  }
  const was = wife.lastName.trim();
  const birthName = wife.birthName.trim() || was;
  return {
    tree: updatePerson(tree, wife.id, {
      lastName: surname,
      birthName: birthName.toLowerCase() === surname.toLowerCase() ? '' : birthName,
    }),
    wifeId: wife.id,
  };
}

/** Whether a woman's surname is one she married into: she has a surname at birth, or no parents in the tree. */
export function hasMarriedName(p: Person): boolean {
  return Boolean(p.birthName.trim()) || p.parentIds.length === 0;
}

export function linkChild(tree: Tree, parentId: string, otherParentId: string | null, childId: string): Tree {
  const child = tree.people[childId];
  if (!child) return tree;
  const ids = [...child.parentIds];
  for (const pid of [parentId, otherParentId]) {
    if (pid && !ids.includes(pid) && ids.length < 2) ids.push(pid);
  }
  return setParents(tree, childId, ids);
}

/**
 * Siblings are connected through shared parents. If neither person has parents yet,
 * two placeholder parents are created so the link can exist.
 */
export function linkSibling(tree: Tree, personId: string, siblingId: string): { tree: Tree; placeholders: boolean } {
  const person = tree.people[personId];
  const sibling = tree.people[siblingId];
  if (!person || !sibling) return { tree, placeholders: false };
  if (person.parentIds.length > 0 && sibling.parentIds.length === 0) {
    return { tree: setParents(tree, siblingId, person.parentIds), placeholders: false };
  }
  if (person.parentIds.length === 0 && sibling.parentIds.length > 0) {
    return { tree: setParents(tree, personId, sibling.parentIds), placeholders: false };
  }
  if (person.parentIds.length === 0 && sibling.parentIds.length === 0) {
    const father = createPerson(tree, blankInput({ gender: 'male' }));
    const mother = createPerson(father.tree, blankInput({ gender: 'female' }));
    let next = mother.tree;
    next = setParents(next, personId, [father.id, mother.id]);
    next = setParents(next, siblingId, [father.id, mother.id]);
    return { tree: next, placeholders: true };
  }
  return { tree, placeholders: false };
}

export function unlinkParent(tree: Tree, childId: string, parentId: string): Tree {
  const child = tree.people[childId];
  if (!child) return tree;
  return putPerson(tree, { ...child, parentIds: child.parentIds.filter((id) => id !== parentId) });
}

export function setUnionStatus(tree: Tree, unionId: string, status: UnionStatus): Tree {
  return { ...tree, unions: tree.unions.map((u) => (u.id === unionId ? { ...u, status } : u)) };
}

export function removeUnion(tree: Tree, unionId: string): Tree {
  const u = tree.unions.find((x) => x.id === unionId);
  if (!u || sharedChildren(tree, u.a, u.b).length > 0) return tree;
  return { ...tree, unions: tree.unions.filter((x) => x.id !== unionId) };
}

export function deletePerson(tree: Tree, id: string): Tree {
  if (!tree.people[id]) return tree;
  const people: Record<string, Person> = {};
  for (const p of Object.values(tree.people)) {
    if (p.id === id) continue;
    people[p.id] = p.parentIds.includes(id) ? { ...p, parentIds: p.parentIds.filter((x) => x !== id) } : p;
  }
  return {
    ...tree,
    people,
    unions: tree.unions.filter((u) => u.a !== id && u.b !== id),
    homeId: tree.homeId === id ? null : tree.homeId,
  };
}

// ---------------------------------------------------------------------------
// Candidates for "link someone already in the tree"
// ---------------------------------------------------------------------------

export function parentCandidates(tree: Tree, childId: string): Person[] {
  const child = tree.people[childId];
  if (!child || child.parentIds.length >= 2) return [];
  const blocked = descendantIds(tree, childId);
  const partners = new Set(partnersOf(tree, childId).map((x) => x.person.id));
  return Object.values(tree.people).filter(
    (p) => p.id !== childId && !blocked.has(p.id) && !child.parentIds.includes(p.id) && !partners.has(p.id),
  );
}

export function partnerCandidates(tree: Tree, id: string): Person[] {
  const blocked = new Set([...ancestorIds(tree, id), ...descendantIds(tree, id)]);
  const partners = new Set(partnersOf(tree, id).map((x) => x.person.id));
  return Object.values(tree.people).filter((p) => p.id !== id && !blocked.has(p.id) && !partners.has(p.id));
}

export function childCandidates(tree: Tree, parentId: string): Person[] {
  const blocked = ancestorIds(tree, parentId);
  const partners = new Set(partnersOf(tree, parentId).map((x) => x.person.id));
  return Object.values(tree.people).filter(
    (p) =>
      p.id !== parentId &&
      !blocked.has(p.id) &&
      !partners.has(p.id) &&
      p.parentIds.length < 2 &&
      !p.parentIds.includes(parentId),
  );
}

export function siblingCandidates(tree: Tree, id: string): Person[] {
  const person = tree.people[id];
  if (!person) return [];
  const blocked = new Set([...ancestorIds(tree, id), ...descendantIds(tree, id)]);
  const partners = new Set(partnersOf(tree, id).map((x) => x.person.id));
  const siblings = new Set(siblingsOf(tree, id).map((s) => s.id));
  return Object.values(tree.people).filter(
    (p) =>
      p.id !== id &&
      !blocked.has(p.id) &&
      !partners.has(p.id) &&
      !siblings.has(p.id) &&
      (p.parentIds.length === 0 || person.parentIds.length === 0),
  );
}

// ---------------------------------------------------------------------------
// Import / validation
// ---------------------------------------------------------------------------

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function cropOf(v: unknown): CropView | null {
  if (!v || typeof v !== 'object') return null;
  const { cx, cy, zoom } = v as Record<string, unknown>;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  return ok(cx) && ok(cy) && ok(zoom) && zoom >= 1 ? { cx, cy, zoom } : null;
}

/** A tree's own Gujarati spellings, keeping only well-formed ones. */
function spellingsOf(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && /[઀-૿]/.test(value) && key.trim()) out[key.trim().toLowerCase()] = value.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

/** A saved guest list, with anyone no longer in the tree left out. */
function guestsOf(raw: unknown, people: Record<string, Person>): GuestList | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const g = raw as Record<string, unknown>;
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === 'string' && Boolean(people[id])))] : [];
  const only: GuestList['only'] = {};
  if (g.only && typeof g.only === 'object')
    for (const [id, v] of Object.entries(g.only)) if (people[id] && (v === 'couple' || v === 'one')) only[id] = v;
  return {
    name: str(g.name),
    centre: typeof g.centre === 'string' && people[g.centre] ? g.centre : null,
    reach: typeof g.reach === 'number' && Number.isFinite(g.reach) ? Math.max(1, Math.round(g.reach)) : 2,
    joint: g.joint === true,
    added: ids(g.added),
    skipped: ids(g.skipped),
    given: ids(g.given),
    only,
  };
}

/** Accepts anything parsed from JSON and returns a well-formed tree, or throws. */
export function sanitizeTree(raw: unknown): Tree {
  if (!raw || typeof raw !== 'object') throw new Error('Not a family tree file');
  const src = raw as Record<string, unknown>;
  if (!src.people || typeof src.people !== 'object') throw new Error('Not a family tree file');

  const people: Record<string, Person> = {};
  for (const [id, value] of Object.entries(src.people as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const gender = v.gender === 'male' || v.gender === 'female' ? v.gender : 'other';
    const photo = str(v.photo);
    const hasPhoto = photo.startsWith('data:image/');
    people[id] = {
      id,
      firstName: str(v.firstName),
      middleName: str(v.middleName),
      lastName: str(v.lastName),
      birthName: str(v.birthName),
      gender,
      birthDate: str(v.birthDate),
      deathDate: str(v.deathDate),
      deceased: Boolean(v.deceased) || Boolean(str(v.deathDate)),
      birthPlace: str(v.birthPlace),
      photo: hasPhoto ? photo : '',
      photoOriginal: hasPhoto && isOriginalId(v.photoOriginal) ? v.photoOriginal : '',
      photoCrop: hasPhoto ? cropOf(v.photoCrop) : null,
      // Trees from before these had fields of their own kept them as "blood_group: O+"
      // lines in the notes: they're moved out of the notes into the fields.
      ...splitFacts(str(v.notes), { bloodGroup: str(v.bloodGroup), occupation: str(v.occupation), education: str(v.education) }),
      parentIds: Array.isArray(v.parentIds) ? v.parentIds.filter((x): x is string => typeof x === 'string') : [],
    };
  }
  for (const p of Object.values(people)) {
    p.parentIds = [...new Set(p.parentIds)].filter((pid) => people[pid] && pid !== p.id).slice(0, 2);
  }
  // Break any ancestry cycles a hand-edited file might contain.
  const state = new Map<string, number>();
  for (const id of Object.keys(people)) {
    if (state.has(id)) continue;
    const stack: { id: string; next: number }[] = [{ id, next: 0 }];
    state.set(id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const p = people[top.id];
      if (top.next >= p.parentIds.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const parent = p.parentIds[top.next++];
      if (state.get(parent) === 1) p.parentIds = [];
      else if (!state.has(parent)) {
        state.set(parent, 1);
        stack.push({ id: parent, next: 0 });
      }
    }
  }

  const unions: Union[] = [];
  const pairSeen = new Set<string>();
  if (Array.isArray(src.unions)) {
    for (const value of src.unions) {
      if (!value || typeof value !== 'object') continue;
      const u = value as Record<string, unknown>;
      const a = str(u.a);
      const b = str(u.b);
      if (!people[a] || !people[b] || a === b) continue;
      const key = [a, b].sort().join('|');
      if (pairSeen.has(key)) continue;
      pairSeen.add(key);
      const status: UnionStatus = u.status === 'divorced' || u.status === 'partner' ? u.status : 'married';
      unions.push({ id: str(u.id) || uid(), a, b, status });
    }
  }

  const tree: Tree = {
    version: 1,
    name: str(src.name) || 'My Family',
    people,
    unions,
    homeId: typeof src.homeId === 'string' && people[src.homeId] ? src.homeId : null,
  };
  const spellings = spellingsOf(src.spellings);
  if (spellings) tree.spellings = spellings;
  if (src.patronymic === true) tree.patronymic = true;
  const guests = guestsOf(src.guests, people);
  if (guests) tree.guests = guests;
  for (const p of Object.values(people)) {
    if (p.parentIds.length !== 2) continue;
    const [a, b] = p.parentIds;
    const key = [a, b].sort().join('|');
    if (pairSeen.has(key)) continue;
    pairSeen.add(key);
    unions.push({ id: uid(), a, b, status: 'married' });
  }
  // "Prit Bharatbhai" becomes "Prit": the father's name is worked out from the tree.
  return adoptPatronymics(tree);
}
