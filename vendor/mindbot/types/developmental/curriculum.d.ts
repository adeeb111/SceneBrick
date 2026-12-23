import { type CurriculumItem, type CurriculumRecord } from "./cortex.js";
import { type Card, type ReviewLog } from "./spaced.js";
import { type Teacher } from "./mentor.js";
import { type EducationPackage, type PackageFact } from "./package.js";
import type { Atom } from "./mir.js";
import type { MindBotV2 } from "./v2.js";
import type { Kept } from "../space.js";
export declare const PRIORITIES: {
    english: number;
};
export declare const LESSONS_PER_ITEM = 16;
export declare const FACTS_PER_ITEM = 48;
export type CurriculumPart = {
    pkg: string;
    release: string;
    domain: string;
    kind: "lessons" | "facts";
    from: number;
    to: number;
};
/** A claim read in a document or said in conversation, waiting for the mentor desk. */
export type LearnedClaim = {
    atom: Atom;
    negative: boolean;
    source: string;
    at: number;
    tries: number;
};
export type CurriculumState = {
    v: 1;
    cortex: CurriculumRecord[];
    cards: Card[];
    logs: ReviewLog[];
    pending: LearnedClaim[];
    accepted: LearnedClaim[];
    rejected: {
        claim: LearnedClaim;
        why: string;
    }[];
    /** each package's release when its items were last studied: a new release's items are studied again */
    releases?: Record<string, string>;
    /** when each item was studied */
    studiedAt?: Record<string, number>;
    /** Optional ordered subject/domain priorities controlling the Academy study queue. */
    priorityDomains?: string[];
};
export type SliceReport = {
    ran: boolean;
    /** why nothing (or not everything) ran: busy, resources:<reason>, done, stopped */
    waited?: string;
    /** a lessons item learned into the language memory */
    studied?: string;
    /** a facts item read for the education teacher to vouch from: not learned into memory, so never called studied,
     *  never reviewed and never graded */
    read?: string;
    reviewed: number;
    sleep?: {
        steps: string[];
        stopped?: string;
        restored: boolean;
        lexemes: number;
        claims?: {
            accepted: number;
            rejected: number;
            pending: number;
        };
    };
};
/** One item of the curriculum, for a list: `learned` (lessons) or `read` (reference facts), `next`, or still to come. */
export type LessonRow = {
    id: string;
    title: string;
    domain: string;
    kind: "lessons" | "facts";
    state: "learned" | "read" | "next" | "waiting"; /** sentences, or facts */
    size: number; /** the first of them, as it is read */
    sample: string; /** when it was studied, when that was kept */
    at?: number; /** when it is looked at again */
    due?: number;
    reviews?: number;
};
/** What one item holds. */
export type LessonView = LessonRow & {
    /** a lesson's sentences as they are read */ sentences: string[];
    /** the words it teaches, and whether memory holds each now */ words: {
        word: string;
        known: boolean;
    }[];
    /** reference facts in three parts: "ottawa", "capital of", "canada" */ facts: {
        a: string;
        rel: string;
        b: string;
        not?: true;
    }[];
};
export type CurriculumProgress = {
    /** lessons items, and how many are learned; `read` of `facts`: facts items read for the education teacher */
    items: number;
    studied: number;
    read: number;
    facts: number; /** items past the cortex's 128, not studied */
    dropped: number; /** packages left out: a dependency missing or circular */
    blocked: number;
    next: string | null;
    due: number;
    domains: Record<string, {
        level: number;
        mastered: number;
        total: number;
    }>;
    /** names a person can read: the next lesson's (its package's title and part, "Words and sentences,
     *  part 1"), and each subject's ("English") */
    nextName: string | null;
    domainNames: Record<string, string>;
    /** English words the language memory has kept (consolidated lexemes) */
    words: number;
    claims: {
        pending: number;
        accepted: number;
        rejected: number;
    };
    /** Plain-language explanation of why the next item was chosen. */
    whyNext?: string | null;
    /** Recent studied lesson items with human-readable titles. */
    learned?: {
        id: string;
        title: string;
        domain: string;
        kind: "lessons" | "facts";
    }[];
    /** Every lesson and every set of reference facts, in the order they are studied: what `lesson(id)` opens. */
    lessons?: LessonRow[];
    /** Education package sources and per-source progress. */
    sources?: {
        id: string;
        title: string;
        domain: string;
        release: string;
        studied: number;
        total: number;
    }[];
    /** Knowledge gaps tracked by language memory (open vs resolved). */
    gaps?: {
        open: number;
        resolved: number;
        recent: string[];
    };
    /** Whether background study is currently paused on the MindBot instance. */
    paused?: boolean;
};
/** The curriculum items for a set of packages, with what each item covers. `dropped`: the items past the cortex's
 *  128; `blocked`: packages left out because a dependency is missing or circular, with why. */
