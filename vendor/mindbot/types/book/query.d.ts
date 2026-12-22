import { type Span } from '../when';
import { type VerbRel } from '../verb-map';
export type Measure = 'billed' | 'due' | 'paid' | 'received' | 'usage' | 'party' | 'coverage' | 'date' | 'gap';
export type Agg = 'frame' | 'rank' | 'unpaid' | 'one' | 'sum' | 'avg' | 'max' | 'min' | 'list' | 'next' | 'count' | 'range' | 'spread' | 'outlier' | 'each' | 'diff';
/** Two things asked about together. */
export type Rel = 'same' | 'overlap' | 'before' | 'after' | 'inside' | 'either' | 'when' | 'at' | 'more' | 'less' | 'first' | 'between' | 'paid-which' | 'bills-paid' | 'paid-with' | 'on-statement' | 'merchants' | 'months' | 'years' | 'code';
export interface Query {
    q: string;
    m: Measure;
    agg: Agg;
    /** a unit of use asked for ("kWh") */
    unit?: string;
    /** the account or statement named, and the words left that name who or what */
    acct?: string;
    words: string[];
    /** a code as a bank prints it, an amount, a record's number */
    code?: string;
    amount?: number;
    num?: string;
    span?: Span | null;
    /** the date a bill is read by: what it covers (none said), the day it is dated, the end of what it covers */
    basis?: 'issue' | 'end';
    /** the newest one only */
    last?: boolean;
    /** the word the question calls the amount by ("fee", "premium", "rent") */
    noun?: string;
    /** a relation, its two sides, and its other words: a second relation ("before or after"), the time both are in
        ("which came first in September"), the unit of a gap, a change's two times */
    rel?: Rel;
    a?: string;
    b?: string;
    c?: string;
    d?: string;
    gapUnit?: 'days' | 'weeks' | 'months';
    /** the things a sum joins ("the parts plus the labour") */
    parts?: string[];
    /** rising (each time, a change) */
    up?: boolean;
    /** a counted plural, "my two policies": the records found must be that many */
    count?: number;
    /** the one picked by its place in time, "the third payment": 1 the first, -1 the last (Fable 5.2's exam 2 review, the
        Ask tree's pick) */
    nth?: number;
    /** the type of answer the question asks for (wantOf): what the answer is checked against before it is given */
    want?: Want;
    /** a date asked is the day a record is due ("when is the Acme invoice due?"), not the day it is dated */
    dueDay?: true;
    /** the last or first few, "my last two payments": that many, from the newest or the oldest (the code review of
        902d5ca, C5) */
    take?: {
        n: number;
        end: boolean;
    };
    /** what the question leaves out, "excluding March", "other than Hydro": the times and the names it takes out */
    except?: {
        spans: Span[];
        words: string[];
        said: string;
    };
    /** only amounts past or short of one, "bills over $100"; `open`: that very amount counts too, "at least $100" */
    limit?: {
        over: boolean;
        n: number;
        open: boolean;
    };
    /** only what comes again and again, "my recurring bills" */
    regular?: true;
    /** whose bills went up or down the most, from one time to another (none said: from each one's first to its last) */
    change?: {
        up: boolean;
        least: boolean;
        from?: Span;
        to?: Span;
    };
    /** the stretches of the question its slots read: a value word outside them is unplaced and closes it (C5) */
    used: [number, number][];
    /** the time the question was read at, which its words of time are read by */
    now?: number;
    /** two or more asks joined, "how much ..., and when ...": each its own Query, the later of the first's set when it
        names none of its own; and two sets compared, "more ... in the winter bills than the summer ones" (H15) */
    asks?: Query[];
    compare?: {
        more: boolean;
        a: Query;
        b: Query; /** by how much is asked, not whether */
        by?: true;
    };
    /** the time an amount is asked for, "a month": a yearly premium is a twelfth of it */
    per?: 'month' | 'year';
}
/** One record asked by itself, "the invoice", "my last bill": its own total, never a sum of several. */
export declare const ONE_ASKED: RegExp;
export declare const PAYCHEQUE: RegExp;
export declare function plainAsk(text: string): string;
export type Want = 'days' | 'date' | 'count' | 'who' | 'yes' | 'money' | 'use';
/** What the answer must be, by the question's own shape, and the role its verbs give money (verb-map.ts). */
export declare function wantOf(q: string): {
    want?: Want;
    role?: VerbRel;
};
export declare const SLOTS: {
    amount(q: string): number | undefined;
    code(q: string): string | undefined;
    acct(q: string): string | undefined;
    unit(q: string): string | undefined;
    measure(q: string, rel: Partial<Query> | undefined, who: boolean, unit: string | undefined): Measure | undefined;
    agg(q: string, m: Measure, rel: Partial<Query> | undefined): Agg;
    span(q: string, rel: Partial<Query> | undefined, agg: Agg, now: Date): Span | null;
    limit(q: string): Query['limit'];
    change(q: string, now: Date): Query['change'];
    num(q: string): string | undefined;
    parts(q: string): string[];
};
export declare function readQuery(text: string, now: Date): Query | undefined;
export declare const OPERATORS: RegExp[];
