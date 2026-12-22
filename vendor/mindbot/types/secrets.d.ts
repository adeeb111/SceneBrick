import './space.js';
export interface Secret {
    value: string;
    at: number;
    end: number;
    named?: string;
}
/** Whether a text may hold a secret (a cheap look; secretsIn says for sure). */
/** A plain look for a secret told in words ("my password is ...", "my code is 4512"): only a message with one of these
 *  is read by the long patterns (said.ts secretSaid). */
export declare const SECRET_WORD: RegExp;
export declare const maySecret: (text: string) => boolean;
/** The secrets in a text, each with where it is. */
export declare function secretsIn(text: string): Secret[];
/** The text with every secret's value replaced ("[hidden]"); the name it was given stays. */
export declare function hideSecrets(text: string, mark?: string, /** account numbers are asked for, so they stay */ account?: boolean): string;
/** A question that asks for an account number by name: only then is one shown (the owner's decision, 20 December 2026).
 *  Keys, passwords, card and ID numbers stay hidden whatever is asked. */
export declare const ACCOUNT_ASKED: RegExp;
export declare const isAccount: (named?: string) => boolean;
/** Documents as MindBot reads them: every secret's value hidden before any reader learns from them, searches them or
 *  quotes them. A document with none is the same object. */
export declare function withoutSecrets<D extends {
    units: {
        text: string;
    }[];
}>(docs: D[], /** the question, when there is one */ asked?: string): D[];
/** A value about to be kept in a store, with every secret in it hidden: in each text of a JSON value (so the value
 *  stays JSON), else in the text itself. The one place every write passes (space.ts). */
export declare const keptWithout: (v: string) => string;
