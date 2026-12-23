import type { Doc } from '../find';
import { type Why } from '../who-is-who';
import { type Rec, type Line } from './file';
import { type Ev, type Columns } from './events';
/** An entity of the book: one company or person, by every name the files give it. */
export interface Ent {
    key: string;
    name: string;
    names: string[];
    accounts: string[];
    files: number[];
    why: Why[];
    joined?: string;
    codes: string[];
}
export interface Book {
    v: 4;
    fp: string;
    recs: Rec[];
    lines: Line[];
    ents: Ent[];
    toks: Tok[];
    alias: [string, string, 'linked' | 'suspected'][];
    ev: Columns; /** the words most statement lines print, whoever they pay (boilerOf) */
    boiler: string[];
}
declare const DAY = 86400000;
export declare function codeFits(w: string, name: string): boolean;
export interface Tok {
    key: string;
    lines: number[];
    ent?: string;
    conf?: 'linked' | 'suspected';
    score: number;
    why: string[];
}
export declare const boilerOf: (lines: Line[]) => Set<string>;
/** A statement line's merchant token: its first three words that name a payee (boilerOf left out). */
export declare const keyOf: (p: Line, boiler?: Set<string>) => string;
export declare function fingerprint(docs: Doc[]): string;
export declare function build(docs: Doc[]): Book;
/** The book's events, as objects, made once per book from its columns. */
export declare function eventsOf(b: Book): Ev[];
/** The book of these files: the one held, else the one kept in the store when the files are the same, else built now
 *  and kept. */
export declare function bookOf(docs: Doc[]): Book;
/** Build the book now and keep it: the step after study (index.ts), so the first question finds it ready. */
export declare function keep(b: Book): Book;
/** A forget: the book goes, and is built again without the forgotten file when next needed. */
export declare function dropBook(): void;
/** How a rec's day falls: in a span, or not. */
export declare const inSpan: (t: number | undefined, s: {
    from: number;
    to: number;
}) => boolean;
export { DAY };
