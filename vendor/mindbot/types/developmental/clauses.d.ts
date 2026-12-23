import { type Atom } from "./mir.js";
import type { EvidenceRef, Fact } from "./v2.js";
export type Clause = {
    premises: Atom[];
    conclusion: Atom;
    exceptions: Atom[];
};
export declare function validateClause(rule: Clause): void;
/** The evidence that proves the goal by the rule, or null; with `exhausted` true when the search stopped at its
 *  budget before it could say (null then is "not known", never "no proof"). */
export declare function deriveClauseWithin(rule: Clause, goal: Atom, facts: readonly Fact[], budget?: number): {
    evidence: EvidenceRef[] | null;
    exhausted: boolean;
};
export declare function deriveClause(rule: Clause, goal: Atom, facts: readonly Fact[], budget?: number): EvidenceRef[] | null;
export type ClauseExample = {
    premises: Atom[];
    conclusion: Atom;
    positive: boolean;
};
export declare function induceClause(examples: ClauseExample[]): Clause | null;
