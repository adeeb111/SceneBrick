export type TV = 'true' | 'false' | 'unknown' | 'conflicting';
export declare const tv: (b: boolean | undefined | null) => TV;
/** Not: for and against swap (true and false swap; unknown and conflicting stay). */
export declare const not: (x: TV) => TV;
/** And: for when every one is for; against when any is against. */
export declare function and(xs: Iterable<TV>): TV;
/** Or: for when any is for; against when every one is against. */
export declare function or(xs: Iterable<TV>): TV;
/** A truth value with what it rests on, kept apart from it. */
export interface Judged {
    value: TV;
    conflict: boolean;
    complete: boolean;
}
/** Several conditions together: their logical and, whether any rests on a conflict, and whether all were carried out. */
export declare function judgeAll(xs: TV[], complete?: boolean): Judged;
/** Fit to act on: true, on no conflict, with every check carried out. */
export declare const actionable: (j: Judged) => boolean;
