import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Camera, ChevronDown, Crop, Expand, Info, Languages } from 'lucide-react';
import type { Gender, Person, PersonInput, Relation, Tree, UnionStatus } from '../types';
import { useStore, type Dialog } from '../store';
import { BLOOD_GROUPS } from '../lib/circle';
import { isBefore } from '../lib/dates';
import type { CropView } from '../lib/crop';
import { keepOriginal, loadPhoto, loadStoredPhoto, releasePhoto, type PhotoSource } from '../lib/files';
import {
  blankInput,
  childCandidates,
  childrenOf,
  createPerson,
  displayName,
  familyName,
  hasMarriedName,
  isPlaceholder,
  linkChild,
  linkParent,
  linkPartner,
  linkSibling,
  parentCandidates,
  parentsOf,
  partnerCandidates,
  partnersOf,
  shortName,
  siblingCandidates,
  singleParentSiblings,
  takeHusbandsName,
  updatePerson,
} from '../lib/tree';
import { learnSpellings, NO_SPELLINGS, toGujarati } from '../lib/gujaratiNames';
import { derivedMiddleName, middleNameForNew, tidyMiddleName } from '../lib/names';
import { Avatar } from './Avatar';
import { DateInput } from './DateInput';
import { Modal } from './Modal';
import { PhotoCropper } from './PhotoCropper';
import { PhotoViewer } from './PhotoViewer';
import { PersonPicker } from './PersonPicker';

type PersonDialogSpec = Extract<Dialog, { type: 'first' | 'add' | 'edit' }>;

const RELATION_WORD: Record<Relation, string> = {
  parent: 'parent',
  partner: 'partner',
  child: 'child',
  sibling: 'sibling',
};

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
];


const opposite = (g: Gender): Gender => (g === 'male' ? 'female' : g === 'female' ? 'male' : 'other');

