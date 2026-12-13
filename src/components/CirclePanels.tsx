import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ClipboardCopy, Mail, MailCheck, Search, Undo2, X } from 'lucide-react';
import type { GuestList, InviteFor, Person, Tree } from '../types';
import { useStore } from '../store';
import {
  BLOOD_GROUPS,
  askedOf,
  bloodOf,
  canGive,
  donorAge,
  homeName,
  isChild,
  isInvited,
  isLiving,
  toggleInvite,
  type Circle,
  type RingHome,
} from '../lib/circle';
import { hoverHome, useIsHovered } from '../lib/circleHover';
import { confettiFrom } from '../lib/confetti';
import { ageOf, lifespan } from '../lib/dates';
import type { Naming } from '../lib/naming';
import { searchIndex, searchPeople } from '../lib/search';
import { bloodRelatives, childrenOf, fullName, parentsOf, partnersOf, shortName, siblingsOf, updatePerson } from '../lib/tree';
import { Avatar } from './Avatar';
import { CountUp } from './CountUp';

/* What stands beside the circle's map (CircleView.tsx): who is in the middle, the guest list, the donors. */

export const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** What an invitation says about who it is for, in the words relationships are named in. */
const INVITE_FOR: Record<Naming, Record<InviteFor, string>> = {
  en: { all: 'Whole family', couple: 'Couple', one: 'One person' },
  gu: { all: 'સહકુટુંબ', couple: 'સજોડે', one: 'એક વ્યક્તિ' },
  'gu-latn': { all: 'Sahkutumb', couple: 'Sajode', one: 'Ek vyakti' },
};

// ---------------------------------------------------------------------------
// Who is in the middle
// ---------------------------------------------------------------------------

