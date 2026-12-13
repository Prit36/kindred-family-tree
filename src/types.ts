import type { CropView } from './lib/crop';

export type Gender = 'male' | 'female' | 'other';
export type UnionStatus = 'married' | 'partner' | 'divorced';

/** Dates are partial ISO strings: '', 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'. */
export interface Person {
  id: string;
  /** The given name alone: "Prit" */
  firstName: string;
  /**
   * Father's (a wife's: husband's) name, written in only where the tree can't say it -
   * see lib/names.ts. Otherwise ''.
   */
  middleName: string;
  lastName: string;
  /** Surname at birth when it differs from `lastName` (maiden name), or '' */
  birthName: string;
  gender: Gender;
  birthDate: string;
  deathDate: string;
  deceased: boolean;
  birthPlace: string;
  /** Small square JPEG data URL, or '' */
  photo: string;
  /** Id of the full-size photo `photo` was cropped from (see lib/photoStore.ts), or '' */
  photoOriginal: string;
  /** Where in that original the crop was taken, so it can be adjusted later */
  photoCrop: CropView | null;
  /** "O+", as written; '' when not known */
  bloodGroup: string;
  /** What they do: "Business", "Doctor MD Anesthetist" */
  occupation: string;
  /** How far they studied: "Std 12", "B.Com" */
  education: string;
  notes: string;
  /** Up to two parents */
  parentIds: string[];
}

export type PersonInput = Omit<Person, 'id' | 'parentIds'>;

/** A couple. Invariant: two people who share a child always have a union. */
export interface Union {
  id: string;
  a: string;
  b: string;
  status: UnionStatus;
}

export interface Tree {
  version: 1;
  name: string;
  people: Record<string, Person>;
  unions: Union[];
  /** The person relationships are described relative to ("me") */
  homeId: string | null;
  /**
   * How this family writes names in Gujarati where it differs from the automatic spelling:
   * a lowercase name ("katudiya") or whole name ("ramesh d.") → its Gujarati ("કટુડિયા").
   */
  spellings?: Record<string, string>;
  /**
   * Names follow the Gujarati custom (given name, father's or husband's name, surname):
   * the middle name is worked out from the tree. See lib/names.ts.
   */
  patronymic?: boolean;
  /** Who is asked to a function, worked out home by home (lib/circle.ts). */
  guests?: GuestList;
}

/** How much of a home an invitation asks: everyone, the couple (સજોડે), or one person. */
export type InviteFor = 'all' | 'couple' | 'one';

/**
 * A function's guest list: every home up to `reach` steps from the person it is for, with
 * exceptions. A home is known by its head's id.
 */
export interface GuestList {
  /** What the function is: "Vidhi's wedding" */
  name: string;
  /** Whose function it is, or null for "me" */
  centre: string | null;
  reach: number;
  /** Married sons counted in their parents' home */
  joint: boolean;
  /** Homes further out that are asked anyway */
  added: string[];
  /** Homes within reach that aren't asked */
  skipped: string[];
  /** Homes whose invitation has been given */
  given: string[];
  /** Homes not asked as a whole */
  only: Partial<Record<string, Exclude<InviteFor, 'all'>>>;
}

export type Relation = 'parent' | 'partner' | 'child' | 'sibling';
