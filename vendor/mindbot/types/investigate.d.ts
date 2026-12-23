import type { Shell, ShellTool, ShellInput } from './host';
import { type TimeRange } from './time-range';
import { type Meaning } from './meaning';
/** What was said before the goal, as the screen or the door keeps it. */
export interface Conversation {
    /** things named earlier ("example.com", "the router", "PE1-OTT"), newest last */
    targets?: string[];
    /** files named or opened earlier (full paths), newest last */
    files?: string[];
    /** earlier results (a command's data), newest last: their values fill inputs of the same name */
    readings?: Record<string, unknown>[];
}
export interface Goal {
    goal: string;
    /** what it is about, when the caller knows (a site, a device, a file) */
    target?: string;
    /** quick: at most 2 commands; full: at most 4 (3 unless said) */
    depth?: 'quick' | 'full';
    conversation?: Conversation;
    /** files the goal may name by their names (an agent's folders, full paths): only one its words name fills a file
     *  input, never one because it is there */
    files?: string[];
    /** the app's state now, by input name or type ("folder": the folder open, "file": the file open) */
    state?: Record<string, string | string[]>;
    now?: Date;
}
export interface Step {
    id: string;
    tool: ShellTool;
    command: string;
    args: Record<string, string | string[]>; /** required inputs nothing gave */
    missing: string[];
}
export interface Evidence {
    tool: string;
    command: string;
    numbers: Record<string, number | string | boolean>;
    verdict?: string;
    level?: string;
    exit: number;
}
export interface Investigation {
    verdict: string;
    level: 'bad' | 'warn' | 'fine' | 'unknown';
    evidence: Evidence[];
    /** the command lines run, in order */
    ran: string[];
    /** what can be done next: a command not needed or not run, an input to give, the act waiting for a yes */
    next: string[];
    /** the commands planned, in order */
    planned: string[];
    /** an act waiting for the person's yes, by its exact command line, and the steps after it */
    waiting?: Step;
    rest?: Step[];
    /** the host refused a command (its allowance, a setting it keeps closed): its own words */
    refused?: string;
    /** the time read from the goal */
    time?: TimeRange;
    /** a setting to change (the settings command: inputs `key` and `value`) */
    setting?: {
        key: string;
        value: string;
        command: string;
    };
}
/** The command line for a command and its inputs: `name --input value`, or the value bare where it is positional. Once a
 *  positional input is left out, the ones after it are written `--name value`: a bare word would take the empty one's place.
 *  Each value is one word (quote above); one that starts with - is written after its `--name`, never bare. */
export declare function commandLine(t: ShellTool, args: Record<string, string | string[]>): string;
/** The commands for a goal, in the order it says them, with their inputs; none when nothing in the catalog says it. */
export declare function planTools(g: Goal, catalog: ShellTool[], meaning?: Meaning | null): Step[];
/** When no command is sure to answer a goal (its words are shared by many, "dns" in a catalog of hundreds): the commands
 *  nearest to it that only look, each as a line to run, those with the goal's words in their name first. Never an act. */
export declare function nearestCommands(g: Goal, catalog: ShellTool[], most?: number): string[];
/** Runs steps through the shell one by one (one session), each act only with a yes. */
export declare function runSteps(steps0: Step[], shell: Pick<Shell, 'run' | 'needsOf'>, o?: {
    yes?: (s: Step) => Promise<boolean> | boolean;
    signal?: AbortSignal;
    onlyLooks?: boolean;
}): Promise<Omit<Investigation, 'planned'>>;
/** A goal investigated with the app's shell: planned from its catalog, run, and put together. `yes`: the person's yes
 *  for one act, by its exact command line; without it every act waits (Investigation.waiting). */
/** At most this long for the app to list its commands (milliseconds). */
export declare const CATALOG_MS = 8000;
export declare function investigate(g: Goal, shell: Shell, o?: {
    yes?: (s: Step) => Promise<boolean> | boolean;
    signal?: AbortSignal;
    meaning?: Meaning | null;
    catalogMs?: number; /** only looks run here: traffic waits as an act does (Step in `waiting`) */
    onlyLooks?: boolean;
}): Promise<Investigation>;
/** An investigation in words, for a reply or an agent: the verdict, each command's figures, what ran, what is next. */
export declare function investigationText(v: Investigation): string;
export type { ShellInput };
/** Each command's figures as rows for the screen (at most four a command). */
export declare const factsOf: (v: Investigation) => {
    name: string;
    value: string;
    level?: "bad" | "fine" | "unknown" | "warn" | undefined;
}[];
/** The steps planned after an offer's act, to run once it is done. */
export declare const stepsAfter: (offer: object) => Step[];
/** The id of the step an offer stands for (given to Shell.run with its line). */
export declare const stepIdOf: (offer: object) => string | undefined;
/** An investigation as a reply for the screen: a setting to change, or the verdict with its figures; the act waiting
 *  for a yes is an offer by its exact command line (`run:` and the line), run only on the person's press. */
export declare function investigationReply(v: Investigation): import('./chat-types').Reply;
