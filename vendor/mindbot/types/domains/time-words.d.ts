export { DAY_PARTS } from './day-parts';
/** "last night": the evening and the night before today. */
export declare const LAST_NIGHT: RegExp;
/** A part of a day named after a day word or "this" ("yesterday morning", "this evening", "tonight"). */
export declare const PART_SAID: RegExp;
/** Two times put side by side: the second is what the first is compared with ("this week vs last", "compare today
 *  with yesterday", "today against last Monday"). The first group is what comes before the word. */
export declare const COMPARED: RegExp;
/** The message asks to compare: only then does "with" join two times. */
export declare const COMPARE_ASKED: RegExp;
/** A clock time with the word before it: "at 9", "around 9:30 pm", "since 2 pm", "before 7am", "after 21:00". */
export declare const CLOCK: RegExp;
/** "noon", "midnight". */
export declare const CLOCK_WORDS: Record<string, number>;
/** The last few hours or minutes: "in the last hour", "the past 30 minutes", "last 2 hours". */
export declare const RECENT: RegExp;
/** How many minutes "around" a clock time reaches either way. */
export declare const AROUND_MIN = 30;
