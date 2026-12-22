import type { Doc } from './find';
import { key, shape, type Names, type Pair } from './names';
import type { KnownFile } from './known-fields';
export type Op = 'value' | 'most' | 'least' | 'average' | 'sum' | 'count' | 'list' | 'range' | 'change' | 'latest' | 'first';
export interface FieldAsk {
    op: Op; /** what to say: the value, the file, who it is from, or its month */
    say: 'value' | 'file' | 'issuer' | 'month';
    /** every name the field goes by, the name it is said back with, and how well the words fit */
    names: string[];
    name: string;
    sure: boolean;
    sig?: string;
    files: KnownFile[]; /** how many files before the question's words narrowed them */
    of: number;
    scoped: boolean;
    past?: {
        over: boolean;
        same: boolean;
        v: number;
    };
    direction?: boolean; /** the question's words, and those that mean the same */
    near?: ReadonlySet<string>; /** sums by who they are from */
    bySum?: boolean;
}
/** A number as written anywhere: "23 540", "1,234.50", "1.234,50", "14,4". */
export declare function numberOf(s: string): number;
export declare const stem: (w: string) => string;
export declare const wordsOf: (s: string) => string[];
/** The day a file is from: the earliest date it gives. */
export declare const dayOf: (f: KnownFile) => number | undefined;
/** Who a file is from: the first words of its first line. */
export declare const issuerOf: (f: KnownFile) => string;
declare const unitIn: (sig: string) => string;
/** Reads a question against what the files say; null when it is about nothing they hold. */
export declare function readQuestion(text: string, names: Names, files: readonly KnownFile[], only?: KnownFile): Promise<FieldAsk | null>;
export declare const unitName: typeof unitIn, keyName: typeof key, kindOf: typeof shape;
export type { Pair, Doc };
