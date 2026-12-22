import type { Offer } from '../host.js';
/** A running app's input and output, a line at a time (the host starts the program: src/node.ts stdioLine, or the desktop app's Rust side). */
export interface Line {
    send(line: string): void | Promise<void>;
    onLine(f: (line: string) => void): void;
    onClose(f: (why?: string) => void): void;
    close(): void | Promise<void>;
}
export type Access = 'off' | 'look' | 'act';
export interface AppEntry {
    id: string;
    name: string;
    access: Access; /** tools the person turned off */
    off?: string[];
    open(): Promise<Line>;
}
/** One thing an app can do. `needs`: what the app says of it; a tool that does not say it only reads is taken to change something. */
export interface Ability {
    app: string;
    tool: string;
    title: string;
    what: string;
    needs: 'look' | 'act';
    input: Schema;
}
interface Schema {
    properties?: Record<string, {
        type?: string;
        enum?: unknown[];
        description?: string;
        default?: unknown;
    }>;
    required?: string[];
}
/** 0 fine, 1 worth a look, 2 a problem; null when the app does not say. */
export interface Row {
    level: number | null;
    text: string;
}
export interface Finding {
    app: string;
    tool: string;
    ok: boolean;
    lead: string;
    rows: Row[];
    worst: number | null; /** what the app answered, as it came (for a reader that needs its numbers: sources.ts) */
    data?: unknown;
}
export interface Choice {
    ability: Ability;
    args: Record<string, unknown>; /** what it needs and the message does not say */
    missing: string[];
    score: number;
}
export declare class AppFailed extends Error {
    constructor(message: string);
}
/** How well a tool fits the words, 0 to 1: the share of the message's telling words that its name or its description has. */
export declare function fit(words: readonly string[], a: Ability, rare: (w: string) => number, enough?: number): number;
/** An address in a message: a site's name or an IP address. */
export declare const HOST: RegExp;
/** The inputs a message gives a tool, by what its schema asks for; what is asked for and not said is in `missing`. */
export declare function inputsFor(text: string, a: Ability, now?: Date): {
    args: Record<string, unknown>;
    missing: string[];
};
export declare function rowsOf(x: unknown, max?: number): Row[];
export declare class ConnectedApps {
    private clients;
    /** Adds an app, or changes what it may be used for. */
    connect(e: AppEntry): Promise<void>;
    disconnect(id: string): Promise<void>;
    list(): {
        id: string;
        name: string;
        access: Access;
    }[];
    nameOf(id: string): string;
    set(id: string, o: {
        access?: Access;
        off?: string[];
    }): void;
    /** Everything an app offers now, whatever is allowed (for the screen that lists it). */
    offers(id: string): Promise<Ability[]>;
    private use;
    /** The tools that fit a message, best first; `apps`: only these. An app that cannot be reached is left out, and named in `down`. */
    pick(text: string, o?: {
        apps?: readonly string[];
        now?: Date;
        least?: number; /** what the bot asked looks after: a tool may fit that instead of the words */
        about?: string;
    }): Promise<{
        choices: Choice[];
        down: string[]; /** what would fit best of all, were it allowed */
        closed?: Ability;
    }>;
    private named;
    /** The connected apps a message names. */
    mentioned(text: string): string[];
    /** Runs one tool. What changes something runs only with `approved`: a yes given on this PC for exactly this (bots.ts keeps it). */
    run(a: Ability, args: Record<string, unknown>, o?: {
        approved?: boolean;
    }): Promise<Finding>;
    close(): Promise<void>;
}
export type { Offer };
