import type { Doc, Passage } from './find';
import type { Meaning } from './meaning';
/** A step of a workflow the app can run (PDFBrick: a brick and its settings). */
export interface WorkStep {
    step: string;
    [k: string]: unknown;
}
/** A kind of file the app knows (PDFBrick: pdf, image, docx…). */
export type Kind = string;
/** What the app knows about itself: its help pages, code, commands and packages. */
export interface Knows {
    docs: {
        file: string;
        name: string;
        parts: [string, string][];
    }[];
    code: unknown[];
    commands: [string, string][];
    packages: string[];
}
export interface Said {
    text: string;
    cites: Passage[]; /** a list or a fact of the app's own: not for a model to word again */
    plain?: boolean; /** what the app can do about it at once (open the page it names, run the check it names, with what the question gave it): shown as buttons, at most two, each run only by the person's press (and the app's own yes) */
    offers?: Offer[];
}
export interface Context {
    kinds?: Partial<Record<Kind, number>>;
    last?: WorkStep[];
    lessons?: {
        word: string;
        brick: string;
    }[];
}
export interface Understood {
    steps: WorkStep[];
    heard: {
        said: string;
        brick: string;
    }[];
    fixed: {
        said: string;
        word: string;
    }[];
    questions: string[];
    notes: string[];
    name: string;
    followUp: boolean;
    /** false: these steps act on the app itself (run a check, change a setting), so no files are looked for or asked
     *  for. Without it, as `Host.actsOnFiles` says. */
    files?: boolean;
    /** true: the app reads the text as a problem with what it looks after, so `measure` is asked even when MindBot's
     *  own reading did not see a problem in it */
    problem?: boolean;
}
/** How bad a measured reply or figure is: coloured by the chat view and checked against the lead words. */
export type MeasuredLevel = 'bad' | 'warn' | 'fine' | 'unknown';
/** One measured figure as structured data: shown with a small bar, never reworded or kept. */
export interface MeasuredFact {
    name: string;
    value: string;
    usual?: string;
    level?: MeasuredLevel;
    /** 0 to 1 fraction drawn as a small bar */
    frac?: number;
    icon?: string;
}
/** What the app measured for a problem it was told about (Host.measure): its own figures, worded by the app. */
export interface Measured {
    /** one short line first: what the figures say ("Your line is fine; the Wi-Fi signal is weak.") */
    lead?: string;
    /** the figures and what they mean, one a line, shown as they are (never reworded, never kept) */
    lines: string[];
    /** how bad the measured state is: coloured on the lead and checked so bad/warn/unknown never says fine */
    level?: MeasuredLevel;
    /** structured figures shown as rows with small bars (never reworded, never kept) */
    facts?: MeasuredFact[];
    /** a longer check the app can run next to learn more: shown as a button (Reply `offer`), run only by the app and
     *  only when the person presses it; never run from chat */
    offer?: Offer;
    /** up to two next actions (first is the main one); shown as buttons, run only by the app when pressed */
    offers?: Offer[];
    /** true: some figures are not measured yet (a reading still pending): the reply never says the thing is fine */
    unmeasured?: boolean;
}
/** Something the app can run for the person, by its own name for it (`call`), with the words for its button. */
export interface Offer {
    call: string;
    label: string; /** what it does, in one line, shown under the label */
    note?: string; /** it only opens a place in the app (a tool's own page), where nothing runs without the person: a plain button, no yes */
    opens?: boolean; /** it only reads (looks at this device, sends and changes nothing): a plain Run button that shows what it found, no yes */
    reads?: boolean;
}
/** What MindBot gives `measure` besides the question. */
export interface MeasureContext {
    /** the question before this one, for "and now?" or "still slow" */
    prev?: string;
    /** why `measure` was asked: MindBot read a problem in the words ('words'), a sure match from `Host.problems`
     *  ('problems'), the app's `understand` said so ('app'), or nothing else took the statement and the app may know it
     *  as one of its problems in its own words ('last': MindBot read no problem in it) */
    by: 'words' | 'problems' | 'app' | 'last';
    /** which of the app's problems (Host.problems) it is about, by its id; undefined when none is close enough */
    kind?: string;
    /** false: the nearest problem was not clearly nearest; the app may still measure, and say it guessed */
    sure?: boolean;
}
/** One of the app's problems, as data: an id, an optional short label and sentences people say about it (no code).
 *  MindBot reads a complaint against them (problems.ts) and gives `measure` the id as `kind`. */