export declare function buildCurriculum(packages: readonly EducationPackage[]): {
    items: CurriculumItem[];
    parts: Map<string, CurriculumPart>;
    dropped: string[];
    blocked: {
        id: string;
        why: string;
    }[];
};
/** The facts of every studied facts item: what the education teacher may vouch for. */
export declare function studiedFacts(state: CurriculumState, packages: readonly EducationPackage[]): PackageFact[];
/** Reads the kept progress; anything unreadable starts again from nothing (progress, never knowledge, is lost). */
export declare function readState(kept: Pick<Kept, "getItem">): CurriculumState;
export declare function writeState(kept: Pick<Kept, "setItem">, s: CurriculumState): void;
export type SliceOptions = {
    mind: MindBotV2;
    packages: () => Promise<EducationPackage[]>;
    kept: Pick<Kept, "getItem" | "setItem">;
    /** true while nothing else wants the foreground; checked between steps */
    idle: () => boolean;
    now?: number;
    /** extra teachers the host supplies; a remote one only when `allowRemote` */
    teachers?: Teacher[];
    allowRemote?: boolean;
    /** how many teachers must agree before a claim is promoted (default 1: the education teacher) */
    agreement?: number;
    /** what paid teachers may cost in a calendar month, across every review (default 100, the old per-review budget) */
    monthlyCost?: number;
    /** claims checked per slice (default 8) */
    claimsPerSlice?: number;
    reviewsPerSlice?: number;
    /** Optional cancellation signal checked between study steps. */
    signal?: AbortSignal;
};
/** One idle slice: study the next item, review due cards, then sleep (consolidate, check claims). Never throws: a
 *  failure in any step (loading packages, study, grading, the academy's sleep) is said in `waited` ("failed: ..."). */
export declare function studySlice(o: SliceOptions): Promise<SliceReport>;
/** Makes the engine's "mentor-accepted" source hold exactly the kept accepted claims; nothing when it already does.
 *  Safe to run any number of times, so a write cut off between the kept state and the engine is finished by the next. */
export declare function syncAccepted(mind: MindBotV2, accepted: LearnedClaim[]): Promise<void>;
/** Forgets every claim that came from `source` (a document forgotten, forget.ts): waiting, accepted or refused. When
 *  an accepted one went and `mind` is given, the claims the engine treats as accepted are written again without it.
 *  How many claims went. */
export declare function forgetClaimsFrom(kept: Pick<Kept, "getItem" | "setItem">, source: string, mind?: MindBotV2): Promise<number>;
/** Every source a queued, accepted or rejected claim was read in. */
export declare function claimSources(kept: Pick<Kept, "getItem" | "setItem">): string[];
/** Queues a claim read in a document or said in conversation for the mentor desk. Returns false when it is malformed
 *  or already queued. */
export declare function queueClaim(kept: Pick<Kept, "getItem" | "setItem">, claim: {
    atom: Atom;
    negative?: boolean;
    source: string;
}, now?: number): boolean;
/** What one item of the curriculum holds, to be opened and read; null when there is no such item. */
export declare function lesson(kept: Pick<Kept, "getItem">, packages: EducationPackage[], id: string, mind?: MindBotV2): Promise<LessonView | null>;
/** Where the curriculum stands. `mind` (optional) adds how many words the language memory has kept. With `subjects`,
 *  the lessons, what is due, what is next and the subjects are of those subjects only; words and claims (read in your
 *  own files and chat, not in a subject) stay whole. */
export declare function progress(kept: Pick<Kept, "getItem">, packages: EducationPackage[], mind?: MindBotV2, now?: number, subjects?: (subject: string) => boolean): Promise<CurriculumProgress>;
/** The education packages MindBot comes with, checked; a package that fails to load or check is left out. */
export declare function educationPackages(): Promise<EducationPackage[]>;
/** Saves ordered Academy study subject priorities into CurriculumState. */
export declare function setStudyPriority(kept: Pick<Kept, "getItem" | "setItem">, domains: readonly string[]): string[];
/** Reads the current Academy study subject priorities from CurriculumState. */
export declare function getStudyPriority(kept: Pick<Kept, "getItem">): string[];
