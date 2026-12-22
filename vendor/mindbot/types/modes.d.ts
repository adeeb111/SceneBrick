export type Mode = 'dormant' | 'normal' | 'learning' | 'deep-study';
/** Each mode's budget for MindBot's own added memory, in megabytes. */
export declare const BUDGET_MB: Readonly<Record<Mode, number>>;
/** The current mode, its budget, and since when (milliseconds since the epoch). */
export interface ModeInfo {
    mode: Mode;
    budgetMb: number;
    since: number;
}
/** A module that loads something only one mode needs registers how to let it go when that mode ends (in any MindBot). */
/** Asks the host's garbage collector, when the host exposed one, for a collection that gives memory back. */
export declare function reclaim(): void;
/** How much the heap may grow over a conversation before a turn's end asks for a collection that gives memory back. */
export declare const TIDY_MB = 4;
/** After a turn: once the heap has grown by more than TIDY_MB since the last collection that gave memory back, asks
 *  for one (only where the host exposed the collector, in Node), in the first quiet spell (QUIET_MS with no turn), never
 *  inside a turn: a collection like this costs about 40 ms, and a conversation of quick questions would pay it on
 *  nearly every turn. A conversation that moves from subject to subject leaves what each answer built
 *  as garbage, and the engine keeps the memory it grew into until such a collection gives it back: across many
 *  subjects, +35 MB without it, +24 MB with it (docs/PERFORMANCE.md). Only a heap grown by HARD_MB is collected as
 *  the next turn starts, so turns sent back to back without a pause still stay inside the budget. */
export declare function tidy(waiting: () => boolean): void;
/** How long with no turn counts as a quiet spell, for the collection tidy() asks for. */
export declare const QUIET_MS = 1500;
/** How much the heap may grow before the next turn collects first, quiet spell or not. The same as TIDY_MB: in a
 *  conversation of turns sent back to back, the garbage of what each answer built otherwise grows the engine's young
 *  generation from 4 to 16 MB and keeps it there (+12 to 14 MB resident while answering, measured 15 December 2026:
 *  the budget tests went from about +44 to +31 MB own). The collection runs before the turn starts working, so it
 *  never holds the thread after a reply is shown. */
export declare const HARD_MB = 4;
/** A turn starts: what is owed waits for the next quiet spell, unless the heap has grown by HARD_MB (turns back to back
 *  that never pause). */
export declare function settleOwed(): void;
/** Whether every MindBot is dormant (what modules share may then be let go). */
export declare const allDormant: () => boolean;
/** One MindBot's mode. */
export declare class ModeState {
    mode: Mode;
    since: number;
    /** the ceilings the governor holds this MindBot to, by mode (megabytes) */
    budgets: Record<Mode, number>;
    constructor(budgets?: Partial<Record<Mode, number>>);
    info(): ModeInfo;
    set(next: Mode): void;
    /** A turn starts: normal. (A learning pass outside the turn line steps back on its own; normal is the stricter.) */
    beginTurn(): void;
    /** This MindBot's quiet spell ended: dormant, and when every MindBot is, what modules share is let go. */
    quiet(): void;
    /** Starts learning (or deep study) and returns how to end it, or null when it may not start now. */
    beginLearning(deep: boolean, turns: number, busy: boolean): (() => void) | null;
    /** Tests: back to dormant, without releasing anything. */
    reset(): void;
    /** A MindBot let go for good (no longer counted). */
    close(): void;
    /** Counted again (MindBot.turnOn after turnOff) */
    open(): void;
}
/** Where the shared state is now (read-only). */
export declare const modeInfo: () => ModeInfo;
/** A turn starts (shared state). */
export declare function beginTurn(): void;
/** Whether learning may start now: no turn running or waiting, and the host not busy. */
export declare const mayLearn: (turns: number, busy: boolean) => boolean;
/** Starts learning on the shared state (see ModeState.beginLearning). */
export declare function beginLearning(deep: boolean, turns: number, busy: boolean): (() => void) | null;
/** Tests: back to dormant, without releasing anything. */
export declare function resetMode(): void;
/** What a governor sees and can let go: sizes in bytes, and how to shed each (cheapest to build again first). */
export interface Sheddable {
    name: string;
    bytes(): number;
    shed(): void | Promise<void>;
}
/** One MindBot's memory now, against its mode's ceiling. */
export interface MemoryInfo {
    mode: Mode;
    estimateMB: number; /** the most it held since the figure was last read, a turn's files included */
    peakMB: number;
    ceilingMB: number; /** what was shed the last time it went over */
    shed: string[]; /** how many times it has shed */
    sheds: number; /** in Node: heap grown since this MindBot was made (MB), the host's share included: the heap is shared */
    heapMB?: number; /** whether heapMB is part of estimateMB (only with memory: { heap: true }) */
    heapCounted?: boolean;
}
/** Keeps the page's MindBots under the ceiling of this one's mode: what every MindBot of the page holds that it knows
 *  how to size, and the page's heap grown since the first was made (the real memory, counted unless the host says
 *  the heap is not MindBot's alone to count: memory { heap: false }), the larger of the two; past the ceiling it sheds,
 *  its own first and then the others', until it is under (or nothing is left to shed). A heavier mode is refused while
 *  over. */
export declare class Governor {
    private parts;
    private base;
    private modes;
    private o;
    last: string[];
    sheds: number;
    constructor(modes: ModeState, o?: {
        heap?: boolean;
    });
    /** Let go for good: no longer counted with the page. */
    close(): void;
    /** Counted with the page again (MindBot.turnOn after turnOff). */
    open(): void;
    add(p: Sheddable): void;
    private own;
    /** The ceiling for a mode (or the current one), in bytes. */
    ceiling(mode?: Mode): number;
    private heap;
    estimate(): number;
    private high;
    /** Whether a mode may start: its ceiling holds what is used already. */
    allows(mode: Mode): boolean;
    /** Sheds while over the current mode's ceiling (a dormant MindBot is held to its normal ceiling: it has just
     *  answered or is about to). Returns what was shed. */
    check(): Promise<string[]>;
    info(): MemoryInfo;
}
