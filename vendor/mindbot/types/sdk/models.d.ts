export type Provider = 'ollama' | 'lmstudio' | 'anthropic' | 'openai' | 'google' | 'openrouter';
export interface ModelEntry {
    id: string;
    provider: Provider;
    model: string;
    /** a local server's address */ base?: string;
    /** USD per million tokens; a must for a cloud model */ priceIn?: number;
    priceOut?: number; /** USD a month; a must for a cloud model */
    budget?: number;
    /** how it did on the test, and when */ tried?: {
        right: number;
        of: number;
        at: number;
    };
}
export interface Use {
    all: string;
    bots: Record<string, string>; /** needed: MindBot answers what it can itself. always: every question */
    when: 'needed' | 'always'; /** text from the person's files may go to a cloud model */
    files: boolean;
}
export interface Wire {
    call(a: {
        provider: Provider;
        base?: string;
        path: string;
        body: unknown | null;
        signal?: AbortSignal;
    }): Promise<unknown>;
}
export interface Msg {
    role: 'user' | 'assistant';
    text: string;
}
export interface Answer {
    text: string;
    in: number;
    out: number;
    usd: number;
}
interface Month {
    month: string;
    usd: number;
    calls: number;
    in: number;
    out: number;
}
export declare class ModelStopped extends Error {
    constructor(m: string);
}
export declare const PROVIDERS: readonly {
    id: Provider;
    name: string;
    local: boolean;
    base?: string;
}[];
export declare const isLocal: (e: Pick<ModelEntry, 'provider' | 'model'>) => boolean;
export declare function localBase(url: string): string | null;
export declare class Models {
    list: ModelEntry[];
    use: Use;
    private spent;
    private going;
    private wire;
    private o;
    constructor(wire: Wire, o?: {
        store?: Pick<Storage, 'getItem' | 'setItem'>;
        key?: string;
        now?: () => Date;
    });
    private get key();
    private month;
    save(): void;
    /** Adds a model or changes one. What is missing, when it can't be used yet. */
    put(x: unknown): {
        entry: ModelEntry;
    } | {
        missing: string;
    };
    remove(id: string): void;
    /** The model for a bot (null: MindBot itself); null when it works offline. */
    for(bot: string | null): ModelEntry | null;
    month$(id: string): Month;
    private cost;
    /** Why it may not be called now; null when it may. `chars`: how long what would be sent is. */
    paused(e: ModelEntry, chars?: number, out?: number): string | null;
    /** One question to a model. Counted against its budget before it is sent, at the most it could cost, and set right after. */
    ask(e: ModelEntry, system: string, msgs: Msg[], o?: {
        signal?: AbortSignal;
        out?: number;
    }): Promise<Answer>;
    /** The models a provider has now, with prices where they are known. */
    offered(provider: Provider, base?: string): Promise<{
        model: string;
        priceIn?: number;
        priceOut?: number;
    }[]>;
    /** Tries a model on questions with known answers: following the form asked for, choosing the right tool, staying with what it was given, and not obeying text it only reads. */
    trial(id: string): Promise<{
        right: number;
        of: number;
    }>;
}
/** The first JSON object in a model's answer, whatever it wrapped it in; null when there is none. */
export declare function jsonIn(t: string): Record<string, unknown> | null;
export {};
