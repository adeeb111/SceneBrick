export declare const LAST = "told.last";
/** Notes the last sentence a step kept ("Got it: …") and its turn (from its start to its end), so "forget that" knows
 *  what "that" is: what was made in that turn, wherever it was kept. A turn that keeps nothing ("when is the review?")
 *  leaves it in place, for two more turns: "forget that" after asking about a note still means the note. */
export declare function keptNow(text: string, since?: number, until?: number): void;
export declare const last: () => {
    text: string;
    since: number;
    until?: number;
    after?: number;
} | null;
/** The last sentence kept in this conversation, if any. */
export declare const lastKept: () => string | null;
