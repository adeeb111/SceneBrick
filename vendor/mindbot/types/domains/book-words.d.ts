export declare const STATEMENT: RegExp;
export declare const ACCOUNT_KIND: RegExp;
export declare const BANK_KIND: RegExp;
export declare const BANK_HEAD: RegExp;
export declare const CARD_ASKED: RegExp;
export declare const CARD_HEAD: RegExp;
export declare const COLUMNS: {
    balance: RegExp;
    day: RegExp;
    out: RegExp;
    into: RegExp;
    amount: RegExp;
    who: RegExp;
};
export declare const BANK_VERBS: Set<string>;
export declare const HINTS: Set<string>;
export declare const REGION: Set<string>;
export declare const INTO: RegExp;
export declare const RENT: RegExp;
export declare const LEASE: RegExp;
export declare const NAME_TAIL: Set<string>;
export declare const HAPPENING: RegExp;
export declare const JOIN: RegExp;
export declare const COVER_KIND: RegExp;
export declare const FLOW_IN: RegExp;
export declare const ACCOUNT_SAID: RegExp;
export declare const ACCOUNT_OWN: RegExp;
export declare const BILLED: RegExp;
export declare const GENERIC: RegExp;
export declare const AMOUNT_KIND: RegExp;
/** The words a document's name or first lines call it by, for what kind of document it is (book/events.ts docOf). */
export declare const DOC_WORDS: {
    payslip: string[];
    receipt: string[];
    bill: string[];
};
export type Role = 'subtotal' | 'rate' | 'prev' | 'paid' | 'tax' | 'net' | 'gross' | 'deductions' | 'due' | 'charge' | 'own' | 'total' | 'adj' | 'pastdue' | 'minimum' | 'dueOn' | 'issue' | 'start' | 'end' | 'period' | 'account' | 'usage';
/** One word, stemmed the one way every label word is: plurals and a verb's -s, never "previous" or "less". */
export declare const stemOf: (w: string) => string;
/** Words that open a phrase after a head noun: the head is before them. */
export declare const AFTER_HEAD: Set<string>;
/** Nouns that can head a label of an amount or a date. */
export declare const HEADS: Set<string>;
export declare const ROLE_RULES: [Role, string[], string[], string[], string[], string[]][];
/** A quantity printed beside this period's use to compare with it, never part of it: last year's, an average, a day's. */
export declare const USE_ASIDE: RegExp;
/** A quantity labelled as the sum of the parts printed beside it. */
export declare const USE_TOTAL: RegExp;
/** The kind of record a question names ("the invoice", "my receipts"), and the kinds (book/events.ts docOf) it means. */
export declare const KIND_ASKED: RegExp;
export declare const KIND_MEANS: Record<string, string[]>;
/** The price of one asked, not a line's amount: "each", "per hour", "the rate", "unit price", "hourly". */
export declare const ONE_PRICE_ASKED: RegExp;
