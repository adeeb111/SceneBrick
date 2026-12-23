import { type FileItem } from './store';
/** Tax added to a price, or taken out of a total that includes it. Null when it isn't that kind of question. */
export declare function taxAnswer(text: string): string | null;
/** Words that say a bill is not paid (shared by file-math.ts paidOf). */
export declare const NOT_PAID: RegExp;
/** A date as a file writes it: 2026-12-15, December 15, 2026, 15 Dec 2026, 03/04/2026 (in this PC's order, unless
 *  only the other order makes a date): the one reader of written dates (when.ts), so a day not in its month is none. */
export declare function dateOf(s: string): Date | null;
/** "is the Acme invoice overdue?", "when is the Bolt bill due?", "how many days until the Acme invoice is due?" */
export declare function dueAnswer(text: string, now: Date): {
    text: string;
    cites: FileItem[];
} | null;
