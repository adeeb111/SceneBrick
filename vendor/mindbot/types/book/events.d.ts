import { type Rec, type Line } from './file';
export type EvType = 'charge' | 'due' | 'payment' | 'deposit' | 'refund' | 'usage' | 'coverage' | 'rate-change' | 'balance' | 'item';
export interface Ev {
    type: EvType;
    /** an entity's key, or a merchant token ("tok:costco wholesale"); none when nothing names it */
    party?: string;
    /** the statement (record index) a line is on */
    acct?: number;
    amount: number;
    /** money in the currency the file prints ("$", "CA$", none), or a unit of use ("kWh", "GB", "m3") */
    unit: string;
    svc?: [number, number];
    issue?: number;
    due?: number;
    at: number;
    /** a rate change: the day it holds from */
    eff?: number;
    /** the record it is read from, where in it, and the line of a statement (index into the book's lines) */
    rec: number;
    where: string;
    line?: number;
    /** read in full, or resting on evidence short of certain (a short code's letters, a link one of several fit) */
    conf: 'read' | 'suspected';
    /** a payment: the event (index) it pays; a payment a bill says came in is `noted` */
    pays?: number;
    noted?: boolean;
    /** why it is suspected, said in the answer */
    why?: string;
    /** what the suspicion is about: who the line is (party), the day it was read at (day), the bill it paid (bill). An
     *  answer is suspected for it only when it rests on that (the code review of 902d5ca, M15) */
    on?: 'party' | 'day' | 'bill';
    /** what kind of service it is of (an index of domains/services.ts SERVICES): from the record's own name and first
     *  lines, else learned from its party's other files (build.ts) */
    cat?: number;
    /** what kind of document it is read from: bill, invoice, receipt, policy, lease, payslip, statement, or record */
    doc?: string;
    /** an item: the words of its line (as file.ts key4 keeps words) */
    words?: string;
}
/** The service a record is of, by its name and first lines (an index of SERVICES), when one names it. */
export declare const serviceOf: (r: Rec) => number | undefined;
/** What kind of document a record is: a statement, a lease, a policy (a record of cover), a payslip, a receipt, a bill
 *  (an invoice for a service a household pays by the period), an invoice, or a record. */
export declare function docOf(r: Rec): string;
/** The events of one record (not a statement): a bill's parts, a policy's or lease's term. */
export declare function recEvents(r: Rec, rec: number): Ev[];
/** The event of one statement line: money out, money into an account, or money back on a card. */
export declare function lineEvent(p: Line, li: number, card: boolean): Ev | undefined;
declare const FIELDS: readonly ['type', 'party', 'acct', 'amount', 'unit', 'svc0', 'svc1', 'issue', 'due', 'at', 'eff', 'rec', 'where', 'line', 'conf', 'pays', 'noted', 'why', 'on', 'cat', 'doc', 'words'];
type F = (typeof FIELDS)[number];
export interface Columns {
    n: number;
    words: string[];
    c: Partial<Record<F, (number | null)[]>>;
}
/** The table as columns, its strings interned (one list of words, each column of text a list of their numbers). */
export declare function pack(evs: Ev[]): Columns;
/** The events back from their columns. */
export declare function unpack(t: Columns): Ev[];
export {};
