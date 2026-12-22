/** How active a thing is now: its uses and when it was learned, each fading with time. */
export declare function activation(id: string, learned: number, now?: number): number;
/** A thing was used (an answer rested on it). */
export declare function used(id: string, now?: number): void;
/** A thing forgotten: its uses go with it. */
export declare function forgetUses(id?: string): void;
/** The `n` most active of `xs` (the newest first where none was used), in their own order. */
export declare function mostActive<T>(xs: readonly T[], n: number, id: (x: T) => string, learned: (x: T) => number, now?: number): T[];
