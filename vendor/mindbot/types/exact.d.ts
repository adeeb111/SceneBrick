/** A number: exact as n/d (d > 0, lowest terms), or near as a floating-point value. */
export type Num = {
    n: bigint;
    d: bigint;
} | {
    f: number;
};
/** Why a sum has no answer: what went wrong, said plainly. */
export declare class NoValue extends Error {
}
declare const ZERO: {
    n: bigint;
    d: bigint;
};
/** n/d in lowest terms, the sign on n. */
export declare function frac(n: bigint, d: bigint): Num;
export declare const isExact: (x: Num) => x is {
    n: bigint;
    d: bigint;
};
export declare const toFloat: (x: Num) => number;
/** "12", "-0.005", "1.5e-9", "1/3": read exactly. Null when it is not a number. */
export declare function parseNum(s: string): Num | null;
export declare function add(a: Num, b: Num): Num;
export declare function neg(a: Num): Num;
export declare const sub: (a: Num, b: Num) => Num;
export declare function mul(a: Num, b: Num): Num;
export declare function div(a: Num, b: Num): Num;
export declare const isZero: (a: Num) => boolean;
export declare const sign: (a: Num) => number;
export declare const compare: (a: Num, b: Num) => number;
export declare function pow(a: Num, b: Num): Num;
export declare function sqrt(a: Num): Num;
/** Rounded to `places` decimal places, halves away from zero (as a spreadsheet's ROUND). */
export declare function round(a: Num, places: number): Num;
/** The floor of a/b times b taken from a: the remainder, with the divisor's sign (as a spreadsheet's MOD). */
export declare function mod(a: Num, b: Num): Num;
/** How a number is shown: a whole number in all its digits (up to 40, else as 1.234e300); a fraction that ends in
 *  decimals as all of them (up to 20 places); else to fifteen significant digits. */
export declare function show(a: Num): string;
/** The number written so parseNum reads it back exactly ("1/3", "-7", "0.5"): for keeping a result to go on from. */
export declare function keepText(a: Num): string;
export { ZERO };
