export interface Range {
    from: number;
    to: number; /** the words that said it */
    said: string;
}
export interface TimeRange extends Range {
    compareTo?: Range;
}
/** The stretch of time a text says, with the one it is compared with when it puts two side by side; null when none. */
export declare function timeRange(text: string, now?: Date): TimeRange | null;
/** A stretch as a history command takes it: local ISO times to the minute ("2026-12-19T21:00"). */
export declare function isoOf(t: number): string;
