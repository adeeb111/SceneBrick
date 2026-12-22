import { type Span } from '../when';
export type Want = 'person' | 'date' | 'time' | 'money' | 'count' | 'span' | 'often' | 'size' | 'yesno' | 'why' | 'how' | 'place' | 'thing';
export interface Term {
    raw: string;
    w: string; /** a name, number, code or month: held to as written */
    key: boolean; /** the one meant, by its letter ("machine a") */
    which?: string; /** what the question does or wants done */
    act?: true; /** the thing asked for ("which vendor", "what colour") */
    focus?: true;
}
export interface Ask {
    given: string[];
    text: string; /** the question itself, without what was said before it */
    q: string;
    want: Want; /** the unit asked in ("how many kilometres") */
    unit?: string;
    terms: Term[];
    span: Span | null;
    pick?: {
        dir: 1 | -1;
        kinds: string[];
        by: string;
    };
    adds: boolean;
    rises: boolean;
    differs: boolean;
    now: boolean;
}
/** Asked for the number or code a thing goes by ("the invoice number on the bill"), never an amount or a count. */
export declare const LABEL_ASKED: RegExp;
/** The question as the evidence path reads it. */
export declare function readAsk(text: string, now: Date): Ask;
/** What an amount asked for is paid for, the word right before the cost: "water" in "the water bill". A bill that never speaks of it is
 *  another one's. No other question has one: "who sent the invoice" is told by a line that need not say "sent". */
export declare const whose: (a: Ask) => Term[];
