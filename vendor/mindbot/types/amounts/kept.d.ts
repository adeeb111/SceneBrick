interface Kept {
    said: {
        t: string;
        at: number;
        p?: 1;
    }[];
}
export declare const load: () => Kept;
export declare const save: (k: Kept) => void;
/** Keeps plain sentences as they were said; one said again is the newest. */
export declare const hear: (ts: readonly string[], at?: number) => void;
/** Each sentence kept, with how to forget it (forget-told.ts). */
export declare const amountsSaid: () => {
    said: string;
    at: number;
    undo: () => boolean;
}[];
/** Each sentence for the list of what was told (told-made.ts). */
export declare const amountsListed: (out: {
    at: number;
    words: string[];
    undo: () => boolean;
}[]) => void;
export {};
