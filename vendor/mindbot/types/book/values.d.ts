export type Val = {
    t: 'money';
    v: number;
    cur?: string;
    at: number;
    end: number;
} | {
    t: 'qty';
    v: number;
    unit: string;
    at: number;
    end: number;
} | {
    t: 'date';
    v: number;
    at: number;
    end: number;
} | {
    t: 'range';
    from: number;
    to: number;
    at: number;
    end: number;
} | {
    t: 'id';
    v: string;
    at: number;
    end: number;
} | {
    t: 'num';
    v: number;
    at: number;
    end: number;
};
export type Order = 'dmy' | 'mdy' | undefined;
export declare const UNITS: [RegExp, string][];
export declare const UNIT_WORD: string;
export declare const unitOf: (w: string) => string | undefined;
/** How a document writes numeric dates: day first when one can only be read that way, month first likewise, else not
 *  known (and such dates are not read: unknown beats wrong). */
export declare function orderOf(text: string): Order;
/** Every value in a piece of text, left to right, none overlapping. `year` is the document's, for a date printed
 *  without one inside a range or beside a dated one. */
export declare function valuesIn(s: string, order: Order, year?: number): Val[];
