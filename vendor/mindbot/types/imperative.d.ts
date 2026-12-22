/** The first word of a message after its polite lead, and what follows it. */
export declare function orderWord(text: string): {
    word: string;
    rest: string;
    polite: boolean;
} | null;
/** Whether a message is an order by its form. `own`: the app's own doing words and tool names, as one test. */
export declare function imperative(text: string, own?: (w: string) => boolean, isVerb?: (w: string) => boolean): boolean;
