import { type Val, type Order } from './values';
import { type Role } from '../domains/book-words';
/** The version of this reader: a page the book kept from another version is read again (build.ts recOf). */
export declare const READER = "r5";
export interface Obs {
    role: Role | 'unknown'; /** how much of its label named the role: its head noun 2, the words around it 1 */
    sure: number;
    label: string;
    v: Val;
    line: number;
    where: string;
    text: string; /** a table row's own */
    row?: number;
}
/** A table's row: its day (the date or the start of the range its first cell prints) and its values by column. */
export interface Row {
    day: number;
    label: string;
    charge?: Obs;
    usage?: Obs;
    where: string;
}
export interface Read {
    obs: Obs[];
    order: Order;
    issue?: number;
    dueOn?: number; /** the line its due date is on */
    dueWhere?: string;
    period?: [number, number];
    start?: number;
    end?: number;
    prev?: Obs;
    paid?: Obs;
    charge?: Obs;
    due?: Obs;
    total?: Obs;
    own?: Obs;
    net?: Obs;
    gross?: Obs;
    deductions?: Obs;
    subtotal?: Obs;
    usage?: Obs;
    rate?: Obs;
    adj?: Obs;
    pastdue?: Obs;
    minimum?: Obs;
    tax?: Obs[];
    items: Obs[];
    ids: string[];
    rows: Row[];
    /** which of the document's identities held: one did, none fit the amounts its labels give, or it prints too few to say */
    identity: 'held' | 'failed' | 'none';
    /** money values seen, given a role, and left unknown */
    coverage: {
        seen: number;
        placed: number;
        unknown: number;
    };
    /** the one test of a record read in part: an amount left unplaced or an identity that failed */
    incomplete: boolean;
}
export declare function cellsOf(line: string): string[];
/** A label's role and how surely its words name it: the head noun of the label (the last noun before a word that opens
 *  a phrase after it), the words around it, and the kind of value; the first rule of the role table that fits. */
export declare function labelRole(label: string, v: Val): {
    role: Role | 'unknown';
    sure: number;
};
export declare const roleOf: (label: string, v: Val) => "unknown" | Role;
/** A document's text, read. `year` is its own year where a date prints none (the first full date in it). */
export declare function readDoc(lines: {
    text: string;
    where: string;
}[]): Read;
/** A priced line, "Copper pipe 3m, 4 at $18.50, $74.00": a count times a unit price is the line's amount. The amount
 *  is the line's item, the unit price is placed as its own (never an item, never unknown). */
export declare function pricedLines(obs: Obs[]): {
    items: Set<Obs>;
    prices: Set<Obs>;
};
