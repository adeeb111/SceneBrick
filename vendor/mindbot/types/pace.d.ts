export interface Hang {
    lateMs: number;
    doing: string;
    at: number;
}
/** Where a hold is told (the host's onHang); undefined stops telling. */
export declare function onHang(f: ((h: Hang) => void) | undefined): void;
/** MindBot starts something that may take a while: watched until the returned end() is called. `tell`: where a hold
 *  during it is told (else the page-wide onHang). Never throws. */
export declare function busy(what: string, tell?: (h: Hang) => void): () => void;
/** What MindBot is doing now, for the host's hang log ("answering", "indexing C:\…"). */
export declare const doingNow: () => string;
/** Gives the app's thread back for a moment when MindBot has held it for `most` ms since it last did: a long turn on a
 *  big case is then several short tasks, and the window paints and takes input between them. Called
 *  between the steps of a turn; costs nothing when the step before was short. */
export declare function breathe(most?: number): Promise<void>;
/** For background work no one waits on (reading files ahead): a step to await between small pieces of work, that
 *  rests so the work uses at most `share` of one core on average, as indexing does (restraint.ts maxDutyCycle). After
 *  `sliceMs` of work it rests worked × (1 − share) / share; `stop()` true ends the rest at once (a turn is waiting). */
export declare function shared(share?: number, sliceMs?: number, stop?: () => boolean): () => Promise<void>;
