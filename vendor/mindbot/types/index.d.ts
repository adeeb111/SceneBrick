import type { Reply, Sources, Cite } from './chat';
import type { Fit } from './fit';
export declare function respondOnce(text: string, src: Sources): Promise<Reply>;
import { type Host } from './host';
import { type KeptStore } from './space';
import { type Mode, type ModeInfo, type MemoryInfo } from './modes';
import type { FolderIndex } from './folder-index.js';
import type { MindBotV2 } from './developmental/v2';
import { type IndexJob, type IndexReport, type IndexInfo, type IndexPolicy } from './developmental/restraint';
import type { ResourceSample } from './developmental/resources';
import type { SliceReport, CurriculumProgress } from './developmental/curriculum';
import type { Teacher } from './developmental/mentor';
import type { Atom } from './developmental/mir';
import type { Forgotten } from './forget';
import { type SourceStatus } from './lifecycle';
import type { Doc } from './find';
/** Where MindBot stands (bot.status()): whether the advanced part (the research engine) is on, and why not, and its
 *  sources (lifecycle.ts). */
export interface Status {
    advanced: {
        configured: boolean;
        on: boolean | null;
        error?: string;
        at?: number;
    };
    /** `unsaved`: the ledger's last write did not land (a full or blocked store): what it holds now is not kept yet */
    sources: {
        live: number;
        forgotten: number;
        pending: number;
        cut: number;
        queued: number;
        unsaved?: true;
    };
    /** The small meaning model that finds a line whatever words it uses: `missing` when its file could not be read, and files are then found by their words only. */
    meaning: 'not read yet' | 'ready' | 'missing';
    study?: {
        paused: boolean;
        running: boolean;
        lastSlices: number;
        lastWaited?: string;
    };
}
export interface MindBot {
    respond(text: string, src: Sources): Promise<Reply>;
    /** What it is called now: the name the person gave it, or the app's (called.ts). */
    name(): Promise<string>;
    /** Gives it a name it answers to and calls itself; null goes back to the first one. False when that is no name. */
    rename(name: string | null): Promise<boolean>;
    /** whether the conversation itself may be kept between visits (Host.keepConversation): a chat screen keeps it, or
     *  nothing of it on disk, by this one switch */
    readonly keepsConversation: boolean;
    /** Loads, side by side, the code a first answer needs, so the first reply does not wait on it piece after piece
     *  (LifeThrift MB-L08: 30 chunks one after another, 6 s in a dev build). For a host to call when its chat opens,
     *  never on its own: until then MindBot loads nothing. Never throws. `docs`: the app's files, read ahead into what a
     *  search reads, a slice at a time with the thread given back between, while the window sits idle; so the first
     *  question about a big case is not the one that reads it. Secrets are hidden first, as in a turn. */
    warm(docs?: () => Promise<Doc[]>): Promise<void>;
    /** Whether MindBot runs light on this machine, and why (fit.ts): for the app's log or settings. Never throws. */
    fit(): Promise<Fit>;
    /** An offline check of English writing (proofread.ts), for an app's "Check grammar" when no model is chosen: each issue
     *  with where it is, what to write instead and why, for the user to accept or skip. `sure`: right whatever the
     *  sentence means; the rest are suggestions. `fixed`: the text with only the sure fixes made. Never throws. */
    grammar(text: string): Promise<{
        issues: import('./proofread').Issue[];
        fixed: string;
    }>;
    /** Whether a message is an order by the command rule (turn.ts: its form, imperative.ts, and the app's own doing words,
     *  Host.doingWords): the screen answers it as Do and keeps nothing. Never throws. */
    isOrder?(text: string): Promise<boolean>;
    /** your thumbs up (true) or down (false) on a reply it gave, by the reply's text */
    feedback(reply: string, up: boolean): Promise<void>;
    /** The language MindBot speaks now ('' is English): after "speak Bangla" or a message written in it, the app's own words
     *  switch with it (a reply that switched it carries `language` too). */
    language(): Promise<string>;
    /** Pins an answer to a question (your correction): it is a source of its own for questions like it, cited as
     *  `pin:<time>`. False when it could not be kept. */
    pin(question: string, answer: string, cites?: Cite[]): Promise<boolean>;
    /** Says a source a reply cited was not right for a question: that file is left out for questions like it until it
     *  changes. */
    notRight(question: string, cite: Cite): Promise<void>;
    /** For the app's own clock: the day's first words (a date you gave, a birthday, the time of
     *  day), a date's words for today, your words for a moment ("done.file", "stopped": null when you gave none), and
     *  the repeating reminders due now, each said once on its day. */
    today(now?: Date): Promise<{
        opener: string | null;
        words: string | null;
    }>;
    moment(key: string, v?: string): Promise<string | null>;
    dueReminders(now?: Date): Promise<string[]>;
    /** Takes back what one reply kept (its `undo`: a name, a rule, a remembered line, a "when I ask, say"), putting back
     *  what was there before. False when the reply kept nothing. Never throws. */
    undo(reply: Reply): Promise<boolean>;
    /** forgets everything this MindBot kept (its namespace only): every key, the research engine, IndexedDB, and what
     *  it holds in memory (forget.ts forgetEverything) */
    forget(): Promise<void>;
    /** Forgets one document from every store that learned from it: file facts, the scholar's reading, what was learned
     *  across files, the research engine (with a tombstone) and claims read in it (forget.ts forgetSource). For a
     *  document removed or replaced in the app. Never throws; idempotent. `words`: what the app hid in it (redacted);
     *  they go from what you typed too, the conversation and every fact told with them (forget.ts forgetTyped). */
    forgetSource(path: string, o?: {
        words?: readonly string[];
    }): Promise<Forgotten>;
    /** Takes back what was learned from one document, from every store (as forgetSource does), without a tombstone: for
     *  a document the app no longer has, or replaced with a new version, which may be learned again when offered. A
     *  folder index given to createMindBot does this itself for a file it replaces or removes. Never throws. */
    retract(path: string): Promise<Forgotten>;
    /** One gentle index pass over the files the app offers (developmental/restraint.ts). Never throws. Background
     *  passes run only when host.backgroundIndexing is true, and not within the cooldown after a full index; manual
     *  (the person asked, "check my files") skips both. */
    index(job: IndexJob, o?: {
        manual?: boolean;
    }): Promise<IndexReport>;
    /** Where indexing stands: the last full index, when it may look again, today's use, a pause. */
    indexing(): IndexInfo;
    /** Idle study of the curriculum built from the education packages (developmental/curriculum.ts): each slice studies
     *  one item (English lessons into the language memory, or package facts), reviews due items (spaced), then sleeps
     *  (consolidates words; the mentor desk checks queued claims). Call it when the app is idle. It waits, doing
     *  nothing, while a turn is waiting, when host.busy() says so, or when `sample` fails mayStudy (resources.ts).
     *  At most 8 slices a call (32 with `deep`, which runs as deep study, modes.ts). Never throws. */
    study(o?: {
        slices?: number;
        sample?: ResourceSample;
        now?: number;
        deep?: boolean;
        signal?: AbortSignal;
        force?: boolean;
    }): Promise<SliceReport[]>;
    /** Pauses background idle study until resumeStudy() is called (or study({ force: true })). */
    pauseStudy(): void;
    /** Resumes background idle study after pauseStudy(). */
    resumeStudy(): void;
    /** Where the curriculum stands: items studied, what is next, what is due, levels per subject, words kept, claims.
     *  With `subjects`, every count is of those subjects only (a host that shows some subjects). */
    curriculum(o?: {
        now?: number;
        subjects?: (subject: string) => boolean;
    }): Promise<CurriculumProgress>;
    /** What one lesson (or one set of reference facts) of the curriculum holds: its sentences and words, or its facts; null when there is none by that
     *  id (curriculum().lessons lists them). */
    lesson(id: string): Promise<import('./developmental/curriculum').LessonView | null>;
    /** What study kept of the files: each file it read, and the companies and people they name (learned-view.ts). */
    learned(): Promise<import('./learned-view').Learned>;
    /** What study is doing now and what it did last, in this visit (study-now.ts). */
    studying(): Promise<{
        now: import('./study-now').StudyStep | null;
        lately: import('./study-now').StudyStep[];
    }>;
    /** A claim read in a document or said in conversation, queued for the mentor desk. It is never answered as fact
     *  until enough teachers agree (checked in study's sleep); false when malformed or already queued. */
    claim(c: {
        atom: Atom;
        negative?: boolean;
        source: string;
    }): Promise<boolean>;
    /** Lets a forgotten document, or a forgotten folder and every document under it, be learned again (lifecycle.ts):
     *  the explicit way back after forgetSource, forgetFolder or "forget my files", for when the person adds it again.
     *  Forgets still under way are finished first. How many tombstones were lifted. Never throws. */
    relearn(pathOrFolder: string): Promise<number>;
    /** Revokes a folder the app removed: every document under it is forgotten from every store (index, file facts,
     *  scholar, what was learned across files, word meanings, the research engine, claims, documents waiting for
     *  study), journalled, and the folder tombstoned until relearn(folder). How many documents went. Never throws. */
    forgetFolder(folder: string): Promise<number>;
    /** Every source in the ledger (lifecycle.ts): live or forgotten, a forget still under way, and how much of it was
     *  read when a cap cut it ("read the first N of M"). Read-only. */
    sources(): SourceStatus[];
    /** Whether the advanced part is on (and why not), and counts of sources. Read-only. */
    status(): Status;
    /** The operating mode MindBot is in (modes.ts: dormant, normal, learning, deep-study) and that mode's budget for
     *  its own added memory, in megabytes. Read-only. */
    mode(): ModeInfo;
    /** This MindBot's memory governor (modes.ts Governor): its estimate of MindBot's own memory against the current
     *  mode's ceiling, and what it shed the last time it went over. Read-only. */
    memory(): MemoryInfo;
    /** The machine it runs on (os/env.ts): OS, CPUs, memory in all and free, its own memory, battery, and how short
     *  the machine is ('ok', 'tight', 'critical'). When short, MindBot holds back by itself: after each turn it lets go
     *  of what it can build again, and background study waits. Null when nothing can be seen. */
    machine(): Promise<(import('./os/env').Machine & {
        pressure: 'ok' | 'tight' | 'critical';
    }) | null>;
    /** What it keeps, for an app's Memory screen (my-mind.ts): the facts you told it with when, taught answers, your
     *  words, each kept part against its budget, and the facts as a map. Real data only. Never throws. */
    mind(): Promise<import('./my-mind').Mind>;
    /** Forgets or corrects one thing kept, the same way a message would. False when it is not kept. Never throws. */
    change(c: import('./my-mind').MindChange): Promise<boolean>;
    /** Erases, for good, everything the user told this MindBot (facts, notes, dates, names, taught answers, lessons with
     *  what they replaced, named people and things, standing rules), as "yes, forget everything" does. Files are not
     *  touched: forgetting a file is the app's (forget.ts). Returns how many facts and lessons went. Never throws. */
    purge(): Promise<number>;
    /** Memory hygiene now (retention.ts): drops what expired in every store, as a quiet spell does. On the turn line,
     *  in this MindBot's own namespace. Never throws. */
    maintain(): Promise<import('./retention').Hygiene>;
    /** Lets this MindBot go for good: its timers stop and it no longer counts as answering, so what MindBots share can be
     *  let go when the others are quiet. What it kept stays kept. A MindBot dropped without close() is let go the same
     *  way when it is collected. */
    close(): void;
    /** The kill switch (Adeeb, 13 December 2026: every app has one, off by default, turned on and off any time so the
     *  app can put its own work first). Whether MindBot is on. */
    readonly on: boolean;
    /** Turns MindBot on: it answers, indexes and studies again, from what it kept. */
    turnOn(): void;
    /** Turns MindBot off: no answers (a reply says it is off), no indexing, no study, no timers; what it built to
     *  answer is let go, so it costs the app nearly nothing. What it kept on disk stays; forgetting still works. */
    turnOff(): Promise<void>;
}
/** A turn that took longer than its limit (createMindBot turnMs) */
export declare class TurnTooLong extends Error {
}
/** Resolves when the last warm-up started has loaded what it loads. */
export declare const warmed: () => Promise<void>;
/** Resolves true when no turn holds the line, a stopped one included (it has unwound), or false after `ms`: an app shutting down,
 *  or a test file ending, waits for it so nothing a turn does lands after. */
