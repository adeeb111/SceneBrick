/** A pass stops when MindBot's own memory reaches this share of its mode's ceiling. */
export declare const STOP_AT = 0.85;
/** The share of one core study may use on average (restraint.ts maxDutyCycle, as indexing). */
export declare const STUDY_SHARE = 0.15;
type Gauge = {
    used: () => number;
    ceiling: number;
    stop: () => boolean;
};
/** A pass starts under this gauge; what it calls when it ends. */
export declare function pacing(g: Gauge): () => void;
/** Whether every pass running now is under the line where it stops (true when none set a ceiling). */
export declare function underCeiling(): boolean;
/** Between two files or slices: rests to keep study's share of the core, gives the thread back (an idle moment in
 *  a page), and says whether the pass may go on (under its memory line, no turn waiting). */
export declare function step(): Promise<boolean>;
export {};
