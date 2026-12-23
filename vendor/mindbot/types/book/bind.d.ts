import { type Amount } from '../ontology';
import { nameWords } from './names';
import { type Span } from '../when';
import { type Rec } from './file';
import { type Book, type Ent } from './build';
import { type Ev } from './events';
/** The words of a phrase that name a record (names.ts: by the words' roles, no stop list). */
export { nameWords };
/** The words a phrase names files by, as the book can match them: each word as the files print it; a word no file
 *  prints, by the words of its service the files do print (domains/services.ts: "phone" printed as "wireless"); a word
 *  neither way, a word of the question, not of a name ("charge me", "send"), left out. */
export declare function namingWords(phrase: string, book: Book): string[][];
/** The words of a question bound to the events' columns where no file prints them: a word for a kind of document
 *  (doc), a word for a service (cat, domains/services.ts), the rest as printed words (namingWords). Undefined when a
 *  word is neither printed nor a column's word: nothing is dropped to answer about everything. */
export declare function byColumn(words: string[], book: Book): {
    ws: string[][];
    fits: (e: Ev) => boolean;
} | undefined;
export declare const spanOf: (phrase: string, now: Date) => Span | null;
/** The files a phrase names, best first; `one` when one fits best (or the newest of them, for "the last"). */
export declare function named(phrase: string, book: Book, now: Date, which?: (r: Rec) => boolean): {
    all: number[];
    one?: number;
};
/** The company a phrase names: by a name of its own or a short code a bank prints for it; else (with `byFiles`) by
 *  the files the phrase names, when a name of that company shares the start of a word of the phrase ("the plumber",
 *  Capital Plumbing). */
export declare function entityNamed(phrase: string, book: Book, now: Date, byFiles?: boolean): Ent | undefined;
/** A company a name a file prints names, though the file gives it as no party: the company of the files that print it. */
export declare function entityPrinted(name: string, book: Book): Ent | undefined;
/** A statement a phrase names: by its words, else by what kind of account it is ("bank statement": a chequing one). */
export declare function statementNamed(phrase: string, book: Book, now: Date): number | undefined;
export interface Row {
    i: number;
    t: number;
    a: Amount;
}
/** The bills of one company a phrase names, in date order, each with its own amount (a copy of one bill kept once). */
export declare function series(phrase: string, book: Book, now: Date, use?: boolean): {
    who: string;
    key: string;
    rows: Row[];
} | undefined;
export declare const monthKey: (t: number) => string;
export declare const monthSaid: (t: number) => string;
/** How to say when a record of a run is from: by the term it starts when each covers a year or so (a policy and its
 *  renewal), else by month. */
export declare const stampOf: (book: Book, rows: Row[]) => typeof monthSaid;
/** When the thing a phrase names happened, by its file: a date on a line with one of the phrase's words ("Service
 *  date: Jan 6, 2026" for "the visit"), else the first date the file gives near its top, else its own day. */
export declare function whenOf(r: Rec, phrase: string): {
    t: number;
    where: string;
} | undefined;
/** The moment a phrase names: its start ("the lease started"), its end ("the policy ended"), or all of it. */
export declare function momentOf(phrase: string, book: Book, now: Date): {
    i: number;
    s: {
        from: number;
        to: number;
    };
    name: string;
} | undefined;
/** The words a statement line must have to be a company's: the first two words of its own name ("NO FRILLS"). */
export declare const markOf: (name: string) => string[];