/** "Ben", "Ben and Cara", "Ben, Cara and 2 others" */
function listNames(people: Person[]): string {
  const names = people.map((p) => shortName(p));
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** Sensible starting values so adding a relative takes as little typing as possible. */
function initialDraft(tree: Tree, spec: PersonDialogSpec): PersonInput {
  if (spec.type === 'edit') {
    const person = tree.people[spec.personId];
    const { id: _id, parentIds: _parents, ...rest } = person;
    // A blank placeholder father most likely shares his children's surname.
    if (isPlaceholder(person) && person.gender === 'male') {
      return { ...rest, lastName: familyName(childrenOf(tree, person.id)[0]) };
    }
    return rest;
  }
  if (spec.type === 'first') return blankInput();
  const anchor = tree.people[spec.anchorId];
  switch (spec.relation) {
    case 'parent': {
      const existing = parentsOf(tree, anchor.id)[0];
      return blankInput({
        gender: existing ? opposite(existing.gender) : 'other',
        // Parents share the surname their child was born with, not a married name.
        lastName: existing?.gender === 'male' ? '' : familyName(anchor),
      });
    }
    case 'partner':
      return blankInput({
        gender: opposite(anchor.gender),
        // A wife takes her husband's surname - and a husband's is his wife's married one.
        lastName: anchor.gender === 'male' || (anchor.gender === 'female' && hasMarriedName(anchor)) ? anchor.lastName : '',
      });
    case 'child': {
      const partner = partnersOf(tree, anchor.id)[0]?.person;
      const father = anchor.gender === 'male' ? anchor : partner?.gender === 'male' ? partner : anchor;
      return blankInput({ lastName: father.lastName });
    }
    case 'sibling':
      return blankInput({ lastName: familyName(anchor) });
  }
}

function candidatesFor(tree: Tree, spec: PersonDialogSpec): Person[] {
  if (spec.type !== 'add') return [];
  const list =
    spec.relation === 'parent'
      ? parentCandidates(tree, spec.anchorId)
      : spec.relation === 'partner'
        ? partnerCandidates(tree, spec.anchorId)
        : spec.relation === 'child'
          ? childCandidates(tree, spec.anchorId)
          : siblingCandidates(tree, spec.anchorId);
  return list.sort((a, b) => displayName(a).localeCompare(displayName(b)));
}

export function PersonDialog({ spec }: { spec: PersonDialogSpec }) {
  const tree = useStore((s) => s.tree);
  const { commit, closeDialog, select, toast } = useStore.getState();

  const anchor = spec.type === 'add' ? tree.people[spec.anchorId] : undefined;
  const relation = spec.type === 'add' ? spec.relation : undefined;

  const [draft, setDraft] = useState<PersonInput>(() => initialDraft(tree, spec));
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const naming = useStore((s) => s.naming);
  const [showGujarati, setShowGujarati] = useState(naming !== 'en');
  const [showMore, setShowMore] = useState(spec.type === 'edit');
  const [status, setStatus] = useState<UnionStatus>('married');
  const [nameError, setNameError] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // The photo being cropped. Every photo loaded while the dialog is open is freed when it closes.
  const [cropping, setCropping] = useState<{ source: PhotoSource; view?: CropView } | null>(null);
  const [viewing, setViewing] = useState(false);
  const sources = useRef(new Set<PhotoSource>());
  useEffect(
    () => () => {
      for (const s of sources.current) releasePhoto(s);
    },
    [],
  );

  const candidates = useMemo(() => candidatesFor(tree, spec), [tree, spec]);
  const [existingId, setExistingId] = useState('');

  const anchorPartners = anchor ? partnersOf(tree, anchor.id) : [];
  const [otherParentId, setOtherParentId] = useState(() => {
    const current = anchorPartners.find((p) => p.union.status !== 'divorced') ?? anchorPartners[0];
    return current?.person.id ?? '';
  });

  // A second parent usually belongs to the siblings who share the first one too.
  const soloSiblings = useMemo(
    () => (relation === 'parent' && anchor ? singleParentSiblings(tree, anchor.id) : []),
    [tree, relation, anchor],
  );
  const [shareParent, setShareParent] = useState(true);

  // A new partner is usually the other parent of children who have only this person as a parent.
  const soloChildren = useMemo(
    () => (relation === 'partner' && anchor ? childrenOf(tree, anchor.id).filter((c) => c.parentIds.length === 1) : []),
    [tree, relation, anchor],
  );
  const [shareChildren, setShareChildren] = useState(true);

  const editingPlaceholder = spec.type === 'edit' && isPlaceholder(tree.people[spec.personId]);
  const placeholderChildren = editingPlaceholder && spec.type === 'edit' ? childrenOf(tree, spec.personId) : [];

  const deathError =
    draft.deceased && isBefore(draft.deathDate, draft.birthDate) ? "That's before they were born" : '';

  const set = (patch: Partial<PersonInput>) => setDraft((d) => ({ ...d, ...patch }));

  // The father's (a wife's: husband's) name the tree already gives them - left blank, it's used.
  const patronymic = Boolean(tree.patronymic);
  const editing = spec.type === 'edit' ? tree.people[spec.personId] : undefined;
  const middleFromTree = !patronymic
    ? ''
    : editing
      ? derivedMiddleName(tree, { ...editing, gender: draft.gender })
      : anchor && relation && mode === 'new'
        ? middleNameForNew(tree, anchor, relation, draft.gender, otherParentId)
        : '';

  // The name in Gujarati: worked out from the English until it's typed over, and then
  // remembered for everyone with that name (see learnSpellings).
  const [guFirst, setGuFirst] = useState<string | null>(null);
  const [guLast, setGuLast] = useState<string | null>(null);
  const autoFirst = toGujarati(draft.firstName, tree.spellings);
  const autoLast = toGujarati(draft.lastName, tree.spellings);
  const withSpellings = (t: Tree, first: string, last: string): Tree => {
    const before = tree.spellings ?? NO_SPELLINGS;
    let after = before;
    if (guFirst !== null && guFirst.trim() !== autoFirst) after = learnSpellings(after, first, guFirst);
    if (guLast !== null && guLast.trim() !== autoLast) after = learnSpellings(after, last, guLast);
    if (after === before) return t;
    const { spellings: _, ...rest } = t;
    return Object.keys(after).length ? { ...rest, spellings: { ...after } } : rest;
  };

  const needsPlaceholders =
    relation === 'sibling' &&
    anchor !== undefined &&
    anchor.parentIds.length === 0 &&
    (mode === 'new' || (tree.people[existingId]?.parentIds.length ?? 0) === 0);

  const title =
    spec.type === 'first'
      ? 'Start with yourself'
      : spec.type === 'edit'
        ? editingPlaceholder
          ? 'Fill in the details'
          : 'Edit details'
        : `Add ${shortName(anchor)}'s ${RELATION_WORD[spec.relation]}`;
  const subtitle =
    spec.type === 'first'
      ? 'A name is enough to begin. You can add the rest later.'
      : placeholderChildren.length > 0
        ? `Parent of ${listNames(placeholderChildren)}. Add whatever you know - even just a name.`
        : undefined;

  const onPhoto = async (file: File | undefined) => {
    if (!file || cropping) return;
    try {
      const source = await loadPhoto(file);
      sources.current.add(source);
      setCropping({ source });
      setPhotoError('');
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "That image couldn't be read");
    }
  };

  const hasAvatar = Boolean(draft.photo || draft.firstName.trim() || draft.lastName.trim());

  const removePhoto = () => set({ photo: '', photoOriginal: '', photoCrop: null });

  /** Re-crops the current photo from its full-size original, loading that if needed. */
  const adjustPhoto = async () => {
    const id = draft.photoOriginal;
    if (!id || cropping) return;
    let source = [...sources.current].find((s) => s.originalId === id);
    if (!source) {
      try {
        source = await loadStoredPhoto(id);
        sources.current.add(source);
      } catch (err) {
        setPhotoError(err instanceof Error ? err.message : "The full-size photo couldn't be read");
        return;
      }
    }
    setPhotoError('');
    setCropping({ source, view: draft.photoCrop ?? undefined });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'new' && deathError) return;
    const lastName = draft.lastName.trim();
    if (spec.type === 'first' && !draft.firstName.trim() && !lastName) {
      setNameError(true);
      formRef.current?.querySelector<HTMLInputElement>('.name-fields input')?.focus();
      return;
    }
    const birthName = draft.birthName.trim();
    const clean: PersonInput = {
      ...draft,
      firstName: draft.firstName.trim(),
      middleName: draft.middleName.trim(),
      lastName,
      // Only worth keeping when it says something the surname doesn't.
      birthName: birthName.toLowerCase() === lastName.toLowerCase() ? '' : birthName,
      birthPlace: draft.birthPlace.trim(),
      notes: draft.notes.trim(),
      occupation: draft.occupation.trim(),
      education: draft.education.trim(),
      deathDate: draft.deceased ? draft.deathDate : '',
    };

    const named = (t: Tree) => withSpellings(t, clean.firstName, clean.lastName);

    if (spec.type === 'edit') {
      commit(named(tidyMiddleName(updatePerson(tree, spec.personId, clean), spec.personId)));
      closeDialog();
      return;
    }

    if (spec.type === 'first') {
      const created = createPerson(tree, clean);
      useStore.getState().setMode('tree');
      commit(named(tidyMiddleName(created.tree, created.id)));
      closeDialog();
      select(created.id, true);
      return;
    }

    if (mode === 'existing' && !tree.people[existingId]) return;
    let next = tree;
    let targetId = existingId;
    if (mode === 'new') {
      const created = createPerson(tree, clean);
      next = created.tree;
      targetId = created.id;
    }
    if (!next.people[targetId]) return;

    switch (spec.relation) {
      case 'parent':
        next = linkParent(next, spec.anchorId, targetId, shareParent ? soloSiblings.map((s) => s.id) : []);
        break;
      case 'partner': {
        next = linkPartner(next, spec.anchorId, targetId, status);
        if (status === 'married') {
          const renamed = takeHusbandsName(next, spec.anchorId, targetId);
          if (renamed.wifeId) {
            const wife = renamed.tree.people[renamed.wifeId];
            const kept = wife.birthName ? ` - ${wife.birthName} is kept as her surname at birth` : '';
            toast(`${shortName(wife)}'s surname is now ${wife.lastName}${kept}`);
          }
          next = renamed.tree;
        }
        if (shareChildren) for (const c of soloChildren) next = linkChild(next, spec.anchorId, targetId, c.id);
        break;
      }
      case 'child':
        next = linkChild(next, spec.anchorId, otherParentId || null, targetId);
        break;
      case 'sibling': {
        const res = linkSibling(next, spec.anchorId, targetId);
        next = res.tree;
        if (res.placeholders) toast('Added placeholder parents - select them to fill in their details');
        break;
      }
    }
    commit(mode === 'new' ? named(tidyMiddleName(next, targetId)) : next);
    closeDialog();
    select(targetId);
  };

  return (
    <Modal title={title} subtitle={subtitle} onClose={closeDialog} width={600}>
      <form
        ref={formRef}
        onSubmit={submit}
        className="form person-form"
        // A photo can be dropped anywhere on the form.
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (mode === 'new') void onPhoto(e.dataTransfer.files[0]);
        }}
      >
        {spec.type === 'add' && candidates.length > 0 && (
          <div className="segmented" role="tablist" aria-label="Who to add">
            <button type="button" role="tab" aria-selected={mode === 'new'} onClick={() => setMode('new')}>
              New person
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'existing'}
              onClick={() => {
                setMode('existing');
              }}
            >
              Already in the tree
            </button>
          </div>
        )}

        {mode === 'existing' && spec.type === 'add' ? (
          <PersonPicker
            candidates={candidates}
            anchorId={spec.anchorId}
            value={existingId}
            onChange={setExistingId}
            onConfirm={() => formRef.current?.requestSubmit()}
          />
        ) : (
          <>
            <div className="name-row">
              <div className="form-photo">
                <button
                  type="button"
                  className="photo-btn"
                  onClick={() => fileRef.current?.click()}
                  aria-label={draft.photo ? 'Change photo' : 'Add photo'}
                  data-tip={draft.photo ? 'Change photo' : 'Add photo'}
                >
                  {hasAvatar ? (
                    <Avatar person={draft} size={64} />
                  ) : (
                    <span className="empty-photo"><Camera size={23} /></span>
                  )}
                  {hasAvatar && (
                    <span className="photo-badge"><Camera size={14} /></span>
                  )}
                </button>
                {!draft.photo && <label className="photo-caption" htmlFor="person-photo">Add photo</label>}
                <input
                  id="person-photo"
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    void onPhoto(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                {photoError && <span className="error-text" role="alert">{photoError}</span>}
                {draft.photo && (
                  <details className="photo-actions">
                    <summary aria-label="Photo actions">Photo <ChevronDown size={12} /></summary>
                    <div className="photo-meta">
                      <button type="button" className="link-btn" onClick={() => setViewing(true)}>
                        <Expand size={14} /> View
                      </button>
                      {draft.photoOriginal && (
                        <button type="button" className="link-btn" onClick={() => void adjustPhoto()}>
                          <Crop size={14} /> Adjust
                        </button>
                      )}
                      <button type="button" className="link-btn" onClick={removePhoto}>
                        Remove photo
                      </button>
                    </div>
                  </details>
                )}
              </div>
              <div className="name-fields">
                <label className="field">
                  <span className="field-label">First name</span>
                  <input
                    className="input"
                    value={draft.firstName}
                    autoFocus
                    autoComplete="off"
                    aria-invalid={nameError}
                    onChange={(e) => { setNameError(false); set({ firstName: e.target.value }); }}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Last name</span>
                  <input
                    className="input"
                    value={draft.lastName}
                    autoComplete="off"
                    aria-invalid={nameError}
                    onChange={(e) => { setNameError(false); set({ lastName: e.target.value }); }}
                  />
                </label>
                {(patronymic || draft.middleName) && (
                  <label className="field name-middle">
                    <span className="field-label">
                      {!patronymic ? 'Middle name' : draft.gender === 'female' ? "Husband's or father's name" : "Father's name"}
                    </span>
                    <input
                      className="input"
                      value={draft.middleName}
                      // What the tree says already; typing here replaces it.
                      placeholder={middleFromTree}
                      autoComplete="off"
                      onChange={(e) => set({ middleName: e.target.value })}
                    />
                  </label>
                )}
                {nameError && <span className="error-text name-middle" role="alert">Enter a first or last name to start your tree.</span>}
                <button type="button" className="spelling-toggle name-middle" aria-expanded={showGujarati} onClick={() => setShowGujarati(!showGujarati)}>
                  <Languages size={16} /> Gujarati spelling <ChevronDown size={15} />
                </button>
              </div>
            </div>

            {showGujarati && (
              <div className="field-row">
                <label className="field" lang="gu">
                  <span className="field-label">નામ</span>
                  <input
                    className="input"
                    value={guFirst ?? autoFirst}
                    autoComplete="off"
                    aria-label="First name in Gujarati"
                    onChange={(e) => setGuFirst(e.target.value)}
                  />
                </label>
                <label className="field" lang="gu">
                  <span className="field-label">અટક</span>
                  <input
                    className="input"
                    value={guLast ?? autoLast}
                    autoComplete="off"
                    aria-label="Last name in Gujarati"
                    onChange={(e) => setGuLast(e.target.value)}
                  />
                </label>
              </div>
            )}

            <div className="field-row identity-row">
              <div className="field">
                <span className="field-label">Gender</span>
                <select className="input" aria-label="Gender" value={draft.gender} onChange={(e) => set({ gender: e.target.value as Gender })}>
                  {GENDERS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                </select>
              </div>

              <div className="field">
                <span className="field-label">
                  Birth date <small>Year alone is fine</small>
                </span>
                <DateInput label="Born" value={draft.birthDate} onChange={(v) => set({ birthDate: v })} />
              </div>
            </div>

            <button type="button" className="more-btn" aria-expanded={showMore} onClick={() => {
              // Keep any invalid death date in view so it can be corrected.
              const invalid = formRef.current?.querySelector<HTMLInputElement>('.more-fields :invalid');
              if (showMore && invalid) return invalid.reportValidity();
              setShowMore(!showMore);
            }}>
              {showMore ? 'Fewer details' : 'More details'}
              {!showMore && <span>Birthplace, occupation, notes and more</span>}
              <ChevronDown size={17} />
            </button>
            {!showMore && deathError && <span className="error-text" role="alert">{deathError}. Check the date of death in More details.</span>}

            <div className="more-fields" hidden={!showMore}>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">
                    Surname at birth <small>- if it changed</small>
                  </span>
                  <input
                    className="input"
                    value={draft.birthName}
                    autoComplete="off"
                    onChange={(e) => set({ birthName: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Birthplace</span>
                  <input
                    className="input"
                    value={draft.birthPlace}
                    autoComplete="off"
                    onChange={(e) => set({ birthPlace: e.target.value })}
                  />
                </label>
              </div>

              <div className="field-row facts-row">
                <label className="field">
                  <span className="field-label">Occupation</span>
                  <input
                    className="input"
                    value={draft.occupation}
                    autoComplete="off"
                    onChange={(e) => set({ occupation: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Education</span>
                  <input
                    className="input"
                    value={draft.education}
                    autoComplete="off"
                    onChange={(e) => set({ education: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Blood group</span>
                  <select className="input" value={draft.bloodGroup} onChange={(e) => set({ bloodGroup: e.target.value })}>
                    <option value="">-</option>
                    {(BLOOD_GROUPS.includes(draft.bloodGroup) || !draft.bloodGroup ? BLOOD_GROUPS : [draft.bloodGroup, ...BLOOD_GROUPS]).map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="field-row is-death">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.deceased}
                    onChange={(e) => set({ deceased: e.target.checked })}
                  />
                  <span>Has passed away</span>
                </label>
                {draft.deceased && (
                  <div className="field">
                    <span className="field-label">Died</span>
                    <DateInput label="Died" value={draft.deathDate} onChange={(v) => set({ deathDate: v })} />
                    {deathError && (
                      <span className="field-note is-error" role="alert">
                        {deathError}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <label className="field">
                <span className="field-label">Notes</span>
                <textarea
                  className="input"
                  rows={3}
                  value={draft.notes}
                  placeholder="Stories, anything worth remembering"
                  onChange={(e) => set({ notes: e.target.value })}
                />
              </label>
            </div>
          </>
        )}

        {relation === 'partner' && (
          <label className="field">
            <span className="field-label">Relationship</span>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as UnionStatus)}>
              <option value="married">Married</option>
              <option value="partner">Partner</option>
              <option value="divorced">Divorced</option>
            </select>
          </label>
        )}

        {relation === 'child' && anchorPartners.length > 0 && (
          <label className="field">
            <span className="field-label">Other parent</span>
            <select className="input" value={otherParentId} onChange={(e) => setOtherParentId(e.target.value)}>
              {anchorPartners.map(({ person }) => (
                <option key={person.id} value={person.id}>
                  {displayName(person)}
                </option>
              ))}
              <option value="">Not in the tree</option>
            </select>
          </label>
        )}

        {soloSiblings.length > 0 && anchor && (
          <label className="check">
            <input type="checkbox" checked={shareParent} onChange={(e) => setShareParent(e.target.checked)} />
            <span>
              Also {listNames(soloSiblings)}'s parent
              <small> - keeps {shortName(anchor)} and {soloSiblings.length === 1 ? 'them' : 'the others'} full siblings</small>
            </span>
          </label>
        )}

        {soloChildren.length > 0 && anchor && (
          <label className="check">
            <input type="checkbox" checked={shareChildren} onChange={(e) => setShareChildren(e.target.checked)} />
            <span>
              Also {listNames(soloChildren)}'s parent
              <small> - {shortName(anchor)} is their only parent in the tree so far</small>
            </span>
          </label>
        )}

        {needsPlaceholders && (
          <p className="hint">
            <Info size={15} />
            <span>
              Siblings are linked through their parents. {shortName(anchor)} has none yet, so two placeholder parents
              will be added - you can fill them in later.
            </span>
          </p>
        )}

        {cropping && (
          <PhotoCropper
            source={cropping.source}
            view={cropping.view}
            onCancel={() => setCropping(null)}
            onSave={(photo, source, view) => {
              sources.current.add(source);
              // Stored now; if the dialog is cancelled instead, it's tidied away on a later visit.
              set({ photo, photoOriginal: keepOriginal(source), photoCrop: view });
              setCropping(null);
            }}
          />
        )}

        {viewing && draft.photo && (
          <PhotoViewer
            person={draft}
            onClose={() => setViewing(false)}
            onAdjust={
              draft.photoOriginal
                ? () => {
                    setViewing(false);
                    void adjustPhoto();
                  }
                : undefined
            }
            onChange={() => {
              setViewing(false);
              fileRef.current?.click();
            }}
          />
        )}

        <footer className="modal-foot">
          <button type="button" className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={mode === 'new' ? Boolean(deathError) : !tree.people[existingId]}
          >
            {spec.type === 'edit'
              ? 'Save'
              : spec.type === 'first'
                ? 'Start my tree'
                : mode === 'existing'
                  ? tree.people[existingId]
                    ? `Link ${shortName(tree.people[existingId])}`
                    : 'Choose someone'
                  : 'Add to tree'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
