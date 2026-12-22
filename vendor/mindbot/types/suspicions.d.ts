export interface Suspicion {
    kind: string; /** what it is about: an entity key */
    who: string; /** the period it is about ("2026-2") */
    month: string;
    said: number;
    came?: number;
    hit?: boolean; /** the files it was worked out from, and the file that settled it */
    from?: string[];
}
/** Keep a guess (once for what it is about: the newest guess stands). */
export declare function suspect(s: Suspicion): void;
/** The record a guess was about has come: mark the guess right or wrong. */
export declare function settle(who: string, month: string, came: number, path?: string): void;
/** How often a kind of guess was right, of those checked. */
export declare function hitRate(kind: string): {
    hits: number;
    checked: number;
} | undefined;
/** A file is forgotten: every guess worked out from it, or checked against it, goes too. How many went. */
export declare function dropSuspicionsOf(same: (path: string) => boolean): number;
export declare const forgetSuspicions: () => void;
