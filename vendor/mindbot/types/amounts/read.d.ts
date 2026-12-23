import * as X from '../exact';
export type Num = X.Num;
/** A length of time keeps its months apart: a month is no fixed number of days. */
export interface Amount {
    k: 'amount';
    kind: string;
    v: Num; /** in the kind's base unit */
    base: Num;
    months?: Num;
    unit: string;
    per?: Amount;
}
export interface Clock {
    k: 'clock';
    min: number; /** am or pm was said, or it can only be one */
    sure: boolean;
}
export interface Day {
    k: 'date';
    y: number | null;
    mo: number;
    d: number | null;
}
export interface Count {
    k: 'count';
    v: Num;
    pct?: boolean; /** a share, "half of" */
    part?: boolean;
}
export type Value = Amount | Clock | Day | Count;
export interface Found {
    v: Value;
    at: number;
    end: number;
    said: string;
}
export declare const n: (x: number | string) => Num;
/** A number said in digits or in words ("1,200", "twenty-one", "a hundred"), or null. */
export declare function number(s: string): Num | null;
/** One amount of one unit, or null when the word is no unit. */
export declare function amount(v: Num, word: string): Amount | null;
/** Every value of a text, in order; parts of one amount ("5 feet 10 inches", "2 weeks and 3 days") are one. */
export declare function valuesIn(text: string): Found[];
/** Two amounts of one kind together, in the first one's unit. */
export declare function plus(a: Amount, b: Amount, sign?: 1 | -1): Amount;
/** Whether a length of time is a fixed one, or counts in months. */
export declare const fixed: (a: Amount) => boolean;
/** An amount in another unit, or null when they are not the same kind. */
export declare function into(a: Amount, unit: string): Num | null;
export declare const unitSaid: (u: string, v: Num) => string;
export declare const numSaid: (v: Num) => string;
export declare const moneySaid: (v: Num, sign: string) => string;
export declare const clockSaid: (min: number) => string;
export declare const monthName: (mo: number) => string;
export declare const daySaid: (d: Day) => string;
export declare const amountSaid: (a: Amount) => string;
/** A length of time in the units people say it in: "1 hour 45 minutes". */
export declare function spanSaid(sec: number): string;
export declare const leap: (y: number) => boolean;
export declare const daysIn: (y: number, mo: number) => number;
export declare const real: (d: Day) => boolean;
/** A day moved by a length of time: whole months by the calendar (the last day when a month is too short), then days. */
export declare function move(d: Day, by: Amount, sign: 1 | -1, year: number): {
    day: Day;
    short: boolean;
} | null;
export declare const dayNo: (d: Day, year: number) => number;
export { X };
