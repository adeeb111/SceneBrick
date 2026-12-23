import type { Reply } from './chat-types';
import type { Measured, MeasuredFact, Offer } from './host';
export declare const FINE: RegExp;
/** Replaces NaN (together with any attached unit) with "not measured yet". */
export declare function cleanUnmeasured(line: string): string;
/** True when a measured reply carries a pending/unmeasured figure. */
export declare function hasUnmeasured(m: Measured, lines: string[], facts?: MeasuredFact[]): boolean;
/** Filters out lines claiming all is well when the measured state is not fine. */
export declare function stripFineLines(lines: string[]): string[];
export interface NotFineOptions {
    offer?: Offer;
    offers?: Offer[];
    facts?: MeasuredFact[];
    guessLead?: string;
}
export declare function notFine(lines: string[], more: string, opts?: Offer | NotFineOptions): Reply;
