import type { Offer } from '../host.js';
/** the offer that lets the person allow an app: what takes it opens the place where they do (the host's) */
export declare const ALLOW = "hands:allow";
export interface HandsApp {
    path: string;
    name: string;
    same: boolean;
    there: boolean; /** seconds it may still be pressed in */
    left: number;
}
export interface HandsWindow {
    id: number;
    path: string;
    title: string;
    front: boolean;
}
export type Does = 'press' | 'switch' | 'choose' | 'open' | 'type';
export interface Control {
    id: string;
    role: string;
    name: string;
    inside: string;
    enabled: boolean;
    acts: Does[];
    on: boolean | null;
    never: string | null;
}
export interface HandsSide {
    list(): Promise<HandsApp[]>;
    windows(): Promise<HandsWindow[]>;
    look(path: string, window: number): Promise<{
        controls: Control[];
        all: boolean;
    }>;
    show(path: string, window: number, id: string): Promise<void>; /** asks the person outside this window; false when they said no */
    start(path: string): Promise<boolean>;
    stop(): void | Promise<void>;
    act(a: {
        path: string;
        window: number;
        id: string;
        name: string;
        act: Does;
        text?: string;
        follows: boolean;
    }): Promise<string>;
}
export interface HandsSays {
    text: string;
    offers: Offer[]; /** it found what was meant (or the screen itself was asked for): no other answer is better */
    sure?: boolean;
}
interface Step {
    verb: Does;
    want?: boolean;
    target: string;
    text?: string;
}
/** What is asked, as steps: "open Settings, then turn on dark theme". Empty when no step is one. */
export declare function steps(text: string): Step[];
/** How well a control's name fits what was asked for, 0 to 1. The panel it is in helps only to tell two alike apart. */
export declare function fits(target: string, c: Pick<Control, 'name' | 'inside'>): number;
export declare class Hands {
    private asked;
    private last;
    private n;
    private waiting;
    private stopped;
    private running;
    private side;
    private now;
    constructor(side: HandsSide, now?: () => number);
    /** Whether a message is about a window's own parts, so it is for these hands before an app's tools. */
    static screen(text: string): boolean;
    /** Whether a message asks for a control of some app, named or not, and for nothing else: such a message is never looked up in files. */
    static asks(text: string): boolean;
    /** Whether a message answers "Which app?", asked just before. */
    answers(text: string): Promise<boolean>;
    /** The app just spoken of, if any. */
    about(): string | null;
    private guess;
    private which;
    private window;
    private find;
    private offer;
    /** What these hands make of a message: null when it is not for an allowed app's window. */
    turn(text: string, o?: {
        only?: boolean;
    }): Promise<HandsSays | null>;
    private missing;
    private doors;
    private all;
    /** Ends a run of steps, and what was allowed. */
    halt(): void;
    /** The person pressed yes on an offer: one time, exactly that. */
    yes(call: string): Promise<{
        ok: boolean;
        summary: string;
    }>;
}
export {};
