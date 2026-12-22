/** The pages an order names: "page 3", "pages 2-5", "pages 2 to 5", "pages 1, 4 and 7" (the first group, as said). */
export declare const PAGES_SAID: RegExp;
/** A how-to: "how do I crop", "how to compress", "can I join two PDFs", "is there a way to cut the borders" (what is
 *  after it is planned as the order it asks about, and the tool that does it is said, not run). */
export declare const HOW_TO_DO: RegExp;
/** Asked to forget, by its first word (chat.ts: when no store held it). */
export declare const FORGET_SAID: RegExp;
/** Things one deletes that were never told (an app without a shell: "delete the old logs" is not a forget). */
export declare const NOT_TOLD_THINGS: RegExp;
/** An explain or what-is question: "what do the five dots mean", "what is the Structure view for", "whats the little
 *  face in the corner" (the app's answer and knowledge say it; no command is run for it). */
export declare const EXPLAIN_ASKED: RegExp;
/** How something works or why: "how does Ask work without the internet", "why is it orange", "how far back can I undo". */
export declare const WORKS_ASKED: RegExp;
/** A switch said on or off ("turn on alerts", "disable sounds"): a setting's 1 or 0. */
export declare const ON_SAID: RegExp;
export declare const OFF_SAID: RegExp;
/** The value a setting is changed to, said after "to" or "into" ("change the mood to chill", "switch to gamer view"). */
export declare const VALUE_SAID: RegExp;
/** Small words that are never a setting's value. */
export declare const NOT_A_VALUE: Set<string>;
/** Everyday words that alone never choose a command to run (a look on "see" or "rest" alone is a guess). */
export declare const COMMON_WORDS: Set<string>;
