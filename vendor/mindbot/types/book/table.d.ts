import type { Doc } from '../find';
export interface Move {
    t: number;
    who: string;
    a: string;
    v: number;
    into?: boolean;
    where: string;
    raw: string;
    balance?: number;
}
export interface Ledger {
    moves: Move[];
    card: boolean; /** rows past the limit, left unread */
    left: number;
}
/** The most rows read of one table: several years of a busy account. */
export declare const MAX_ROWS = 6000;
/** The table of money a file is, or null when it is none. */
export declare function ledgerOf(d: Doc): Ledger | null;
