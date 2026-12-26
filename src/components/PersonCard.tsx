import { memo, type CSSProperties } from 'react';
import { ArrowUpRight, House, Plus, ScrollText } from 'lucide-react';
import type { Person, Relation } from '../types';
import { lifespan } from '../lib/dates';
import type { Bridge } from '../lib/lines';
import { shortName } from '../lib/tree';
import { useLinkedByLine } from '../lib/lineHover';
import { Avatar } from './Avatar';

interface Props {
  person: Person;
  /** "Prit Bharatbhai Prajapati": shown on hover and read out, while the card shows just "Prit" */
  fullName: string;
  x: number;
  y: number;
  selected: boolean;
  /** The second person in a "how are these two related" comparison */
  compared: boolean;
  /** Part of the highlighted chain between the selected person and "me" */
  onPath: boolean;
  isHome: boolean;
  solo: boolean;
  /** A blank stand-in parent that still needs filling in */
  placeholder: boolean;
  relation: string;
  /** Colour of their side of the family (see lib/sides.ts), or null for none */
  tone: number | null;
  /** Faded while another part of the tree is being previewed */
  dimmed: boolean;
  /**
   * Zoomed far out: only the glance view (relationship and first name in large type) is
   * drawn, which is all that shows at that size - a much lighter card when hundreds are on screen.
   */
  far: boolean;
  /** Just added to what's drawn (a new person, or an unfolded branch): fades in. */
  fresh: boolean;
  canAddParent: boolean;
  /**
   * A way to another family (lib/lines.ts): "from Bhalgamiya" on someone who married in,
   * "married into Mojidra" on someone born here who is drawn with their partner's family -
   * whose card here is only a dashed outline.
   */
  bridge: Bridge | null;
  onBridge: (id: string) => void;
  /** Changes whenever the way names are written does (script, or the tree's own spellings), so the card is drawn again */
  nameStyle: unknown;
  onSelect: (id: string) => void;
  onCompare: (id: string) => void;
  onEdit: (id: string) => void;
  onAdd: (relation: Relation, id: string) => void;
}

/** Width the glance label has to fit in, and the largest it is drawn (world pixels). */
const GLANCE_W = 196;
const GLANCE_MAX = 36;

/**
 * The relationship as shown when zoomed out. The side colour already says paternal or
 * maternal, so that part goes.
 */
function glanceLabel(relation: string): string {
  return relation.replace(/^(Paternal|Maternal) (\w)/, (_, _side, c: string) => c.toUpperCase());
}

const GUJARATI = /[઀-૿]/;
const graphemes = new Intl.Segmenter();

/** How many Latin letters wide the text is, roughly: a Gujarati syllable (કા) takes about one and a half. */
function widthOf(text: string): number {
  if (!GUJARATI.test(text)) return text.length;
  let n = 0;
  for (const { segment } of graphemes.segment(text)) n += GUJARATI.test(segment) ? 1.5 : 1;
  return n;
}

/** A font size that lets the text fill the card's width without overflowing it. */
const fitFont = (text: string, ratio: number) => Math.min(GLANCE_MAX, Math.floor(GLANCE_W / Math.max(1, widthOf(text) * ratio)));

const QUICK_ADD: { relation: Relation; side: string; label: string }[] = [
  { relation: 'parent', side: 'top', label: 'Add parent' },
  { relation: 'child', side: 'bottom', label: 'Add child' },
  { relation: 'sibling', side: 'left', label: 'Add sibling' },
  { relation: 'partner', side: 'right', label: 'Add partner' },
];

