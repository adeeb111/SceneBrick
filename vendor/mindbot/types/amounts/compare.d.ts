import { type Amount, type Clock, type Day, type Num, type Value } from './read';
export interface Worked {
    text: string;
    why: string;
}
export declare const TOLD = "Worked out from the amounts you told me.", SUM = "Worked out: units, times and the calendar, exactly.";
export declare const w: (text: string, why?: string) => Worked;
export declare const yes: (ok: boolean, text: string) => string;
export declare const told: (...said: (readonly string[] | string)[]) => string;
export interface Cmp {
    word: string;
    prop: string;
    dir: 1 | -1;
    est: boolean;
    at: number;
}
/** The word a question compares with ("taller", "the cheapest", "more than"): what it measures, and which way. */
export declare function comparing(q: string): Cmp | null;
export declare const scale: (v: Value, year: number) => {
    kind: string;
    x: Num;
    loose: boolean;
} | null;
export declare const valueSaid: (v: Value) => string;
export declare function gap(a: Value, b: Value): string | null;
/** A day after a length of time from another, in words: the day it is, and the last day when it counts up to it. */
export declare function ends(start: Day, dur: Amount, year: number, what: string): string | null;
export declare const SINGLE: (v: Value) => v is Clock | Day;
export declare const The: (s: string) => string;