export declare const lineFree: (ms?: number) => Promise<boolean>;
export declare function createMindBot(o?: {
    host?: Host;
    space?: string;
    /** The research engine (V2). Without `engine`, one is made on first use, kept in this MindBot's namespace through
     *  space.ts (developmental/space-store.ts). */
    research?: {
        engine?: MindBotV2;
        curriculum: string;
        conversation?: boolean;
        refresh?: () => Promise<void>;
        prepare?: () => Promise<void>;
        sourceName?: (id: string) => string;
    };
    /** limits for indexing (developmental/restraint.ts DEFAULT_INDEX_POLICY: 7 days between full indexes, small caps) */
    indexing?: Partial<IndexPolicy>;
    /** After this many milliseconds with no turn, what MindBot built to answer (general knowledge, word tables) is let
     *  go and built again when next needed (idle.ts). 5 minutes unless set; 0 keeps it. Each MindBot has its own. */
    idleMs?: number;
    /** Teachers for the mentor desk. The education packages are always a local teacher. A remote teacher is refused
     *  unless `allowRemote` is true. `agreement`: teachers that must agree before a claim is promoted (default 1). */
    mentor?: {
        teachers?: Teacher[];
        allowRemote?: boolean;
        agreement?: number;
    };
    /** Where this MindBot keeps what it keeps until forgotten, instead of the browser's localStorage. For a Node host,
     *  sqliteStorage(path) from src/node.ts keeps it in a SQLite file in a directory the app chose, so long-term memory
     *  is read a page at a time instead of held in RAM. */
    store?: KeptStore;
    /** Alias for `store`, accepting any pluggable StorageAdapter (e.g. encrypted SQLCipher or filtered host store). */
    storage?: KeptStore;
    /** Study passes (study()) run in a Node worker thread made for the pass and terminated after it, so the memory a
     *  pass used is given back to the system (worker.ts). On unless false; used only where it can be (Node, MindBot
     *  built to JavaScript, no research engine and no host teachers), otherwise study runs in the app's thread.
     *  `limits`: the worker's resource limits (Node's ResourceLimits), e.g. { maxOldGenerationSizeMb: 96 }. */
    isolate?: boolean | {
        limits?: {
            maxOldGenerationSizeMb?: number;
            maxYoungGenerationSizeMb?: number;
            codeRangeSizeMb?: number;
            stackSizeMb?: number;
        };
    };
    /** The knowledge lifecycle (lifecycle.ts). A forgotten document offered again is refused; with `relearnChanged`
     *  true, one whose content changed since it was forgotten is learned again (off unless set: only relearn() brings
     *  a forgotten document back). */
    lifecycle?: {
        relearnChanged?: boolean; /** seconds one document may be read for in study (30 unless set) */
        readSeconds?: number;
    };
    /** The folder index on disk (folder-index.ts FolderIndex): questions search it, loading only the files that may
     *  answer, unless a message's Sources give their own `index`. Its working set counts towards this MindBot's memory,
     *  and the governor sheds it first. */
    folder?: FolderIndex;
    /** The memory governor (modes.ts): ceilings by mode in MB (BUDGET_MB unless set), and whether to count the heap
     *  grown since the page's first MindBot was made. In a page (the site, the desktop app) it is counted unless false:
     *  the real memory is what the ceilings hold. In Node it is counted only when true, since a Node host is usually more
     *  than MindBot (a test runner, a server). */
    /** what it is called until the person gives it another name (called.ts) */
    name?: string;
    memory?: {
        budgets?: Partial<Record<Mode, number>>;
        heap?: boolean;
    };
    /** Study on its own while the app is idle: after this MindBot's quiet spell and `afterMs` more (5 minutes unless
     *  set) with no turn, one study slice at a time, `gapMs` apart (5 s), within the learning ceiling, never during a
     *  turn and stepping back as soon as one comes; it stops when a slice has nothing to do, until the next turn. One
     *  unref'd timer at most; no polling. Off unless true or set (learning on its own has to be asked for). */
    autoStudy?: boolean | {
        afterMs?: number;
        gapMs?: number;
    };
    /** Hold back when the machine is short of memory or on a low battery (os/env.ts pressure): let go of what can be
     *  built again after each turn, and keep background study waiting. On unless false. */
    frugal?: boolean;
    /** The languages this MindBot answers, by code (['en']): the same as Host.languages, which it replaces when given.
     *  A message plainly in another language gets a plain "I only understand English." (Host.words.otherLanguage). */
    languages?: string[];
    /** Start on or off (MindBot.turnOn/turnOff, the app's kill switch). On unless false: an app keeps its switch and
     *  passes it here. */
    on?: boolean;
    /** Run light (fit.ts): opening Ask loads only what a first "hi" needs and reads nothing ahead. Decided from the
     *  machine unless set: light on 8 GB or less, 4 cores or fewer, or when memory is short now. */
    light?: boolean;
    /** How long a turn waits for the app's files, in ms (4 s unless set; chat.ts FILES_WAIT_MS), and twice that while
     *  the app says it is still reading them (Sources.preparing). A turn's own Sources.filesWaitMs wins. */
    filesWaitMs?: number;
    /** The longest a turn may take, in ms (30 s unless set): past it the person gets a reply saying so, and the next
     *  turn is not held up by it. */
    turnMs?: number;
}): MindBot;
/** One turn without an instance, in the host, namespace and store set now: on the turn line like every MindBot's turn,
 *  so it never runs beside another and never answers from what another set meanwhile. */
