/** The way words are read now: raised whenever terms() or stem() read a word another way, so a folder index made the
 *  old way reads its files again (folder-index.ts). 2: a four-letter plural or verb form is its word (ends, fees). 3: every form of a
 *  five-letter word with a final e is one word (lease, leased), rows and laws are row and law. */
export declare const TERMS_VERSION = 3;
/** Words that ask, point or join: they say nothing about what to look for. */
export declare const QUIET: Set<string>;
/** The words of a text that carry meaning, plain and lower case ("Invoices," -> "invoice"). Numbers stay as written. */
export declare const NOT_WORD: RegExp;
export declare function terms(text: string): string[];
/** A word without its ending, so "invoices", "invoiced" and "invoicing" are found as one. */
export declare function stem(w: string): string;
