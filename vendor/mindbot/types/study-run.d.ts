import { type ResourceSample } from "./developmental/resources.js";
import type { SliceReport } from "./developmental/curriculum.js";
import type { MindBotV2 } from "./developmental/v2.js";
import type { Teacher } from "./developmental/mentor.js";
import type { Host } from "./host.js";
import type { Kept, KeptStore } from "./space.js";
import type { Governor, ModeState } from "./modes.js";
import type { Doc } from "./find.js";
import type { Ledger } from "./ledger.js";
export interface StudyRunnerDeps {
    space: string;
    host: Host;
    kept: Kept;
    store?: KeptStore;
    modes: ModeState;
    gov: Governor;
    turns: () => number;
    hostBusy: () => boolean;
    idle: () => boolean;
    short: () => "ok" | "tight" | "critical";
    onLine: <T>(fn: () => Promise<T>) => Promise<T>;
    withMind: <T>(fn: (mind: MindBotV2) => Promise<T>) => Promise<T>;
    queued: Doc[];
    taking: Map<string, number>;
    /** what waits on disk to be learned, with what waits in memory (study-queue.ts) */
    onDisk: () => string[];
    /** learns what waits, a share of it, in this pass */
    learnFirst: () => Promise<void>;
    ledgerOf: () => Promise<Ledger>;
    hasResearch: boolean;
    isolate?: boolean | {
        limits?: {
            maxOldGenerationSizeMb?: number;
            maxYoungGenerationSizeMb?: number;
            codeRangeSizeMb?: number;
            stackSizeMb?: number;
        };
    };
    mentor?: {
        teachers?: Teacher[];
        allowRemote?: boolean;
        agreement?: number;
    };
}
export interface StudyCallOptions {
    slices?: number;
    sample?: ResourceSample;
    now?: number;
    deep?: boolean;
    signal?: AbortSignal;
    force?: boolean;
}
export declare function runStudyPass(deps: StudyRunnerDeps, so?: StudyCallOptions): Promise<SliceReport[]>;