export function CentrePicker({
  tree,
  centre,
  tip,
  relation,
  onPick,
}: {
  tree: Tree;
  centre: Person;
  tip: string;
  relation: (id: string) => string;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  // Before anything is typed: "me" and the people a function or a hospital bed is likeliest for.
  const options = useMemo(() => {
    if (!open) return [];
    if (query.trim()) return searchPeople(searchIndex(tree), query, 30).map((h) => h.person);
    const base = (tree.homeId && tree.people[tree.homeId]) || centre;
    const near = [
      base,
      ...partnersOf(tree, base.id).map((x) => x.person),
      ...childrenOf(tree, base.id),
      ...siblingsOf(tree, base.id),
      ...parentsOf(tree, base.id),
    ];
    return [...new Set([centre, ...near])].filter(isLiving);
  }, [open, query, tree, centre]);

  const choose = (id: string) => {
    onPick(id);
    setOpen(false);
    setQuery('');
  };

  return (
    <div className="fan-picker" ref={ref}>
      <button
        type="button"
        className="fan-picker-btn"
        aria-label={tip}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tip={open ? undefined : tip}
        onClick={() => {
          setOpen((o) => !o);
          setActive(0);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        <Avatar person={centre} size={24} />
        <span className="fan-picker-name">{shortName(centre)}</span>
        <ChevronDown size={15} className="fan-picker-chev" />
      </button>
      {open && (
        <div className="fan-picker-pop" role="dialog" aria-label={tip}>
          <div className="fan-picker-search">
            <Search size={15} />
            <input
              ref={inputRef}
              value={query}
              placeholder="Find someone…"
              aria-label="Find someone"
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.max(0, Math.min(a + 1, options.length - 1)));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter' && options[active]) {
                  choose(options[active].id);
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setOpen(false);
                }
              }}
            />
          </div>
          <ul className="fan-picker-list" role="listbox">
            {options.length === 0 && <li className="search-empty">No one by that name</li>}
            {options.map((p, i) => (
              <li key={p.id} role="option" aria-selected={p.id === centre.id}>
                <button
                  type="button"
                  className={`search-result${i === active ? ' is-active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(p.id)}
                >
                  <Avatar person={p} size={30} />
                  <span className="rel-text">
                    <span className="rel-name">{fullName(tree, p)}</span>
                    <span className="rel-sub">{[relation(p.id), lifespan(p)].filter(Boolean).join(' · ')}</span>
                  </span>
                  {p.id === centre.id && <Check size={16} className="fan-picker-check" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The guest list
// ---------------------------------------------------------------------------

/** Changes the guest list, from however it stands at that moment. */
export type ChangeGuests = (change: (list: GuestList) => GuestList) => void;

/** The function's name. Typed into on its own, so a keystroke doesn't draw the list again. */
function FunctionName({ name, onChange }: { name: string; onChange: ChangeGuests }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="circle-title"
      aria-label="What the function is"
      placeholder="Name this function"
      value={draft ?? name}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft?.trim();
        if (next !== undefined && next !== name) onChange((list) => ({ ...list, name: next }));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

interface GuestRowProps {
  home: RingHome;
  kin: string;
  given: boolean;
  only: InviteFor;
  count: number;
  naming: Naming;
  onGive: (home: RingHome, el: HTMLElement) => void;
  onChange: ChangeGuests;
}

const GuestRow = memo(function GuestRow({ home, kin, given, only, count, naming, onGive, onChange }: GuestRowProps) {
  const lit = useIsHovered(home.id);
  const words = INVITE_FOR[naming];
  const name = homeName(home);
  const askOnly = (who: InviteFor) =>
    onChange((list) => {
      const next = { ...list.only };
      if (who === 'all') delete next[home.id];
      else next[home.id] = who;
      return { ...list, only: next };
    });
  return (
    <div
      className={`circle-row${given ? ' is-given' : ''}${lit ? ' is-lit' : ''}`}
      onPointerEnter={() => hoverHome(home.id)}
      onPointerLeave={() => hoverHome(null)}
    >
      <button
        type="button"
        className="circle-give"
        aria-pressed={given}
        aria-label={`Invitation given to ${name}`}
        title={given ? 'Invitation given' : 'Mark as given'}
        onClick={(e) => onGive(home, e.currentTarget)}
      >
        {given ? <MailCheck size={17} /> : <Mail size={17} />}
      </button>
      <span className="circle-row-text">
        <span className="circle-row-name">{name}</span>
        <span className="circle-row-sub">
          <span className="circle-kin">{kin}</span>
          {home.members.length > 1 && (
            <label className="circle-only">
              {words[only]}
              <ChevronDown size={12} />
              <select aria-label={`Who is asked from ${name}`} value={only} onChange={(e) => askOnly(e.target.value as InviteFor)}>
                <option value="all">{`${words.all} (${home.members.length})`}</option>
                {home.partner && home.members.length > 2 && <option value="couple">{`${words.couple} (2)`}</option>}
                <option value="one">{`${words.one} (1)`}</option>
              </select>
            </label>
          )}
        </span>
      </span>
      <span className="circle-row-n">{count}</span>
      <button
        type="button"
        className="icon-btn circle-drop"
        aria-label={`Leave out ${name}`}
        title="Leave out"
        onClick={() => onChange((list) => toggleInvite(list, home))}
      >
        <X size={14} />
      </button>
    </div>
  );
});

interface GuestPanelProps {
  tree: Tree;
  list: GuestList;
  circle: Circle;
  reach: number;
  naming: Naming;
  relation: (id: string) => string;
  /** What each ring is called, from the first */
  titles: string[];
  onChange: ChangeGuests;
}

export const GuestPanel = memo(function GuestPanel({ tree, list, circle, reach, naming, relation, titles, onChange }: GuestPanelProps) {
  const toast = useStore((s) => s.toast);
  const isGiven = new Set(list.given);
  const asked = circle.homes.filter((h) => isInvited(list, h, reach));
  const skipped = circle.homes.filter((h) => h.ring <= reach && list.skipped.includes(h.id));
  const guests = asked.flatMap((h) => askedOf(list, h));
  const children = guests.filter(isChild).length;
  const given = asked.filter((h) => isGiven.has(h.id)).length;
  const rings = Array.from({ length: circle.rings }, (_, i) => ({
    ring: i + 1,
    homes: asked.filter((h) => h.ring === i + 1).sort((a, b) => a.at - b.at),
  })).filter((r) => r.homes.length);

  // The rows are handed one function for good, which looks up how many are left to give.
  const left = useRef(0);
  left.current = asked.length > 1 ? asked.length - given : 0;
  const give = useCallback(
    (home: RingHome, el: HTMLElement) =>
      onChange((now) => {
        const has = now.given.includes(home.id);
        if (!has && left.current === 1) confettiFrom(el);
        return { ...now, given: has ? now.given.filter((id) => id !== home.id) : [...now.given, home.id] };
      }),
    [onChange],
  );

  const copy = async () => {
    const words = INVITE_FOR[naming];
    const lines = [
      list.name || `Guest list - ${tree.name}`,
      `${asked.length} ${asked.length === 1 ? 'invitation' : 'invitations'}, ${people(guests.length)}`,
    ];
    let n = 0;
    for (const { ring, homes } of rings) {
      lines.push('', titles[ring - 1]);
      for (const h of homes) {
        const who = h.members.length > 1 ? `${words[list.only[h.id] ?? 'all']}, ` : '';
        lines.push(`${++n}. ${homeName(h)} - ${who}${askedOf(list, h).length}${isGiven.has(h.id) ? ' ✓' : ''}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast('Guest list copied');
    } catch {
      toast("Couldn't copy the list", { tone: 'error' });
    }
  };

  return (
    <>
      <div className="circle-head">
        <FunctionName name={list.name} onChange={onChange} />
        <div className="circle-total">
          <span>
            <CountUp value={guests.length} ms={420} className="circle-n" /> {guests.length === 1 ? 'guest' : 'guests'}
          </span>
          <span>
            <CountUp value={asked.length} ms={420} className="circle-n" /> {asked.length === 1 ? 'invitation' : 'invitations'}
          </span>
        </div>
        <div className="circle-progress">
          <span className="circle-track">
            <span style={{ transform: `scaleX(${asked.length ? given / asked.length : 0})` }} />
          </span>
          <span>
            {given} of {asked.length} given
          </span>
        </div>
        <div className="circle-split">
          {guests.length - children} adults · {children} under 12
        </div>
      </div>

      <div className="circle-list">
        {rings.map(({ ring, homes }) => (
          <section key={ring}>
            <h3>
              <span>{titles[ring - 1]}</span>
              <b>{homes.reduce((n, h) => n + askedOf(list, h).length, 0)}</b>
            </h3>
            {homes.map((h) => (
              <GuestRow
                key={h.id}
                home={h}
                kin={relation(h.kin.id)}
                given={isGiven.has(h.id)}
                only={list.only[h.id] ?? 'all'}
                count={askedOf(list, h).length}
                naming={naming}
                onGive={give}
                onChange={onChange}
              />
            ))}
          </section>
        ))}
        {skipped.length > 0 && (
          <section className="is-skipped">
            <h3>
              <span>Left out</span>
              <b>{skipped.length}</b>
            </h3>
            {skipped.map((h) => (
              <div key={h.id} className="circle-row" onPointerEnter={() => hoverHome(h.id)} onPointerLeave={() => hoverHome(null)}>
                <span className="circle-row-text">
                  <span className="circle-row-name">{homeName(h)}</span>
                  <span className="circle-row-sub">
                    <span className="circle-kin">{relation(h.kin.id)}</span>
                  </span>
                </span>
                <button type="button" className="circle-back" onClick={() => onChange((now) => toggleInvite(now, h))}>
                  <Undo2 size={13} /> Invite
                </button>
              </div>
            ))}
          </section>
        )}
      </div>

      <div className="circle-foot">
        <button type="button" className="btn btn-primary" disabled={!asked.length} onClick={() => void copy()}>
          <ClipboardCopy size={15} /> Copy guest list
        </button>
      </div>
    </>
  );
});

// ---------------------------------------------------------------------------
// Who can give blood
// ---------------------------------------------------------------------------

export interface Donors {
  /** Everyone linked to the patient whose blood suits, nearest first */
  linked: Person[];
  /** Linked and old enough, but their blood group isn't written down */
  unknown: Person[];
  /** In the tree, but not linked to the patient */
  others: Person[];
}

export function findDonors(tree: Tree, circle: Circle, need: string): Donors {
  const out: Donors = { linked: [], unknown: [], others: [] };
  for (const p of Object.values(tree.people)) {
    if (p.id === circle.centre.id || !isLiving(p) || !donorAge(p)) continue;
    const group = bloodOf(p);
    const linked = circle.steps.has(p.id);
    if (!group) {
      if (linked) out.unknown.push(p);
    } else if (canGive(group, need)) {
      (linked ? out.linked : out.others).push(p);
    }
  }
  const far = (p: Person) => circle.steps.get(p.id) ?? 0;
  const near = (a: Person, b: Person) => far(a) - far(b);
  out.linked.sort(near);
  out.unknown.sort(near);
  out.others.sort((a, b) => Number(bloodOf(b) === need) - Number(bloodOf(a) === need));
  return out;
}

/** How many of the longer lists are drawn; the rest are counted. */
const OTHERS_SHOWN = 40;
const UNKNOWN_SHOWN = 20;

/** Writes down someone's blood group, on the tree as it stands now. */
const writeBlood = (id: string, bloodGroup: string) => {
  const { tree, commit } = useStore.getState();
  commit(updatePerson(tree, id, { bloodGroup }));
};

interface DonorRowProps {
  person: Person;
  name: string;
  kin: string;
  home: string | null;
  /** Their blood is the very group needed */
  same: boolean;
  related: boolean;
  unknown: boolean;
}

const DonorRow = memo(function DonorRow({ person, name, kin, home, same, related, unknown }: DonorRowProps) {
  const lit = useIsHovered(home);
  const age = ageOf(person);
  return (
    <div className={`circle-row${lit ? ' is-lit' : ''}`} onPointerEnter={() => hoverHome(home)} onPointerLeave={() => hoverHome(null)}>
      <Avatar person={person} size={30} />
      <span className="circle-row-text">
        <span className="circle-row-name">{name}</span>
        <span className="circle-row-sub">
          {kin && <span className="circle-kin">{kin}</span>}
          {age !== null && <span className="circle-age">{age}</span>}
          {related && <span className="circle-irradiate">Blood relative</span>}
        </span>
      </span>
      {unknown ? (
        <select className="circle-ask" aria-label={`Blood group of ${name}`} value="" onChange={(e) => writeBlood(person.id, e.target.value)}>
          <option value="">?</option>
          {BLOOD_GROUPS.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      ) : (
        <span className={`circle-group${same ? ' is-same' : ''}`}>{bloodOf(person)}</span>
      )}
    </div>
  );
});

interface BloodPanelProps {
  tree: Tree;
  centre: Person;
  need: string;
  donors: Donors;
  relation: (id: string) => string;
  homeOf: Map<string, string>;
  onNeed: (group: string) => void;
}

export function BloodPanel({ tree, centre, need, donors, relation, homeOf, onNeed }: BloodPanelProps) {
  const blood = useMemo(() => bloodRelatives(tree, centre.id), [tree, centre.id]);

  const row = (p: Person, unknown: boolean) => (
    <DonorRow
      key={p.id}
      person={p}
      name={fullName(tree, p)}
      kin={relation(p.id)}
      home={homeOf.get(p.id) ?? null}
      same={bloodOf(p) === need}
      related={!unknown && blood.has(p.id)}
      unknown={unknown}
    />
  );

  const section = (title: string, list: Person[], limit = Infinity, unknown = false) =>
    list.length > 0 && (
      <section>
        <h3>
          <span>{title}</span>
          <b>{list.length}</b>
        </h3>
        {list.slice(0, limit).map((p) => row(p, unknown))}
        {list.length > limit && <p className="circle-more">{list.length - limit} more</p>}
      </section>
    );

  return (
    <>
      <div className="circle-head is-blood">
        <div className="circle-need">{shortName(centre)} needs</div>
        <div className="circle-groups" role="radiogroup" aria-label="Blood group needed">
          {BLOOD_GROUPS.map((g) => (
            <button key={g} type="button" role="radio" aria-checked={g === need} onClick={() => onNeed(g)}>
              {g}
            </button>
          ))}
        </div>
        <div className="circle-total">
          <span>
            <CountUp value={donors.linked.length} ms={420} className="circle-n" /> {donors.linked.length === 1 ? 'relative' : 'relatives'} can
            give
          </span>
        </div>
        {donors.linked.some((p) => blood.has(p.id)) && (
          <p className="circle-caution">Tell the hospital if a donor is a blood relative: their blood is usually irradiated first.</p>
        )}
      </div>
      <div className="circle-list">
        {section(
          `Same group, ${need}`,
          donors.linked.filter((p) => bloodOf(p) === need),
        )}
        {section(
          'Other groups that suit',
          donors.linked.filter((p) => bloodOf(p) !== need),
        )}
        {section('Blood group not known', donors.unknown, UNKNOWN_SHOWN, true)}
        {section(`In this tree, not linked to ${shortName(centre)}`, donors.others, OTHERS_SHOWN)}
      </div>
    </>
  );
}
