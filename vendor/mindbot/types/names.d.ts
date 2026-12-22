import type { Doc } from './find';
import type { Reply } from './chat-types';
/** One line read as a name (or two names) and a value. */
export interface Pair {
    names: string[];
    said: string;
    value: string;
    sig: string;
    where: string;
    text: string; /** named by the words of a sentence, not by a label */
    loose?: true;
}
export declare const key: (s: string) => string;
/** What kind of value it is, by its shape alone: money, a date, a number with its unit, a code by its letters, words. */
export declare function shape(v: string): string;
/** The name and value a line gives on its own, or null when it is no such line. */
export declare function pairOf(line: string, where?: string): Pair | null;
/** Every name and value a document gives, as papers lay them out: on one line, in the cells of a row ("Total | | $9"),
 *  the name above its value, or a heading over a column of one row; a longer table gives each row's cell by the row's
 *  first cell and the column's heading. */
export declare function pairsOf(d: Doc): Pair[];
export declare function tiesIn(text: string): {
    a: string;
    b: string;
    same: boolean;
}[];
interface Name {
    files: number;
    sigs: Map<string, number>;
    alone: number;
    beside: Map<string, number>; /** the least and most of its values, a number or a date */
    lo?: number;
    hi?: number;
}
export interface Names {
    names: Map<string, Name>;
    told: Map<string, number>;
    against: Map<string, number>; /** what you said yourself: never outweighed */
    yours: Set<string>;
}
/** What one document shows: each name with its value, and the names its sentences say are one or are not. Read once, when
 *  it is studied, and kept as that (stages/scholar.ts), never read again from its text. */
export interface Shown {
    pairs: Pair[];
    ties: {
        a: string;
        b: string;
        same: boolean;
    }[];
}
export declare const shownIn: (d: Doc) => Shown;
/** What the documents show of every name in them, and what you said of names (`said`), which counts before any of them. */
export declare function read(docs: Iterable<Shown>, said?: readonly string[]): Names;
/** Whether documents show two names to be two fields. */
export declare const differ: (n: Names, a: string, b: string) => boolean;
export interface Tie {
    how: 'learned' | 'guess';
    files: number;
}
/** Every name that is the same field as `name`, as far as the documents show, with how surely. A chain of names
 *  ("turbidity" told as "TRB", "TRB" told as "haze index") is as sure as its weakest tie. */
export declare function sameAs(n: Names, name: string): Map<string, Tie>;
/** Files that must show a fit, never printed together, before it is learned rather than guessed (fail review a); only
 *  for a value whose shape says what it measures (lineFor). */
export declare const PROMOTE = 8;
export interface Found {
    pair: Pair;
    how: 'printed' | 'learned' | 'guess';
    files: number; /** learned by fitting, never printed together */
    fit?: true;
}
/** The line of a document that holds the field asked by `name`; 'none' when the name is a known field and the document
 *  has no line for it; null when the name is none that was ever read. */
export declare function lineFor(ps: Pair[], name: string, n: Names): Found | 'none' | null;
export declare const kindFits: (asked: string, sig: string) => boolean;
/** "What is the turbidity in sample-12.txt?": the field asked, of the one file named; null when it is not that. */
export declare function asked(text: string, docs: readonly Doc[]): {
    name: string;
    doc: Doc;
} | null;
/** The answer, said as surely as it is known. */
export declare function reply(a: {
    name: string;
    doc: Doc;
}, f: Found | 'none'): Reply;
export {};