export interface HostProblem {
    id: string;
    label?: string;
    examples: string[];
}
export interface AskBook {
    name: string;
    path?: string;
    modified?: number;
    sheets: unknown[];
    at?: number;
}
export interface BookReply {
    kind: 'book';
    book: string;
    path?: string;
    ver?: number;
    sheet?: string;
    title: string;
    value?: string;
    formula?: string;
    rows?: [string, string][];
    of?: number;
    notes: string[];
    from: 'files' | 'model';
}
export type Hidden = 'invisible' | 'white';
/** A procedure of the app's, as "how do I …?" may answer it (developmental/plan.ts). It is only planned and told,
 *  never run from chat. */
export interface HowTo {
    /** what it does, in the app's words ("export a report"): matched against the question */
    title: string;
    /** a developmental/plan.ts Procedure; checked before it is used, and skipped when it isn't valid */
    procedure: unknown;
    /** what holds at the end; without it, what its last step changes */
    goal?: {
        fact: string;
        holds: boolean;
    }[];
    /** what holds at the start */
    start?: string[];
    /** each step's plain words, by step id; without one, the step's tool is named */
    labels?: Record<string, string>;
}
/** A question about the person's own money, as money.ts read it. The app works it out with its own numbers. */
export interface MoneyQuestion {
    /** balance: what is in an account now; income: what came in */
    kind: 'spend' | 'afford' | 'due' | 'refund' | 'goal' | 'sent-home' | 'balance' | 'income';
    /** the question as asked, for anything the reading missed */
    said: string;
    /** an amount in it, in hundredths; currency '$' is dollars of an unknown country, null is none said */
    amount?: {
        minor: number;
        currency: string | null;
    };
    /** the stretch of time it names (to is exclusive), and how it was said ("last month") */
    from?: Date;
    to?: Date;
    when?: string;
    /** what it is about, in the person's words ("coffee", "groceries", "the car"): matched to the app's own categories */
    about?: string;
}
/** The app's answer: short and exact. MindBot words it as answer, then up to three reasons, then the check. */
export interface MoneySaid {
    /** the short answer first ("$412.30 on eating out last month.") */
    answer: string;
    /** why, each a short line ("$190 at 6 coffee shops", "up $40 on October") */
    why?: string[];
    /** a line for anything the person should check ("2 payments aren't sorted yet.") */
    check?: string;
}
/** What MindBot asks a teacher for, about something it was asked to study: an explanation, examples, exceptions,
 *  counterexamples, or the answer to a question it couldn't answer. `known`: what it was taught about it already. */
export interface TeachRequest {
    want: 'explain' | 'examples' | 'exceptions' | 'counterexamples' | 'answer';
    about: string;
    question?: string;
    known: string[];
}
/** A teacher (an MCP server, a model, a person, a book): any of them can be asked for anything, and its answer is plain
 *  sentences. Nothing a teacher says is kept until enough of them agree and it passes MindBot's own check (lessons.ts). */
