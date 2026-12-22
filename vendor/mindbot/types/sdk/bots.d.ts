import type { Offer } from '../host.js';
import type { ConnectedApps, Ability, Finding } from './apps.js';
export type Icon = 'mind' | 'pc' | 'doc' | 'net' | 'money' | 'book' | 'down' | 'search' | 'day' | 'bot';
/** A bot's colour: it has a face of its own, and is told from the others by its name first. */
export declare const COLOURS: readonly ['blue', 'teal', 'green', 'amber', 'coral', 'pink', 'violet', 'sky'];
export type Colour = typeof COLOURS[number];
export interface Routine {
    id: string; /** "HH:MM", this PC's time */
    at: string; /** 0 Sunday to 6; none is every day */
    days?: number[];
    ask: string;
    on: boolean;
    last?: string;
}
export interface BotProfile {
    id: string;
    name: string;
    icon: Icon;
    colour?: Colour;
    /** what it looks after, in plain words: shown, and how MindBot knows to ask it */
    about: string;
    /** connected apps it may use, by id; 'all' is every one connected */
    apps: 'all' | string[];
    /** look: only reads. act: may also propose a change, done after a yes */
    may: 'look' | 'act';
    /** folders it answers from; none is every folder MindBot reads */
    folders?: string[];
    /** shared: MindBot's own memory. own: a separate one, kept to this bot */
    memory: 'shared' | 'own';
    /** may be asked from a phone or another agent (always look only) */
    remote: boolean;
    /** how it talks */
    tone?: 'short' | 'friendly' | 'detailed';
    /** said first when it answers on its own ("Check the Wi-Fi first.") */
    note?: string;
    /** writing: what is sent to it is text to correct, shorten or sum up (writing.ts), never something told */
    does?: 'writing';
    routines?: Routine[];
    on: boolean;
}
/** The bots MindBot Desktop starts with. One looks after everything that connects: the network, downloads, transfers and other machines, with AdeeboMeter, Veraxfer or any
 *  app that knows about them, and MindBot's own network and transfer knowledge where no app is needed (the owner, 19 December 2026). The rest are ready to add, for when the apps they need are connected. */
export declare const STARTERS: readonly BotProfile[];
export declare const MORE: readonly BotProfile[];
export declare const MAX_BOTS = 48;
/** The colour a bot has when none was chosen: always the same one for the same bot. */
export declare function colourOf(id: string): Colour;
/** A bot someone made, read back or brought in from a file: only its own fields, each in its bounds. Null when it is not one. It can
 *  never bring permissions with it: from a file (`trusted` false) it arrives looking only, with no app, and not reachable from outside. */
export declare function botFrom(x: unknown, trusted?: boolean): BotProfile | null;
/** Who asks: the person at this PC, or something further away (a phone, another agent), which can only look. */
export type Origin = 'here' | 'remote';
export interface Part {
    bot: string;
    app: string;
    tool: string;
    ok: boolean;
    worst: number | null;
    rows: {
        level: number | null;
        text: string;
    }[];
}
export interface TeamSays {
    text: string; /** what each bot found, for the screen */
    parts: Part[]; /** changes it can make, each waiting for a yes */
    offers: Offer[]; /** the bots asked */
    bots: string[];
}
export interface TeamOptions {
    apps: ConnectedApps; /** how many bots may look into one problem (3) */
    wide?: number; /** the app shows who speaks by itself, so a reply does not begin with the bot's name */
    showsWho?: boolean;
    store?: Pick<Storage, 'getItem' | 'setItem'>;
    key?: string;
    now?: () => Date;
    /** answers in words from what a bot knows (MindBot itself, with the bot's own memory and folders) */
    answer?(text: string, b: BotProfile, origin: Origin): Promise<string | null>;
}
export declare class Team {
    private list;
    private waiting;
    private n;
    private o;
    constructor(o: TeamOptions);
    private get key();
    private now;
    private save;
    bots(): readonly BotProfile[];
    /** Adds a bot or changes one. False when it is not one, or there is no room. */
    put(x: unknown, o?: {
        fromFile?: boolean;
    }): BotProfile | null;
    remove(id: string): void;
    /** The bot a message is said to ("@PC Doctor …", "ask the Network Engineer to …"), and the message without its name. */
    called(text: string): {
        bot: BotProfile;
        text: string;
    } | null;
    private suits;
    /** The bots a message suits, best first. */
    suited(text: string): BotProfile[];
    /** The connected apps a bot can use now. */
    reaches(b: BotProfile): string[];
    /** Every tool a bot may be given to work with, best for the message first; `down`: apps that did not answer. */
    tools(b: BotProfile, text: string, origin?: Origin): Promise<{
        tools: Ability[];
        down: string[];
    }>;
    look(a: Ability, args: Record<string, unknown>): Promise<Finding>;
    propose(b: BotProfile, a: Ability, args: Record<string, unknown>): Offer;
    nameOf(app: string): string;
    private wrote;
    /** A message for a bot whose work is writing: its text corrected, shortened or summed up. Null for another bot, for someone in danger, and for what is no text to work on. */
    writing(text: string, to?: string | null): Promise<TeamSays | null>;
    /** What the team makes of a message: null when it is nothing for an app or a bot (MindBot answers as always). */
    turn(text: string, o?: {
        origin?: Origin;
        signal?: AbortSignal; /** it may only look, and nothing is offered (a routine, with nobody there to say yes) */
        looks?: boolean; /** the bot the person has open: asked as if named, and when it has nothing for it MindBot answers */
        to?: string;
    }): Promise<TeamSays | null>;
    private who;
    private voice;
    private withArgs;
    private single;
    private together;
    private offer;
    /** The person pressed yes on an offer. From further away it is always refused. */
    yes(call: string, o?: {
        origin?: Origin;
    }): Promise<{
        ok: boolean;
        summary: string;
    }>;
    /** Routines whose time has come since they last ran, each marked as run. One missed while the PC was off runs once, the same day only. */
    due(): {
        bot: BotProfile;
        routine: Routine;
    }[];
    /** Runs a routine: it can only look, as nobody may be there to say yes. */
    routine(b: BotProfile, r: Routine): Promise<TeamSays | null>;
}
