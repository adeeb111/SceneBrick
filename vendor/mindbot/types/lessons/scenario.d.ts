export declare const OVERRIDE_RULE: RegExp;
export declare const NEG_CLAUSE: RegExp;
/** Evaluates a rule condition against a stated scenario, supporting conjunctive clauses, negation, day-of-week generalization, and unambiguous subject pre-modifier omission. */
export declare function evalScenarioCondition(condText: string, scenarioText: string, allConds: string[]): {
    holds: boolean;
    posWords: string[];
    negWords: string[];
};