export interface Teacher {
    name: string;
    ask(req: TeachRequest, signal: AbortSignal): Promise<string>;
}
export interface Host {
    /** The app's own name ("PDFBrick"): "can PDFBrick …", "how does Ask PDFBrick work" are then read as about the app,
     *  as "this app" and "the app" always are. MindBot names no app of its own. */
    name?: string;
    /** The languages MindBot may answer, by code ("en", "fr", "es"…). A message plainly written in another one gets
     *  `words.otherLanguage` (or "I only understand English.") and nothing else is done with it. Without it, every
     *  message is read as it is. */
    languages?: string[];
    /** Kinds of detail that are what the app is about, so they are not private in it and answers show them as the files
     *  have them: a network app's 'IP address', 'MAC address', 'host name'. Keys and passwords are never shown, listed
     *  here or not. Without it, every kind is private unless the question asks for it (private.ts). */
    notPrivate?: ('IP address' | 'MAC address' | 'host name' | 'serial number' | 'email address' | 'phone number')[];
    /** The app's own words for MindBot's few fixed lines. Each is optional: without it, MindBot's own line, which names
     *  no app and no kind of file. {addr} in a line is what the person asked to be called. */
    words?: {
        /** a greeting with nothing else ("hi"), and an empty message; default "Hi. What can I help with?" */
        hello?: string;
        /** "what did I tell you" when nothing was told; default "Nothing yet. Tell me your name, something to remember,
         *  or a date." */
        nothingTold?: string;
        /** a message in a language not in `languages`; default "I only understand English." (the languages named) */
        otherLanguage?: string;
        /** "how much do you cost?", "is this free?": what the app costs, in its own words ("I'm free, part of PDFBrick,
         *  offline on this PC."); default: MindBot costs nothing of its own and the app's price is the app's to say */
        cost?: string;
        /** the app's own name and product words ("PDFBrick", "brick", "guide"): never read as what a file is about, so a
         *  file named after the app is not found by its name (find.ts). The app's `name` always counts. */
        own?: string[];
    };
    /** The app's thread was held 3 s or more while MindBot was working (pace.ts): for a line in the app's hang.log. */
    onHang?(h: {
        lateMs: number;
        doing: string;
        at: number;
    }): void;
    /** Stop reading a folder ("forget Downloads"): the app removes it from the folders it reads. */
    dropFolder?(folder: string): void | Promise<void>;
    /** Heavy work run by the app in a process it can end, with the operating system's limits (docs/ARCHITECTURE.md F):
     *  a study pass now, big indexing later. The app starts a process that calls MindBot's `runJob(job)` (index.ts) on
     *  the same store and resolves with what it returns; ending the process gives every byte back. Without it, MindBot
     *  runs the job in a worker it ends after the pass, watched by its governor. */
    runHeavy?(job: HeavyJob, limits: {
        heapMb: number;
        ms: number;
    }): Promise<unknown>;
    /** The app's own shell, the one engine for its features: runs one command line ("dns check", "compress --files a.pdf")
     *  and answers with its exit code, its text and its structured result. Do, @Do, Auto's offers and the planner
     *  (investigate.ts) turn an order or a question into the app's commands and run them here; an act runs only after the
     *  person's yes for that exact command line. A command the app refuses (past its traffic allowance, a setting that
     *  opens an agent's door) answers a non-zero exit and its message in `out`, which is shown as it is. With run and
     *  catalog given, this is the one way the app's features are run: the screen's `act`/`onOffer` path is for apps
     *  without a shell (VeraXfer), and is not used for a run: command. */
    run?(command: string, o: {
        signal: AbortSignal;
        id?: string;
    }): Promise<ShellRun>;
    /** The commands of the app's shell, as data: what the planner chooses from, by their own words. */
    catalog?(): ShellTool[] | Promise<ShellTool[]>;
    /** What a whole command line needs, as the app reads it (Shell.needsOf). */
    needsOf?(command: string): 'look' | 'traffic' | 'act' | Promise<'look' | 'traffic' | 'act'>;
    /** teachers to study with ("study Tambers"); none: it learns only from you */
    teachers?: Teacher[];
    /** what it says when asked what it is ("what's this", "what can you do") */
    about?: string;
    /** false: nothing of the conversation itself is kept between visits (what you tell it to keep still is); the
     *  default keeps a masked record for 30 days, so it can pick up where you left off */
    keepConversation?: boolean;
    /** what it says when asked what it can do ("what can you do", "help") */
    help?: string;
    /** the name of the app's screen that lists what you told it to keep ("Memory"); without one, replies say how to
     *  take things back by talking instead */
    memory?: string;
    /** the app's map: its features, their old names and the words people use for them (app-map.ts) */
    appMap?(): AppFeature[] | Promise<AppFeature[]>;
    /** the app's own knowledge: is this question about the app, and its answer */
    aboutApp?(q: string): boolean | Promise<boolean>;
    askApp?(q: string, k: Knows, extra: Doc[], m?: Meaning | null): Promise<Said | null>;
    /** questions about the app's source code, and the system text a model gets for them */
    aboutCode?(q: string): boolean;
    devSystem?: string;
    /** a request to do something, read as a workflow of the app's steps. When it gives steps and the text has a doing
     *  word (`doingWords`) and isn't a question about it, the reply is a `plan` of those steps for the app to run. */
    understand?(text: string, ctx: Context): Promise<Understood>;
    /** The words that ask the app to do something ("run", "switch", "merge"). Without them, MindBot's own list:
     *  the common ones (run, start, test, check, switch, talk, set, change…) and PDFBrick's file verbs (merge,
     *  compress, rotate…). Steps from `understand` become a plan only when the text has one of these words. */
    doingWords?: string[];
    /** false: the app's steps never take files (it runs checks, changes its settings), so a plan never looks for files
     *  or asks which ones. On unless false (PDFBrick's steps work on files). */
    actsOnFiles?: boolean;
    /** A problem with what the app looks after, said in any words ("my internet is really slow today", "is it my router
     *  or my isp", "teams calls keep freezing"): the app measures it now and says what its figures show, or null when
     *  the problem isn't one it can measure (then MindBot answers as it would without this hook). Asked when MindBot
     *  reads the text as a problem or a what's-wrong question (trouble.ts), or `understand` marks it `problem`. Its
     *  lines are the reply; what MindBot knows of such problems follows them. Never asked for small talk, facts,
     *  definitions or requests to do something. */
    measure?(question: string, ctx: MeasureContext): Promise<Measured | null>;
    /** the app's problems, by id with example sentences: `measure` then gets the one a complaint is about (ctx.kind) */
    problems?: HostProblem[];
    propose?(text: string, ctx: Context, o: {
        model?: boolean;
        ask?: (system: string, user: string, schema: object) => Promise<string | null>;
    }): Promise<Understood & {
        from: 'memory' | 'model' | 'rules';
    }>;
    labelOf?(id: string): string | Promise<string>;
    findTools?(q: string): {
        id: string;
        [k: string]: unknown;
    }[] | Promise<{
        id: string;
        [k: string]: unknown;
    }[]>;
    /** reading files the app knows into text units */
    textUnits?(name: string, bytes: Uint8Array): {
        where: string;
        page?: number;
        text: string;
    }[] | Promise<{
        where: string;
        page?: number;
        text: string;
    }[]>;
    /** spreadsheets: workbooks and questions about them */
    books?: {
        isBook(name: string): boolean | Promise<boolean>;
        readBook(name: string, bytes: Uint8Array): unknown[] | Promise<unknown[]>;
        askBooks(q: string, books: AskBook[], o: {
            now?: Date | number;
            ask?: unknown;
            note: (s: string) => void;
        }): Promise<BookReply | null>;
    };
    /** a spreadsheet formula worked out exactly ("=SUM(3,4)" → "7"), or null */
    calculate?(formula: string): string | null | Promise<string | null>;
    /** the meaning model's files (tokenizer.json, model.safetensors), when the app ships them */
    meaningFile?(name: string): Promise<ArrayBuffer>;
    /** pages of a PDF with text a reader may not see */
    hiddenPages?(bytes: Uint8Array, pages: number[]): Promise<Map<number, Hidden>>;
    /** MindBot is a side feature: true while the app is busy (a long job, a large file open, the person working), and
     *  indexing stops and waits. A hook that throws counts as busy. */
    busy?(): boolean;
    /** The app's own check that a file's data is on this device (true), is not (false: a cloud-only placeholder, a
     *  network file), or is unknown (undefined). It must not open the file. Without it, MindBot uses what the listing
     *  says, and skips a file when unsure (developmental/restraint.ts). Asked with "folder" before a folder is opened
     *  to list it: true only when listing it needs no network (not an online-only folder, a cloud drive or a network
     *  share). Without an answer for a folder, one in a known cloud place or on a network share is not opened
     *  (developmental/node-files.ts cloudPlace). */
    isLocal?(path: string, kind?: 'file' | 'folder'): boolean | undefined;
    /** The app's procedures, for "how do I …?" and "what are the steps to …?" (planned to the goal and told, never
     *  run from chat). */
    procedures?(): HowTo[];
    /** Lets indexing run in the background (still gently and rarely). Off unless true: without it, MindBot indexes
     *  only when the app asks for a manual pass. */
    backgroundIndexing?: boolean;
    /** The machine MindBot runs on, as the app can see it (os/env.ts Machine without `from`): memory in all and free,
     *  CPUs, the OS, the busiest processes. Used to hold back when the machine is short of memory, and to answer "how
     *  much memory do I have?" and "what is using my memory?". Without it, what Node or the browser lets it see. */
    environment?(): Promise<Omit<import('./os/env').Machine, 'from'> | null> | Omit<import('./os/env').Machine, 'from'> | null;
    /** Questions about the person's own money (LifeThrift): spend, afford, due, refund, goal, sent home. The app works
     *  them out with its own sums, in whole cents, and says null when it can't. Without it, such questions are not
     *  taken: MindBot never estimates someone's money. */
    money?(q: MoneyQuestion): Promise<MoneySaid | null>;
    /** The names of things in the app's data, each with the short ways people write it ("PE1-OTT", short "pe1"): a short
     *  name is read as its full one wherever a message is read, so "is bgp up on pe1" finds PE1-OTT, and what is told
     *  about pe1 is kept about PE1-OTT. A short name two things share is read as written. */
    names?(): {
        name: string;
        short?: string[];
    }[];
    /** MindBot's own data files (general knowledge, the word lists, the lexicon's pages), as the app ships them: the
     *  `mindbot-data` folder that `npm run build:data` writes, copied as it is. `path` is relative to that folder
     *  ("lexicon/ab.json"); the text of the file, or null when it isn't there. Read this way, a page MindBot lets go after
     *  a quiet spell is really freed; without it, the copy bundled in the engine is used and kept for the session. In
     *  Node, `nodeData(dir)` (src/node-data.ts) reads them. */
    data?(path: string): Promise<string | null>;
    /** The facts the app can tell of one file without reading its text (a PDF's page size, whether it is signed, its
     *  word count, its fonts): each with its name, the words that ask for it, and how it is said ("12 pages.", "Not
     *  signed."). A question that names the file and asks one of them is answered with it (lanes/file-facts.ts). */
    fileFacts?(file: {
        path: string;
        name: string;
    }): Promise<FileFact[] | null> | FileFact[] | null;
}
/** What one command of the app's shell answered: its exit code (0 is done), its text, and its structured result.
 *  `data.verdict` (a line) with `data.level` ('bad' | 'warn' | 'fine' | 'unknown') says what it found; a look or traffic
 *  command that gives a verdict with `level` 'bad' has found the cause, and the planner stops there. */
