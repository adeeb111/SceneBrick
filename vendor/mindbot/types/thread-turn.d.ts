/** A message heard in the thread, masked as thread.ts masks it. Returns how long it was since the one before. */
export declare function hear(text: string, now?: number, keep?: boolean): Promise<number>;
/** The turn heard at its start; `keep` false when it may hold a secret (nothing of it kept). What it gives back is
 *  given to turnDone. */
export declare function heardTurn(text: string, keep: boolean, now?: number): Promise<{
    at: number;
    gap: number;
}>;
/** The turn heard where it starts: one reader of secrets decides (when unsure, nothing of it is kept), and a turn that
 *  keeps nothing (a crisis) is taken out again by turnDone. */
export declare function heardStart(text: string): Promise<{
    at: number;
    gap: number;
}>;
/** How long you were away before this turn, when the turn was heard at its start (undefined: hear it now). */
export declare const turnGap: () => number | undefined;
/** The turn is over. `kept` false (a crisis, harm, a walk-out: nothing kept): what was said in it is taken out again. */
export declare function turnDone(was: {
    at: number;
}, kept: boolean): Promise<void>;