export declare function respond(text: string, src: Sources): Promise<Reply>;
export { type Reply, type Sources, type Cite };
export type { Fit } from './fit';
export { replyText } from './reply-text';
export { BUDGET_MB, type Mode, type ModeInfo } from './modes';
/** What MindBot knows about networks, Windows and Linux, and the machine it runs on (know-how.ts), for any part of
 *  an app to use. Loaded on first call: nothing of it is held until then. */
export declare const knowHow: () => Promise<typeof import("./know-how")>;
export type { KeptStore } from './space';
export type { Forgotten } from './forget';
export type { SourceStatus, SourceState, StudyState } from './lifecycle';
export { setHost, host, type Host, type HostProblem, type Measured, type MeasuredFact, type MeasuredLevel, type MeasureContext, type Offer, type Understood, type WorkStep } from './host';
export type { Doc, Passage } from './find';
export type { Item, Source, Frame, Evidence, Gap, Scope, Interval } from './contracts';
export { DEFAULT_INDEX_POLICY, isPlaceholderName, type IndexJob, type IndexEntry, type IndexReport, type IndexInfo, type IndexPolicy } from './developmental/restraint';
export { type MemoryInfo } from './modes';
export type { LessonRow, LessonView, CurriculumProgress } from './developmental/curriculum';
export type { Learned, LearnedFile, LearnedName } from './learned-view';
export type { StudyStep } from './study-now';
export type { Mind, MindChange, MindFact, MindNode, MindLink } from './my-mind';
export type { PageStore, FolderStats } from './folder-index.js';
/** A heavy job run in the app's own process (Host.runHeavy): the app's child process calls this with the job it was handed
 *  and the same store, and sends back what it returns. Study runs here in-process (no second worker inside). */
export declare function runJob(job: import('./host').HeavyJob, store?: KeptStore): Promise<unknown>;