export interface ShellRun {
    exit: number;
    out: string; /** an object of named fields (read as above), or a list (read as its items and their count) */
    data?: Record<string, unknown> | unknown[];
}
/** One input of a command. Given as `--name value`, or bare in its place when `positional`. `pages` takes the pages the order names, as "3" or "2-5,7" (never filled with pages it did not name).
 *  `time`/`range` takes a
 *  stretch of time (time-range.ts): `--name 2026-12-19T21:00..2026-12-19T22:00`. */
export interface ShellInput {
    name: string;
    type: 'text' | 'number' | 'bool' | 'file' | 'files' | 'folder' | 'target' | 'time' | 'range' | 'choice' | 'pages';
    required?: boolean;
    positional?: boolean; /** the values it takes, for choice (and text that has a set of them) */
    choices?: string[]; /** what it is, in a few words */
    what?: string; /** a password: AppDoor's yes card shows it as dots */
    secret?: boolean; /** its shape for agents, when the type does not say it (JSON Schema's format: "date-time", "hostname", "uri"...) */
    format?: string;
}
/** One command of the app's shell (`Host.catalog`). `needs`: look only reads; traffic sends something over the network
 *  and counts against the app's allowance (its run refuses past it); act changes something and waits for a yes. */
export interface ShellTool {
    name: string;
    group?: string;
    what: string;
    inputs?: ShellInput[];
    needs: 'look' | 'traffic' | 'act'; /** how long it takes, in seconds */
    time_s?: number; /** the fields of its data */
    outputs?: string[]; /** commands that go with it, by name */
    related?: string[];
    /** what an act changes: a new file, a setting of the app, the system (Windows, a service, a cache), the network; app_note:
     *  only a labelled note or snapshot in the app's own record, which an agent may add with no yes (AppDoor P1, approval none) */ changes?: 'new_file' | 'setting' | 'system' | 'network' | 'app_note';
    /** running it twice does what running it once does */ idempotent?: boolean;
    /** what it shows is the person's own (their environment, what is in their browser): AppDoor data_class personal, which an
     *  agent sees only where the person allowed personal data (never a remote one by default) */ personal?: boolean;
    /** it takes `--dry-run`, and then changes nothing and says what it would do */ dry_run?: boolean;
    /** a long list comes in pages: the inputs that choose the page and its size (e.g. { page: 'page', size: 'limit' }) */ paged?: {
        page?: string;
        size?: string;
    };
}
/** The app's shell as the screen and the door take it: the same two hooks as the Host's. */
export type Shell = {
    /** `id`: the step's own id, the same one the yes was given for (Step.id), so the app can tell the approved line by it */
    run(command: string, o: {
        signal: AbortSignal;
        id?: string;
    }): Promise<ShellRun>;
    catalog(): ShellTool[] | Promise<ShellTool[]>;
    /** What a whole command line needs, as the app reads it (a pipe or a script can act though its first command only
     *  looks); without it, the catalog's `needs` of its command. */
    needsOf?(command: string): 'look' | 'traffic' | 'act' | Promise<'look' | 'traffic' | 'act'>;
};
/** Whether the app measures what it looks after: its own `measure`, or its shell (run and catalog) through the planner. */
export declare const measures: (h?: Host) => boolean;
/** The host's shell, when it gives both hooks. */
export declare const shellOf: (h?: Pick<Host, 'run' | 'catalog'>) => Shell | null;
/** One fact of a file, as the app tells it. */
export interface FileFact {
    name: string;
    asked: RegExp;
    said: string;
}
/** Hooks of the app that threw or rejected, newest last (at most 20): for the app's log. */
export declare const hookFailures: () => readonly string[];
export declare const setHost: (h: Host) => void;
export declare const host: () => Host;
/** The app's own name as a pattern for a regular expression ("PDFBrick", spaces as any space), or one that never
 *  matches when the host names none. */
export declare const appName: () => string;
/** One feature of the app, as the person may name it. */
export interface AppFeature {
    /** the name the app uses now, e.g. "AdeeboShell" */
    name: string;
    /** names it had before, e.g. "Terminal" */
    aka?: string[];
    /** words people use for it, e.g. "command line" */
    words?: string[];
    /** one plain line on what it does */
    what?: string;
}
/** A heavy job MindBot hands to the app (Host.runHeavy) */
export interface HeavyJob {
    kind: 'study';
    space: string;
    slices: number;
    deep: boolean;
    now?: number;
}
/** A data file, parsed: from the app's folder when it ships this engine's and the file is as built (data-check.ts),
 *  else the bundled copy. */
export declare function dataFile<T>(path: string, bundled: () => Promise<{
    default: unknown;
}>): Promise<T>;
/** The value of a bundled data file. In the built package a file asked for as it is needed is kept packed (scripts/build-lib.mjs `_open`, a
 *  name no word of a word page has): it is unpacked for the one who asks, and goes when they let it go. Kept as the module's own value,
 *  it stayed for good. */
export declare const opened: <T>(_path: string, m: {
    default: unknown;
    _open?: () => Promise<unknown>;
}) => Promise<T>;
