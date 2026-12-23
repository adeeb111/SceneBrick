import type { Reply } from '../chat-types';
import { type Book } from './build';
import { type Query } from './query';
/** Whether the last run left its question to a record's line (and clears it). */
export declare const leftToALine: () => boolean;
type Note = (s: string) => void;
/** The records of a company that belong in a set but give no amount of the kind asked (the code review of 902d5ca,
 *  H10): of the same company and kind of paper, in the time asked (undated ones too when no time is asked), not in the
 *  set, or in it read only in part. One check for every aggregate; a highest, a lowest, a count, a range, a spread, an
 *  outlier and "each time" are not known with any missing, a sum, an average, a list and a guess are suspected. */
export declare function missingOf(book: Book, recs: number[], S: {
    from: number;
    to: number;
} | null | undefined, usage?: boolean, leftOut?: (i: number) => boolean): RecT[];
/** The query, carried out over the book's events; undefined when the book doesn't settle it. */
export declare function run(Q: Query, book: Book, note: Note, now?: Date, _sel?: {
    one?: boolean;
}): Reply | undefined;
type RecT = Book['recs'][number];
export {};
