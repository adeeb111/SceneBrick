import { type Doc } from './find';
import type { Reply } from './chat-types';
/** A line as the same line of another record would read: its numbers, dates and amounts taken out. */
export declare const shape: (line: string) => string;
/** What makes records one series: the same kind of document, with the same line for what was asked once its values
 *  and its own names are taken out ("Rent: $2,150.00 per month" in each year's lease; "Landlord: ..." in each). A vet
 *  invoice and a pay stub that both name Priya are not one series, and are not chosen between by date. */
export declare function seriesKey(d: Doc, line: string): string;
/** Who a record is from: its first party, as one key. Two companies' bills are two series, never one history, however
 *  alike their lines are (review of c7da43a: a Bolt invoice is not an older Acme invoice). */
export declare const issuerOf: (d: Doc) => string;
/** The words of who a record is from or about: its parties, and its first lines (its letterhead), never its name. */
export declare function whoOf(d: Doc): Set<string>;
/** Whether a record is the one asked about by name: every name asked (words of the folder's companies and people that
 *  the question says) is in what the record says. True when the question names none. */
export declare const namedIn: (d: Doc, asked: string[]) => boolean;
export type Pick<T> = {
    one: T;
    older: T[];
    when: string;
} | {
    which: T[];
};
/** Of records that fit as well and give different values: the newest, when one is newer than all the others; else the
 *  ones to ask about. */
export declare function newest<T extends {
    d: Doc;
    line?: {
        text: string;
    };
}>(xs: T[], line?: (x: T) => string, /** the question asks for the latest: whoever it is from */ anyIssuer?: boolean): Pick<T>;
/** How a record is named when asking which one: who it is from and when, else its file name. */
export declare function recordName(d: Doc): string;
/** The newest record among `docs` with the same line as `line` of `d` (another year's rent line), and how many records
 *  have it. Only lines of one line each are compared (a file read line by line, or a short unit). */
export declare function newestWith(docs: Doc[], d: Doc, line: string): {
    d: Doc;
    where: string;
    page?: number;
    text: string;
    n: number;
    when: string;
} | undefined;
/** One record asked of ("the invoice", "the water bill") and several fit: the newest when they are one series (one
 *  issuer, dates the records say), else the ones to ask about. */
export declare function oneOf<T extends {
    d: Doc;
}>(rows: T[], anyIssuer?: boolean): {
    one: T;
    when: string;
} | {
    which: T[];
};
/** "Which one?" as a reply, when records can't be told apart: by who each is from and when, and cited, when there are
 *  three or fewer; of more, any three named would likely leave out the one meant, so a company or date is asked and
 *  none is shown as where an answer came from. */
export declare const whichReply: (xs: {
    d: Doc;
    line?: {
        where?: string;
        page?: number;
    };
}[], what: string, q?: string) => Reply;
/** The records among `docs` with the same line as `line` of `d`, whoever they are from (the deposit line of every
 *  lease in the folder), one line each. */
export declare function sameLineIn(docs: Doc[], d: Doc, line: string): {
    d: Doc;
    text: string;
}[];
/** The question asks for the newest record itself ("the latest paycheque", "the most recent stub"). */
export declare const asksLatest: (q: string) => boolean;
/** The records of the day the question names ("the Jan 30 pay stub"), when it names one and any record is of it. */
export declare function ofDayAsked<T extends {
    d: Doc;
}>(xs: T[], q: string): T[];
