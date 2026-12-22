import type { MindBotV2 } from "./v2.js";
import { type EvalCase, type FailureEpisode, type ReflectionBudget, type ReflectionReport } from "./reflect.js";
export type SleepReport = {
    steps: string[];
    stopped?: string;
    restored: boolean;
    before: Measure;
    after: Measure;
    rehearsal: {
        matched: number;
        abstained: number;
        counterexamples: number;
    };
    benefit: {
        lexemes: number;
        facts: number;
        openGaps: number;
    };
    /** Claims checked by the mentor desk before they were promoted (when a `claims` step was given). */
    claims?: {
        accepted: number;
        rejected: number;
        pending: number;
    };
    /** Bounded metacognitive reflection pass (when a `reflect` option was given). */
    reflection?: ReflectionReport;
    /** The night made something worse: fewer facts or words, more open gaps, or rehearsal found more counterexamples than
     *  matches. Said, never counted as a benefit. */
    worse?: string[];
};
type Measure = {
    facts: number;
    lexemes: number;
    observations: number;
    openGaps: number;
    lessons: number;
};
export declare function sleep(mind: MindBotV2, options?: {
    maxRehearsals?: number;
    signal?: AbortSignal;
    mayContinue?: () => boolean;
    /** Checks learned claims with the mentor desk and promotes the accepted ones (curriculum.ts). It runs inside the
     *  checkpoint, so a failure takes its promotions back too. */
    claims?: () => Promise<{
        accepted: number;
        rejected: number;
        pending: number;
    }>;
    /** Optional bounded metacognitive reflection pass evaluated on a separate slice inside the checkpoint. */
    reflect?: {
        episodes: FailureEpisode[];
        evalCases: EvalCase[];
        budget?: ReflectionBudget;
    };
}): Promise<SleepReport>;
export {};
