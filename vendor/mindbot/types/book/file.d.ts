import type { Amount } from '../ontology';
import { type Doc } from '../find';
import { type Order } from './values';
export type Money = Amount;
export interface Parts {
    net?: Money;
    own?: Money;
    newc?: Money;
    due?: Money;
    paid?: Money;
    prev?: Money;
    use?: {
        n: number;
        unit: string;
        where?: string;
    };
    rate?: Money;
    rateLine?: string; /** a table's rows, each its own day's charge or use (read.ts) */
    rows?: {
        day: number;
        charge?: Money;
        use?: {
            n: number;
            unit: string;
        };
        where: string;
    }[]; /** the lines that each price one thing, with their words */
    items?: (Money & {
        words: string;
    })[];
}
/** A file, as the book keeps it. */
export interface Rec {
    path: string;
    name: string;
    /** a statement of an account, a lease, or any other record */
    kind: 'statement' | 'lease' | 'record';
    /** what the file says it is (invoice, receipt, statement...) */
    says: string;
    day?: number;
    span?: [number, number];
    /** what it covers, apart from the day it is dated: a bill's service or reading period, a policy's or a lease's term */
    svc?: [number, number];
    /** the day it says it is due */
    dueOn?: number;
    /** the line its due date is on */
    dueWhere?: string;
    /** a record of cover that runs over a term (a policy, a lease, a plan, a membership), not a bill for a period */
    cover?: boolean;
    total?: Money;
    parts: Parts;
    /** the words of its name and opening lines, and of its body (first five letters of each) */
    head: string[];
    body: string[];
    /** lines with a date: their words and the date */
    dated: {
        w: string[];
        t: number;
        where: string;
    }[];
    /** whether it shows money at all */
    money: boolean;
    /** a table of an account's moves (table.ts): whether the account is a card */
    card?: boolean;
    /** the time its own amount is for, when its words say one: a premium a year, a rent a month */
    per?: 'month' | 'year';
    /** its first lines, to know a statement's kind of account */
    top: string;
    /** the entity it is from (build.ts) */
    e?: string;
    /** its amounts seen, placed by a role, left unknown (read.ts): under 100% placed is a record read in part */
    read?: {
        seen: number;
        placed: number;
        unknown: number; /** past a limit on how much of one file is read */
        partial?: boolean; /** the limits on what is kept that this file reached */
        capped?: string[]; /** an amount left unplaced, or the document's arithmetic failed (read.ts) */
        incomplete?: boolean;
        identity?: 'held' | 'failed' | 'none';
    };
    /** the identifiers it prints (accounts, policies, invoices), as upper-case letters and figures */
    ids?: string[];
}
/** A statement line, read as a payment. */
export interface Line {
    s: number;
    t: number;
    l: string;
    where: string;
    a: string;
    v: number;
    cur: string;
    words: string[];
    digits: string[];
    into: boolean;
    e?: string;
    bill?: number;
    said?: string; /** the balance it leaves, when the line prints one */
    bal?: number;
    /** who it is to or from rests on its short code's letters alone: no account number, no word of the name in full, no
     *  amount a bill of that company asks (said as a suspicion, never as known) */
    weak?: boolean;
}
/** The parts of a file that are read: its first `n`, and past them while they come to less than `chars` characters, so
 *  a file of short lines is read as far as one of long pages. */
export declare function readUpTo(d: Doc, n?: number, chars?: number): Doc['units'];
export declare const key4: (w: string) => string;
export declare const cents: (a: string) => number;
export declare function normDoc(d: Doc, given?: Order): Doc;
/** One file, read once: its values by their cells' labels and the arithmetic between them (read.ts), the record's
 *  fields chosen from those, and how many of its amounts were left unplaced (coverage). */
export declare function readFile(d0: Doc): Rec;
/** A statement's lines, each read as a payment: the date, who it is to or from (the words and digits left once the
 *  bank's own words are taken out), the amount (the first on the line: a balance column comes after), and whether
 *  money came in. A line's date may be a month's name and a day ("Jan 15"), a month and day in figures ("04/08") or a
 *  full date; the year is the statement period's. Whether money came in is read, best first, from the running balance
 *  (the balance after the line against the one before it), else a credit mark ("CR", a minus sign), else the
 *  line's words. */
export declare function linesOf(d0: Doc, s: number, day: number | undefined, span?: [number, number]): Line[];
