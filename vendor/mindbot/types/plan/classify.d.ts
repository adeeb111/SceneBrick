/** The words the files have for a word they don't, through the built-in knowledge, or null when it knows none. */
export declare function widen(word: string, inFiles: (w: string) => boolean): Promise<{
    words: string[];
    said: string;
} | null>;
/** A question with words no file has ("can I have a pet?" of a lease that says "a cat or a small dog"), said again with
 *  the words the files have for them through what is known, for the line search to read; null when nothing is known. */
export declare function widenQuestion(q: string, absent: string[], docs: {
    units: {
        text: string;
    }[];
}[]): Promise<{
    q: string;
    said: string;
} | null>;