export const PersonCard = memo(function PersonCard({
  person,
  fullName,
  x,
  y,
  selected,
  compared,
  onPath,
  isHome,
  solo,
  placeholder,
  relation,
  tone,
  dimmed,
  far,
  fresh,
  canAddParent,
  bridge,
  onBridge,
  onSelect,
  onCompare,
  onEdit,
  onAdd,
}: Props) {
  // Just the given name, as in the Descendants view: the rest is the father's (or husband's)
  // name and the surname, which the tree around the card already shows.
  const first = shortName(person);
  const life = lifespan(person);
  // The home person's relation is what they're called: "You", or "તમે" in Gujarati.
  const glance = isHome ? relation || 'You' : glanceLabel(relation);
  const linked = useLinkedByLine(person.id);
  /** Born here but drawn with the family they married into: their partner and children are there. */
  const elsewhere = bridge?.kind === 'into';

  const cls = [
    'card',
    isHome && 'is-home',
    `g-${person.gender}`,
    selected && 'is-selected',
    compared && 'is-compared',
    onPath && 'is-on-path',
    person.deceased && 'is-deceased',
    placeholder && 'is-placeholder',
    dimmed && 'is-dimmed',
    linked && 'is-linked',
    elsewhere && 'is-elsewhere',
    fresh && 'is-fresh',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={`card-slot${selected ? ' is-selected' : ''}`}
      data-person-id={person.id}
      style={{ transform: `translate(${x}px, ${y}px)` }}
    >
      <div
        className={cls}
        data-tone={tone ?? undefined}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${fullName}${relation ? `, ${relation}` : ''}`}
        data-tip={!far && !selected && fullName !== first ? fullName : undefined}
        onClick={(e) => (e.shiftKey ? onCompare(person.id) : onSelect(person.id))}
        onDoubleClick={() => onEdit(person.id)}
        onKeyDown={(e) => {
          if (e.key === ' ' || (e.key === 'Enter' && !selected)) {
            e.preventDefault();
            // Enter on the card that's already selected is left to the global "edit" shortcut.
            e.stopPropagation();
            onSelect(person.id);
          }
        }}
      >
        {far ? (
          <div className="card-glance" aria-hidden="true">
            {glance ? (
              <>
                <span className="glance-relation" style={{ '--fit': `${fitFont(glance, 0.56)}px` } as CSSProperties}>
                  {glance}
                </span>
                <span className="glance-name" style={{ '--fit': `${fitFont(first, 0.6) * 0.78}px` } as CSSProperties}>
                  {first}
                </span>
              </>
            ) : (
              <span className="glance-relation" style={{ '--fit': `${fitFont(first, 0.6)}px` } as CSSProperties}>
                {first}
              </span>
            )}
          </div>
        ) : (
          <>
            <Avatar person={person} size={52} />
            <div className="card-text">
              <div className="card-name">{first}</div>
              {(relation || isHome) && <div className="card-relation">{relation || 'You'}</div>}
              {life && <div className="card-life">{life}</div>}
            </div>
            {isHome && (
              <span className="card-home" title="Relationships are shown relative to this person">
                <House size={11} strokeWidth={2.4} />
              </span>
            )}
            {person.notes && (
              <span className="card-note" title="Has notes - select to read">
                <ScrollText size={13} />
              </span>
            )}
          </>
        )}
      </div>

      {bridge && (
        <button
          type="button"
          className={`bridge is-${bridge.kind}${isHome ? ' beside-home' : ''}`}
          data-line={bridge.line}
          data-tip={bridge.tip}
          aria-label={bridge.tip}
          onClick={(e) => {
            e.stopPropagation();
            onBridge(person.id);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span className="bridge-label">{bridge.label}</span>
          <ArrowUpRight size={11} strokeWidth={2.6} aria-hidden="true" />
        </button>
      )}

      {(selected || solo) &&
        QUICK_ADD.filter((q) => (q.relation !== 'parent' || canAddParent) && !(elsewhere && (q.relation === 'child' || q.relation === 'partner'))).map((q) => {
          const label = q.relation === 'parent' && person.parentIds.length >= 2 ? 'Fill in parent' : q.label;
          return (
            <button
              key={q.relation}
              type="button"
              className={`quick-add quick-add-${q.side}`}
              data-no-export=""
              data-tip={label}
              aria-label={label}
              onClick={(e) => {
                e.stopPropagation();
                onAdd(q.relation, person.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Plus size={14} strokeWidth={2.6} />
              <span>{label}</span>
            </button>
          );
        })}
    </div>
  );
});
