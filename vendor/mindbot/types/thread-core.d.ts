export type Kind = 'good_news' | 'plan' | 'setback' | 'receiving';
export interface Turn {
    at: number;
    text: string;
}
export interface Open {
    id: string;
    kind: Kind;
    said: string;
    topic: string;
    at: number;
    asked?: boolean;
    done?: boolean;
}
export interface Thread {
    turns: Turn[];
    open: Open[];
    lastSeen?: number; /** "it's fixed" when two things fit: which, asked */
    pending?: {
        good: boolean;
        ids: string[];
        at: number;
    }; /** you said not to keep what we talk about */
    off?: boolean;
    /** how long you were away, kept until a greeting reads it (the first turn back need not be a hello) */ away?: number;
    /** the follow-up just asked ("Did your car get sorted?"), so a bare yes or no answers it */ asked?: {
        id: string;
        at: number;
    };
}
export declare function load(now?: number): Thread;
export declare function save(t: Thread): boolean;
export declare function forgetThread(): void;
/** Forgets what you said that `hit` finds (words since redacted from a file; a turn by when it was heard): those lines
 *  go, and what was to be asked about them. False when they could not be written out of this computer's copy. */
export declare function forgetSaid(hit: (text: string, at?: number) => boolean): boolean;
/** One of your messages, kept in the thread, already masked (thread.ts masked; thread-turn.ts hear, which loads the
 *  masking only for a message that may need it). Returns how long it was since the one before (for "welcome back").
 *  `keep` false: you were here, but nothing of what you said is kept (a secret told). */
export declare function heardMasked(text: string, now?: number, keep?: boolean): number;
/** "Don't keep what we talk about" (Memory): nothing is kept from then on, and what was kept is deleted. */
export declare function keepThread(on: boolean): void;
/** Once, when you come back after a while (6 hours or more): how one thing you told Ask went. Never a loss, never twice,
 *  nothing older than 2 weeks. */
export declare function callback(gap: number, now?: number): string | null;
/** Whether a follow-up was asked in the last 10 minutes, so a short reply may answer it (thread-answer.ts reads the
 *  reply, loaded only then). */
export declare const askedLately: (now?: number) => boolean;
