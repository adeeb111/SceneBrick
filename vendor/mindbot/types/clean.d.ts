export interface Worth {
    at: number; /** when it was last used */
    used?: number;
    hits?: number;
    wins?: number;
    pinned?: boolean;
}
export declare const RULES: {
    readonly halfLife: 30;
    readonly right: 0.7;
    readonly often: 0.3;
    readonly below: 0.18;
    readonly grace: 7;
    readonly archived: 30;
    readonly room: 400;
};
/** How useful a thing is now, 0 to 1. */
export declare function worth(x: Worth, now: number): number;
/** Never cleaned away: pinned, or right nearly always over many uses (rare in season, sure when it comes). */
export declare const proven: (x: Worth) => boolean;
/** Splits a store's own things into those that stay and those that go to the archive, and files the latter. `max`: the store's room. */
export declare function clean<T extends Worth>(kind: string, items: readonly T[], now: number, max?: number): {
    keep: T[];
    gone: number;
};
/** Takes back what was archived of a kind since a time (an answer got worse after a cleaning): they leave the archive. */
export declare function takeBack<T>(kind: string, since?: number): T[];
/** What waits in the archive, by kind. */
export declare const archived: () => Record<string, number>;
/** The second stage: what has been in the archive its 30 days goes for good. How many went (retention.ts). */
export declare function emptied(now: number): number;
