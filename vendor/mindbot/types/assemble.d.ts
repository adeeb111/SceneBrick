import type { Reply } from './chat';
export declare const NO_INDEX = "No folders are indexed yet. Add the folders with your files, then ask again.";
export declare const toYou: (x: string) => string;
/** A hedge is not a fact ("might be", "reportedly"): such a line is evidence of nothing */
export declare const HEDGE: RegExp;
/** Words that only ever say a thing is not known */
export declare const UNSURE: RegExp;
/** Whether an answer is the kind the question asks for: a "when" needs a time, a "how many / how much" a number */
export declare function kindFits(question: string, answer: string): boolean;
/** One thing an answer rests on: a line, where it came from, what it says of what */
export interface Evidence {
    text: string;
    source: {
        from: 'file';
        name: string;
        path: string;
    } | {
        from: 'you';
    } | {
        from: 'pack';
        name: string;
    } | {
        from: 'unknown';
    };
    /** the label of the line ("Amount due"), and what it says ("$148.00") */
    attribute?: string;
    value?: string;
    type: 'date' | 'amount' | 'count' | 'name' | 'text';
    polarity: '+' | '-';
    hedged: boolean;
    /** says outright that it is not known ("reportedly", "allegedly", "probably"): unlike "may" or "could", never a
     *  rule that allows or a thing that can be done */
    unsure?: boolean;
}
/** The evidence a file answer rests on: its lines, each with the file that says it */
export declare function evidenceOf(r: Reply): Evidence[];
/** words that make a question about files */
export declare const FILE_WORDS: RegExp;
export declare function negated(s: string): boolean;
export declare function settle(r0: Reply): Reply;
/** "Is the Zebra code red?" answered with the one line that says red: the files are asked what it is, and when another
 *  file gives it another value, the files disagree. The answer is the same whichever value the question names, never
 *  the one the question suggested (chat.ts respond). */
export declare function yesNoAcross(text: string, r: Reply, given: {
    whole?: boolean;
    why?: string[];
}, ask: (q: string) => Promise<Reply>): Promise<Reply>;
/** The reply that may be said, judged by every rule (chat.ts respond: every reply goes through here) */
export declare function assemble(text: string, given: Reply): Promise<Reply>;
/** A reply made after the rules (the evidence path, src/evidence/): its private details masked and its order marks taken out. */
export declare const masked: (text: string, r: Reply) => Promise<Reply>;
