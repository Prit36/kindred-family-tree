import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Globe2,
  CalendarHeart,
  Check,
  ChartGantt,
  CircleDot,
  Download,
  Ellipsis,
  Hand,
  FileText,
  Image,
  Keyboard,
  Languages,
  Moon,
  Network,
  Redo2,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  TreeDeciduous,
  Undo2,
  Upload,
  WalletCards,
  X,
} from 'lucide-react';
import type { Person } from '../types';
import { useFamily, useStore, type ViewMode } from '../store';
import { exitSample, exportBackup, exportGedcom, exportImage, loadSample, pickBackupFile } from '../lib/actions';
import { ageOf, lifespan } from '../lib/dates';
import { searchIndex, searchPeople } from '../lib/search';
import { birthdayBook, onDay, today as startOfToday } from '../lib/almanac';
import { factsOf } from '../lib/facts';
import { NAMINGS, relationLabels } from '../lib/naming';
import { childrenOf, fullName, parentsOf, partnersOf, siblingsOf } from '../lib/tree';
import { isTouch } from '../lib/touchHold';
import { Avatar } from './Avatar';
import { useSlidingThumb } from './SlidingThumb';
import { switchView } from '../lib/viewSwap';
import './workspace.css';

function TreeName() {
  const tree = useStore((s) => s.tree);
  const commit = useStore((s) => s.commit);
  const [draft, setDraft] = useState<string | null>(null);

  const save = () => {
    if (draft === null) return;
    const name = draft.trim() || 'My Family';
    if (name !== tree.name) commit({ ...tree, name });
    setDraft(null);
  };

  return (
    <input
      className="tree-name"
      aria-label="Tree name"
      value={draft ?? tree.name}
      spellCheck={false}
      size={Math.max(6, (draft ?? tree.name).length)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** A short stretch of a note around the word that matched. */
function snippet(text: string, word: string): string {
  const flat = text.replace(/\s+/g, ' ');
  const at = Math.max(0, flat.toLowerCase().indexOf(word));
  const start = Math.max(0, at - 14);
  const end = Math.min(flat.length, start + 44);
  return (start > 0 ? '…' : '') + flat.slice(start, end).trim() + (end < flat.length ? '…' : '');
}

/**
 * Why a result matched, when it isn't plain. The relationship and years already show in
 * the result's subtitle; a place or note match needs spelling out, or it looks unexplained.
 */
function whyMatched(p: Person, field: number, word: string): string {
  if (field === 0) return `Born ${p.birthName}`;
  if (field === 2) return `Born in ${p.birthPlace}`;
  if (field === 4) return `“${snippet(p.notes, word)}”`;
  return '';
}

/** What someone does and how far they studied. */
function work(p: Person): string {
  const facts = factsOf(p);
  return [facts.occupation, facts.education].filter(Boolean).join(' · ');
}

function SearchBox() {
  const tree = useFamily();
  const select = useStore((s) => s.select);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const choice = useStore((s) => s.selectedId);
  const [recent, setRecent] = useState<string[]>([]);
  const mode = useStore((s) => s.mode);
  const opensTree = mode === 'cards' || mode === 'circle';
  useEffect(() => {
    if (choice) setRecent((ids) => [choice, ...ids.filter((id) => id !== choice)].slice(0, 6));
  }, [choice]);

  const naming = useStore((s) => s.naming);
  const kin = relationLabels(tree, naming);

  // With a big tree, matching can lag behind fast typing; the box itself never does.
  const deferredQuery = useDeferredValue(query);
  const searching = deferredQuery.trim() !== '';

  // Everyone's searchable text, lowercased once per tree (built when the first word is typed).
  const index = useMemo(() => (open && searching ? searchIndex(tree) : []), [tree, open, searching]);

  // Matches names first, then anything else known about a person: relationship
  // ("cousin"), birthplace ("Cardiff"), years ("1960") and notes. Every word must match.
  const results = useMemo(() => {
    if (!open) return [];
    if (!searching) {
      // Quick return to recent people and the home family, without indexing the whole tree.
      const ids = new Set(recent.filter((id) => tree.people[id]));
      const home = tree.homeId;
      if (home && tree.people[home]) {
        ids.add(home);
        for (const p of parentsOf(tree, home)) ids.add(p.id);
        for (const { person } of partnersOf(tree, home)) ids.add(person.id);
        for (const p of childrenOf(tree, home)) ids.add(p.id);
        for (const p of siblingsOf(tree, home)) ids.add(p.id);
      }
      if (!ids.size) {
        for (const id in tree.people) {
          ids.add(id);
          if (ids.size === 6) break;
        }
      }
      return [...ids].slice(0, 6).map((id) => ({ person: tree.people[id], why: '' }));
    }
    return searchPeople(index, deferredQuery).map(({ person, field, word }) => ({
      person, why: field < 0 ? '' : whyMatched(person, field, word),
    }));
  }, [open, searching, recent, tree, index, deferredQuery]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, results]);

  // "/" jumps to search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !useStore.getState().dialog) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (id: string) => {
    if (opensTree) useStore.getState().setMode('tree');
    select(id, true);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="search">
      <Search size={16} className="search-icon" />
      <input
        ref={inputRef}
        className="search-input"
        placeholder="Search…"
        title="Search by name, place, year or relationship"
        aria-label="Find someone in the tree"
        role="combobox"
        aria-autocomplete="list"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={open ? 'people-results' : undefined}
        aria-activedescendant={open && results[active] ? `person-result-${active}` : undefined}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => { setActive(0); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.max(0, Math.min(a + 1, results.length - 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && query === deferredQuery && results[active]) {
            e.preventDefault();
            choose(results[active].person.id);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setQuery('');
            e.currentTarget.blur();
          }
        }}
      />
      {query ? (
        <button
          className="icon-btn search-clear" type="button" aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setQuery(''); setActive(0); inputRef.current?.focus(); }}
        ><X size={15} /></button>
      ) : <kbd className="search-kbd">/</kbd>}
      {open && (
        <ul className="search-results" role="listbox" id="people-results" aria-label="People" ref={listRef}>
          <li className="search-heading" role="presentation">
            {opensTree ? 'Open in tree' : searching ? 'Search results' : 'Quick access'}
            {!searching && <small>Try a name, place, year or relationship</small>}
          </li>
          {results.length === 0 && (
            <li className="search-empty">
              No matches. Try a name, a place, a year or a relationship like “aunt”.
            </li>
          )}
          {results.map(({ person: p, why }, i) => (
            <li key={p.id} id={`person-result-${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                className={`search-result${i === active ? ' is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(p.id)}
                onMouseMove={() => setActive(i)}
              >
                <Avatar person={p} size={36} />
                <span className="rel-text">
                  <span className="rel-name">{fullName(tree, p)}</span>
                  <span className="rel-sub">
                    {kin.get(p.id) && <span className="search-kin">{kin.get(p.id)}</span>}
                    {kin.get(p.id) && lifespan(p) && ' · '}
                    {lifespan(p)}
                  </span>
                  {why ? (
                    <span className="rel-sub search-why">{why}</span>
                  ) : (
                    work(p) && <span className="rel-sub search-work">{work(p)}</span>
                  )}
                </span>
                {ageOf(p) !== null && (
                  <span className={`search-age${p.deceased || p.deathDate ? ' is-past' : ''}`} aria-label={`Age ${ageOf(p)}`}>
                    {ageOf(p)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The view switch activates as focus moves. Menu items wait for Enter. */
function navigateOptions(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.target instanceof HTMLInputElement) return;
  const tabs = e.currentTarget.getAttribute('role') === 'radiogroup';
  const previous = e.key === 'ArrowUp' || (tabs && e.key === 'ArrowLeft');
  const forward = e.key === 'ArrowDown' || (tabs && e.key === 'ArrowRight');
  if (!previous && !forward && e.key !== 'Home' && e.key !== 'End') return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(tabs ? '[role="radio"]' : '.menu-item:enabled'))
    .filter((item) => item.getClientRects().length);
  if (!items.length) return;
  e.preventDefault();
  e.stopPropagation();
  const i = items.findIndex((item) => item === document.activeElement);
  const next = items.at(previous ? Math.max(0, i) - 1 : forward ? (i + 1) % items.length : e.key === 'Home' ? 0 : -1);
  next?.focus();
  if (tabs) next?.click();
}

function useHeaderMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismissOutside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.target instanceof HTMLInputElement) return;
      // Escape closes the menu without also clearing the selected person.
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function MainMenu() {
  const { open, setOpen, ref } = useHeaderMenu();
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const { undo, redo } = useStore.getState();
  const theme = useStore((s) => s.theme);
  const naming = useStore((s) => s.naming);
  const { toggleTheme, setNaming } = useStore.getState();
  const preview = useStore((s) => Boolean(s.sampleReturn));
  const openDialog = useStore((s) => s.openDialog);

  const item = (label: string, icon: ReactNode, run: () => void, opts: { disabled?: boolean; danger?: boolean; mobileHistory?: boolean; mobilePreference?: boolean } = {}) => (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${opts.danger ? ' is-danger' : ''}${opts.mobileHistory ? ' mobile-history' : ''}${opts.mobilePreference ? ' mobile-preference' : ''}`}
      disabled={opts.disabled}
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="menu" ref={ref} onKeyDown={open ? navigateOptions : undefined}>
      <button
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        data-tip={open ? undefined : 'More'}
        onClick={() => setOpen((o) => !o)}
      >
        <Ellipsis size={18} />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {/* The header has no room for the tree's name on a phone; it is renamed here. */}
          <div className="menu-tree-name">
            <TreeName />
          </div>
          {item('Undo', <Undo2 size={16} />, undo, { disabled: !canUndo, mobileHistory: true })}
          {item('Redo', <Redo2 size={16} />, redo, { disabled: !canRedo, mobileHistory: true })}
          {item('Family almanac', <CalendarHeart size={16} />, () => openDialog({ type: 'insights', tab: 'upcoming' }), { mobilePreference: true })}
          {NAMINGS.map((n) => (
            <button key={n.value} type="button" role="menuitemradio" aria-checked={naming === n.value} className="menu-item mobile-preference" onClick={() => { setNaming(n.value); setOpen(false); }}>
              <Languages size={16} /><span>{n.label}</span>{naming === n.value && <Check size={16} />}
            </button>
          ))}
          {item('Save as image', <Image size={16} />, () => void exportImage())}
          {item('Export backup', <Download size={16} />, () => void exportBackup())}
          {item('Export GEDCOM (.ged)', <FileText size={16} />, exportGedcom)}
          {!preview && item('Import backup or GEDCOM…', <Upload size={16} />, pickBackupFile)}
          <hr />
          {item(theme === 'dark' ? 'Light theme' : 'Dark theme', theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />, toggleTheme)}
          {item(
            isTouch() ? 'Gestures and shortcuts' : 'Keyboard shortcuts',
            isTouch() ? <Hand size={16} /> : <Keyboard size={16} />,
            () => openDialog({ type: 'shortcuts' }),
          )}
          {preview ? item('Exit sample', <ArrowLeft size={16} />, exitSample) : (
            <>
              {item('Explore sample family', <Sparkles size={16} />, loadSample)}
              {item('Start over', <RotateCcw size={16} />, () => openDialog({ type: 'reset' }), { danger: true })}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The words relationships are named in - English, ગુજરાતી, or Gujarati in English letters - and the script of people's names. */
export function NamingMenu({ showLabel = false }: { showLabel?: boolean }) {
  const { open, setOpen, ref } = useHeaderMenu();
  const naming = useStore((s) => s.naming);
  const setNaming = useStore((s) => s.setNaming);

  return (
    <div className="menu" ref={ref} onKeyDown={open ? navigateOptions : undefined}>
      <button
        type="button"
        className={showLabel ? 'welcome-language' : 'icon-btn'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Names and relationships"
        data-tip={open || showLabel ? undefined : 'Names and relationships (L)'}
        onClick={() => setOpen((o) => !o)}
      >
        {showLabel ? (
          <>
            <Globe2 size={18} />
            <span>{naming === 'en' ? 'English' : naming === 'gu' ? 'ગુજરાતી' : 'Gujarati'}</span>
            <ChevronDown size={14} />
          </>
        ) : <Languages size={17} />}
      </button>
      {open && (
        <div className="menu-pop naming-pop" role="menu" aria-label="Names and relationships">
          <h3>Names and relationships</h3>
          {NAMINGS.map((n) => (
            <button
              key={n.value}
              type="button"
              role="menuitemradio"
              aria-checked={naming === n.value}
              className="menu-item naming-item"
              onClick={() => {
                setNaming(n.value);
                setOpen(false);
              }}
            >
              <span className="naming-text">
                <span>{n.label}</span>
                <span className="naming-example">{n.example}</span>
              </span>
              <Check size={16} className="naming-check" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tree, descendants fan, timeline, cards or circle - one pill slides to the one on show. */
function ViewSwitch() {
  const mode = useStore((s) => s.mode);
  const ref = useRef<HTMLDivElement>(null);
  useSlidingThumb(ref, mode);
  const keys: Record<ViewMode, string> = { tree: 'T', timeline: 'T', fan: 'D', cards: 'K', circle: 'G' };
  const option = (value: ViewMode, label: string, icon: ReactNode) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === value}
      tabIndex={mode === value ? 0 : -1}
      aria-label={label}
      data-tip={mode === value ? undefined : `${label} (${keys[value]})`}
      onClick={() => switchView(value)}
    >
      {icon}
      <span className="view-switch-label">{label}</span>
    </button>
  );
  return (
    <div className="segmented view-switch" role="radiogroup" aria-label="View" ref={ref} onKeyDown={navigateOptions}>
      <span className="seg-thumb" aria-hidden="true" />
      {option('tree', 'Tree', <Network size={15} />)}
      {option('fan', 'Descendants', <TreeDeciduous size={15} />)}
      {option('timeline', 'Timeline', <ChartGantt size={15} />)}
      {option('cards', 'Cards', <WalletCards size={15} />)}
      {option('circle', 'Circle', <CircleDot size={15} />)}
    </div>
  );
}

/** Opens the calendar & checks dialog. A dot means someone has a birthday (or anniversary) today. */
function InsightsButton() {
  const tree = useFamily();
  const openDialog = useStore((s) => s.openDialog);
  const today = useMemo(() => onDay(birthdayBook(tree), startOfToday()), [tree]);
  const label = today.length > 0 ? `Family almanac - ${today.length} today` : 'Family almanac';
  return (
    <button
      type="button"
      className="icon-btn insights-btn header-secondary"
      onClick={() => openDialog({ type: 'insights', tab: 'upcoming' })}
      aria-label={label}
      data-tip={today.length > 0 ? `Almanac · ${today.length} today` : 'Family almanac'}
    >
      <CalendarHeart size={17} />
      {today.length > 0 && <span className="insights-dot" aria-hidden="true" />}
    </button>
  );
}

export function TopBar() {
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const { undo, redo } = useStore.getState();
  const preview = useStore((s) => Boolean(s.sampleReturn));

  // Three fixed parts - the tree's name, the views, then search and app actions - so
  // nothing in the header moves when you switch views or open something. Each view's
  // own controls float on the view itself.
  return (
    <header className={`topbar${preview ? ' is-sample' : ''}`}>
      <div className="topbar-start brand">
        {preview ? (
          <button type="button" className="sample-exit" onClick={exitSample} aria-label="Exit sample" data-tip="Sample edits are temporary">
            <ArrowLeft size={16} /><span>Exit sample</span>
          </button>
        ) : <img className="logo" src="/favicon.svg" alt="Kindred" />}
        <TreeName />
      </div>

      <div className="topbar-center"><ViewSwitch /></div>

      <div className="topbar-end">
        <div className="topbar-search">
          <SearchBox />
        </div>
        <div className="topbar-history">
          <button type="button" className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" data-tip="Undo (Ctrl+Z)">
            <Undo2 size={17} />
          </button>
          <button type="button" className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" data-tip="Redo (Ctrl+Shift+Z)">
            <Redo2 size={17} />
          </button>
        </div>
        <div className="topbar-actions">
          <InsightsButton />
          <span className="header-secondary"><NamingMenu /></span>
          <MainMenu />
        </div>
      </div>
    </header>
  );
}
