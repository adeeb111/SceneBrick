import type { Kind } from '../ontology';
export declare const SIGNS: [Kind, RegExp[]][];
export declare const KIND_WORDS: [Kind, RegExp][];
export declare const CUR: [RegExp, string][];
export declare const SUFFIX: RegExp;
export declare const ISSUER: RegExp;
export declare const CUSTOMER: RegExp;
/** Words of a question about tax on a price or when a bill is due (documents.ts answers these; it is loaded only then) */
export declare const MONEY_ASKED: RegExp;
