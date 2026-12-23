/** "my boss's boss", "who does Sam report to": a question up a chain of managers */
export declare const BOSS_Q: RegExp;
/** the relations a person has one of, said of "you" (a sibling, a spouse) */
export declare const SIB_OR_SPOUSE: RegExp;
/** the relations "what is X to me?" is answered with, in the order they are tried */
export declare const TO_ME: string[];
/** Each family word as steps from the person it is said of (S1 kin, 15 December 2026): U a parent, D a child, S a
 *  spouse. "aunt" is UUD: a parent's parent's child. In-laws go through a spouse: "mother-in-law" is SU. The sex is
 *  the one the word gives the person it names. */
export declare const STEPS: Record<string, [string, 'm' | 'f' | '']>;
/** Steps back to a word, by the sex of the person named ([man, woman, either]). */
export declare const NAMED: Record<string, [string, string, string]>;
export { KIN_ASKED } from './kin-asked';
