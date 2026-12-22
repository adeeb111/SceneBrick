import { type Doc, type Passage } from './find';
import type { Reply } from './chat-types';
import { type Span } from './when';
/** The date a record gives itself (issued, else the end of what it covers), never a day still to come and never when
 *  the file last changed: what tells copies of one record apart when only their own words count. */
export declare function ownDate(d: Doc, now?: number): number | undefined;
/** A record's day as a person says it: "Jan 24, 2026". */
export declare const dayLabel: (n: number) => string;
/** "Which one?" (records.ts whichReply), saying what tells the files apart: of more than three, who they are from (the
 *  likeliest first); of a few from the same company and month, a line of their own that differs, not that month again. */
export declare const askWhich: (xs: {
    d: Doc;
    line?: {
        where?: string;
        page?: number;
    };
}[], what: string, q?: string) => Reply;
export declare function pointedAt<T extends {
    d: Doc;
}>(xs: T[], q: string, note?: (s: string) => void): T[];
/** Whether a file is a form with the field left blank ("Account number: ____"): one to fill in, not a record of it. */
export declare const blank: (d: Doc, label: RegExp) => boolean;
/** A value kept hidden ("Account number: [hidden]"): said to be hidden. */
export declare function hidden(field: string, name: string, note: (s: string) => void): Reply;
/** A standing agreement asked of as it stands ("when does our lease run out", "how much is rent"): of contracts with
 *  different parties, the newest is the one in force. Not when the question names a year or asks of the past. */
export declare const inForce: (xs: {
    d: Doc;
}[], q: string) => boolean;
/** The line of the record meant, among records from several companies with the same line: the one the question
 *  points at (`all`, narrowed from `all0`), or the agreement in force; undefined when neither tells them apart. */
export declare function meantLine(ps: Passage[], top: Passage, all0: {
    d: Doc;
    text: string;
}[], all: {
    d: Doc;
    text: string;
}[], question: string, note: (s: string) => void): {
    ps: Passage[];
    lead: string;
} | undefined;
/** Records from several companies with the same line: the line of the one meant, or which one is asked. */
export declare function acrossCompanies(ps: Passage[], top: Passage, all0: {
    d: Doc;
    text: string;
}[], question: string, note: (s: string) => void): {
    ps: Passage[];
    lead: string;
} | {
    ask: Reply;
} | undefined;
/** Records of a field that nothing tells apart: which one is asked. */
export declare function askWhichOf(which: {
    d: Doc;
    line?: {
        where: string;
        page?: number;
        text: string;
    };
}[], field: string, unsaid: string, note: (s: string) => void): Reply;
/** A month or so asked ("in December 2025") of records that each say the stretch they cover: the ones whose stretch
    is in it, when any is; else all of them, as they were. A bill written on December 2 for November is November's. */
export declare function ofStretchAsked<T extends {
    d: Doc;
}>(xs: T[], s: Span, note: (s: string) => void): T[];
export declare const itemPrice: (q: string, docs: Doc[], note: (s: string) => void) => {
    p: Passage;
    lead: string;
} | undefined;
/** The price for one, or which one is asked when copies of the record disagree and nothing picks one. */
export declare function priceOfOne(q: string, docs: Doc[], note: (s: string) => void, score?: number): {
    p: Passage;
    lead: string;
} | {
    ask: Reply;
} | undefined;
/** A name that is only a time ("December 2025") is said by a reply whose cited file gives a date in it. */
export declare function timeHeld(n: string, said: string): boolean;
/** The line found, in copies of its record that nothing tells apart (no date of their own, or the same date), with
    other values: "1,500 files" that hold three Visa statements each with a Netflix line at another amount. Which one
    is asked, never the three amounts said flat. */
export declare function alikeAsk(own: Doc[], d: Doc, line: string, note: (s: string) => void, q?: string): {
    ask: Reply;
    d?: undefined;
} | {
    d: Doc;
    where: string;
    page?: number;
    text: string;
    n: number;
    when: string;
    ask?: undefined;
} | undefined;
