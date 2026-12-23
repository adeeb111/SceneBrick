import type { Atom, Lesson, MindBotV2 } from "./v2.js";
export type FailureKind = "matched" | "knowledge-gap" | "rule-gap" | "contradiction" | "over-generalization";
export interface EvalCase {
    id: string;
    premise: Atom;
    expected: Atom;
    /** true: expected conclusion should be derived/supported; false: negative counterexample that must NOT be accepted */
    positive: boolean;
}
export interface FailureEpisode {
    id: string;
    premise: Atom;
    expected: Atom;
    positive: boolean;
}
export interface SliceMetrics {
    total: number;
    matched: number;
    abstained: number;
    falseAccepted: number;
    contradicted: number;
    precision: number;
    coverage: number;
    abstentionRate: number;
}
export interface ReflectionBudget {
    /** Maximum recursive reflection iterations (default 4, hard cap 12). */
    maxIterations?: number;
    /** Maximum candidates evaluated per iteration (default 8, hard cap 32). */
    maxCandidatesPerIter?: number;
    /** Maximum total candidates evaluated across the cycle (default 32, hard cap 64). */
    maxEvaluations?: number;
    /** Maximum wall-clock milliseconds for the whole cycle (default 500, hard cap 5000; 0 stops immediately). */
    maxMs?: number;
}
export type ReflectionStrategyName = "counterexample-first" | "rule-gap-first" | "consolidate-first";
export type ReflectionStopReason = "converged" | "budget-iterations" | "budget-evaluations" | "budget-time" | "aborted" | "paused" | "no-candidates";
export interface MetacogObservation {
    kind: FailureKind;
    signature: string;
    count: number;
}
export type CandidateAction = {
    id: string;
    kind: "practice";
    lesson: Lesson;
    reason: string;
} | {
    id: string;
    kind: "practice-batch";
    lessons: Lesson[];
    reason: string;
} | {
    id: string;
    kind: "consolidate";
    reason: string;
} | {
    id: string;
    kind: "rehearse";
    reason: string;
};
export interface IterationRecord {
    iteration: number;
    evaluated: number;
    accepted?: {
        id: string;
        kind: CandidateAction["kind"];
        reason: string;
    };
    rolledBack: number;
    metrics: SliceMetrics;
}
export interface ReflectionReport {
    before: SliceMetrics;
    after: SliceMetrics;
    iterations: IterationRecord[];
    accepted: string[];
    rejected: string[];
    rolledBack: number;
    failureBreakdown: Record<FailureKind, number>;
    observations: MetacogObservation[];
    elapsedMs: number;
    totalEvaluations: number;
    strategy: ReflectionStrategyName;
    stopReason: ReflectionStopReason;
}
export interface StrategyComparisonRow {
    strategy: ReflectionStrategyName;
    beforeMatched: number;
    afterMatched: number;
    gain: number;
    falseAcceptedDelta: number;
    acceptedCount: number;
    rolledBack: number;
    elapsedMs: number;
    stopReason: ReflectionStopReason;
}
export interface StrategyComparisonReport {
    baseline: SliceMetrics;
    results: StrategyComparisonRow[];
    recommended: ReflectionStrategyName | null;
    approvalRequired: true;
    rolledBackToBaseline: true;
}
/** Classifies a single episode against the mind's current facts and candidate rules. */
export declare function classifyFailure(mind: MindBotV2, ep: FailureEpisode): FailureKind;
/** Evaluates a separate labelled slice, measuring precision, coverage, abstention and false acceptance. */
export declare function evaluateSlice(mind: MindBotV2, cases: EvalCase[]): SliceMetrics;
/** Generates bounded declarative improvement candidates from classified failure episodes. */
export declare function proposeCandidates(mind: MindBotV2, episodes: FailureEpisode[], rejected: ReadonlySet<string>, limit: number, strategy?: ReflectionStrategyName, shouldStop?: () => boolean): CandidateAction[];
/** Runs a bounded recursive self-improvement cycle: classify failures -> propose declarative candidate ->
 *  evaluate on independent slice -> keep only strictly better non-regressing candidates, else atomic rollback.
 *  Strictly enforces cancellation signals, host pause callbacks, and execution budgets before entry and mid-candidate. */
export declare function runReflectionCycle(mind: MindBotV2, options: {
    episodes: FailureEpisode[];
    evalCases: EvalCase[];
    budget?: ReflectionBudget;
    signal?: AbortSignal;
    mayContinue?: () => boolean;
    strategy?: ReflectionStrategyName;
}): Promise<ReflectionReport>;
/** Isolated declarative strategy comparison against a frozen baseline.
 *  Always restores baseline memory afterwards; returns an approval-required recommendation only. */
export declare function compareStrategies(mind: MindBotV2, options: {
    episodes: FailureEpisode[];
    evalCases: EvalCase[];
    strategies?: ReflectionStrategyName[];
    budget?: ReflectionBudget;
    signal?: AbortSignal;
    mayContinue?: () => boolean;
}): Promise<StrategyComparisonReport>;
