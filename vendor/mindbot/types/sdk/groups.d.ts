import type { BotProfile, Team } from './bots.js';
export interface Group {
    id: string;
    name: string; /** the bots' ids, in the order they were added */
    bots: string[];
}
export declare const MAX_GROUPS = 24, MAX_IN = 8;
/** A group as kept or given: only its own fields, each in its bounds. Null when it is not one. */
export declare function groupFrom(x: unknown): Group | null;
export declare class Groups {
    private list;
    private store?;
    private key;
    constructor(o?: {
        store?: Pick<Storage, 'getItem' | 'setItem'>;
        key?: string;
    });
    private save;
    groups(): readonly Group[];
    /** Makes a group, or changes the one with this id. Null when it has no name or nobody in it, or there is no room. */
    put(x: {
        id?: string;
        name: unknown;
        bots: unknown;
    }): Group | null;
    remove(id: string): void;
    /** A bot that was removed leaves its groups; a group with nobody left goes too. Which groups went. */
    left(bot: string): string[];
}
/** Who a message in a group is for, and what it says to them without their names. `named` is false when it named nobody: then those it suits, best first, or
 *  nobody when it suits none of them (MindBot answers). Two things asked at once are each given to the one they suit (`own`: what each is asked). */
export declare function speakers(text: string, group: Group, team: Pick<Team, 'bots' | 'suited'>): {
    bots: BotProfile[];
    text: string;
    named: boolean;
    own?: ReadonlyMap<string, string>;
};
export interface Voice<R> {
    bot: BotProfile | null;
    reply: R;
}
/** Asks each in turn and keeps what they said: the same answer is said once, by the first to say it, and one with nothing to say is left out, unless it was
 *  asked by name. `ask` with null is MindBot itself, asked when nobody else answered. */
export declare function inGroup<R>(o: {
    text: string;
    group: Group;
    team: Pick<Team, 'bots' | 'suited'>;
    ask(b: BotProfile | null, text: string): Promise<R>; /** the words of a reply; '' when it says it does not know */
    said(r: R): string;
    watch?(b: BotProfile | null, state: 'waiting' | 'working' | 'done', who: readonly (BotProfile | null)[]): void;
}): Promise<Voice<R>[]>;
