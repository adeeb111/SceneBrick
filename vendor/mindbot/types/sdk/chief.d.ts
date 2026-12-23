import type { Offer } from '../host.js';
import type { Origin, Team } from './bots.js';
export type JobState = 'waiting' | 'working' | 'again' | 'done' | 'failed';
export interface Job {
    n: number;
    text: string; /** who has it now */
    bot: string | null;
    state: JobState;
    tried: string[];
    said?: string;
    note?: string; /** which one of several at work under the same name (2, 3...) */
    copy?: number;
}
export interface ChiefSays {
    text: string;
    offers: Offer[];
    bots: string[];
    jobs: Job[];
}
export interface ChiefOptions {
    /** MindBot's own answer to a part no bot is for; null when it has none */
    answer?(text: string, origin: Origin): Promise<string | null>;
    /** a request taken apart by a language model, when there is one; null leaves it as it is said */
    plan?(text: string): Promise<string[] | null>;
    /** how many may work at the same time (3, at most 10), and how many of those may be the same bot (as many, at most 5) */ atOnce?: number | (() => number);
    same?: number | (() => number); /** milliseconds a bot has for a part before it is asked again (45,000) */
    patience?: number;
    now?: () => number;
    store?: Pick<Storage, 'getItem' | 'setItem'>;
    key?: string;
}
/** The parts of a request, as they were said. One part when it is one thing. */
export declare function partsOf(text: string): string[];
export declare class Chief {
    private log;
    private live;
    private team;
    private o;
    constructor(team: Team, o?: ChiefOptions);
    private get key();
    private now;
    /** Kept so that "how is the team" can be answered: which bot did what and whether it worked, never what was found. */
    note(bot: string, text: string, ok: boolean): void;
    forget(): void;
    /** Whether a message is for the chief without being sent to it: several parts, for different bots. */
    wanted(text: string): boolean;
    turn(text: string, o?: {
        origin?: Origin;
        signal?: AbortSignal; /** each time a part changes hands or state */
        watch?(jobs: readonly Job[]): void;
    }): Promise<ChiefSays>;
    private do;
    private many;
    private free;
    private within;
    private report;
    /** How the team is doing: what they did today, what went wrong, and what each is missing. */
    brief(): ChiefSays;
}
