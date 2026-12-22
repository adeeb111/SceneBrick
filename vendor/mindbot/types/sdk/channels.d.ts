/** The one check every app pairs with a Channel's look-only answer: whether MindBot's engine takes a message first
 *  (someone in danger or distress, something told, taught or to be forgotten), before an app, a bot or a model.
 *  An app's `answer` for a phone asks `await engineFirst(text)` and gives such a message to its MindBot, never to a
 *  tool. `inDanger`: the engine's own reading of danger alone. */
export { engineFirst, inDanger } from './first.js';
/** One message as a service gives it. `private`: one person, not a group. */
export interface Incoming {
    id: number;
    chat: string;
    from: string;
    name: string;
    text: string;
    private: boolean;
    at: number;
}
export interface Provider {
    /** New messages after `after`, waiting up to `waitS` seconds for one. */
    next(after: number, waitS: number, signal: AbortSignal): Promise<Incoming[]>;
    send(chat: string, text: string, signal?: AbortSignal): Promise<void>;
    /** Who the account is, to show before pairing. */
    who(signal?: AbortSignal): Promise<string>;
    /** The person's own chat with themselves, where that is the only one ever given (WhatsApp): linking already showed whose it is, so there is no code. */
    own?(): {
        chat: string;
        from: string;
        name: string;
    } | null;
    /** Told of a picture to scan while it is being linked, and of none when that is over. */
    linking?(show: (q: Scan | null) => void): void;
    /** Told why when the other side can't be reached while it keeps trying by itself, and null once it is back. */
    troubled?(show: (why: string | null) => void): void;
    /** Lets go of the connection. `forget`: unlinks this PC too. */
    close?(forget?: boolean): void | Promise<void>;
}
/** A QR code: how many squares a side, and each as 1 (dark) or 0, row after row. */
export interface Scan {
    size: number;
    bits: string;
}
/** The service refused the account (a wrong or revoked token): trying again will not help. */
export declare class Refused extends Error {
    constructor(m: string);
}
/** Asked to slow down. */
export declare class Slow extends Error {
    readonly seconds: number;
    constructor(seconds: number);
}
/** Telegram's Bot API. `token` is the person's own bot's; it is only ever put in the address of Telegram's own server, and in no error. */
export declare function telegram(token: string, o?: {
    fetch?: typeof fetch;
    base?: string;
}): Provider;
/** Discord, through the person's own bot. Messages come over a connection this PC opens; the bot's direct messages can be read with no special permission,
 *  and nothing said in a server is asked for. `api` sends a request where the window may not reach Discord itself. */
export declare function discord(token: string, o?: {
    api?: (method: 'GET' | 'POST', path: string, body?: object) => Promise<{
        status: number;
        body: unknown;
    }>;
    fetch?: typeof fetch;
    base?: string;
    gateway?: string;
    socket?: (url: string) => WebSocket;
}): Provider;
/** The WhatsApp helper (desktop/whatsapp), a line of JSON each way. */
export interface Helper {
    send(line: string): Promise<void>;
    close(): void;
}
/** WhatsApp, with this PC as a linked device, like WhatsApp Web: a QR code is scanned once. The helper gives only what the person writes in their own "Message
 *  yourself" chat, and writes only there. `key` locks what keeps it linked. WhatsApp does not support linked programs like this one, which the host says. */
export declare function whatsapp(start: (line: (l: string | null) => void) => Promise<Helper>, o: {
    key: string;
    name?: string;
}): Provider;
export interface ChannelStore {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
}
export interface ChannelState {
    on: boolean;
    state: 'off' | 'connecting' | 'waiting' | 'pairing' | 'trouble' | 'refused';
    account?: string; /** who it is paired with */
    with?: string; /** the code to send from the phone, while pairing */
    code?: string; /** what to scan with the phone, while linking */
    scan?: Scan;
    note?: string;
}
export declare class Channel {
    private ctl;
    private st;
    private kept;
    private pairing;
    private times;
    private told;
    private loop;
    private o;
    constructor(o: {
        provider: Provider;
        store: ChannelStore;
        key?: string;
        now?: () => number;
        random?: (n: number) => number[];
        /** MindBot's answer to a message from the phone: it must only look (bots.ts turn with origin 'remote'). */
        answer(text: string, signal: AbortSignal): Promise<string>;
        change?(s: ChannelState): void;
        wait?: (ms: number, signal: AbortSignal) => Promise<void>;
    });
    private get key();
    private now;
    private save;
    private say;
    state(): ChannelState;
    /** Starts asking for messages. */
    start(): void;
    stop(forget?: boolean): Promise<void>;
    /** A code to send from the phone within ten minutes; whoever sends it first is the one answered from then on. */
    pair(): string;
    /** Forgets the phone: nobody is answered until another is paired. */
    unpair(): void;
    /** A short alert to the paired phone (an app's event the person chose). False when there is none. */
    tell(text: string): Promise<boolean>;
    private run;
    private one;
}
