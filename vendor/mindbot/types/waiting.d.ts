import { type Turn } from './turn';
export declare const WAITING_KEYS: Partial<Record<NonNullable<Turn['waiting']>, string>>;
export declare const WHICH_ASKED = "ask.whichpending";
export declare function waitingOn(): Turn['waiting'];
export declare function turnNo(): number;
export declare function nextTurnNo(): number;
/** Whether a question asked at turn `n` is answered by this message (the one right after it). */
export declare const answersNow: (n: unknown) => boolean;
/** This message's guesses so far, and a reading that may become one. */
export declare const guessed: () => {
    guesses: string[];
    pending?: {
        what: string;
        words: string[];
    };
};
export declare function openTurn(text: string, prev?: string, whole?: boolean, doing?: boolean): Turn;
export declare const GREET_CUE: RegExp;
export declare const NAMED: RegExp;
export declare const TAUGHT_BY_A_WORD: RegExp;
/** Loads the finer readings when this message has a shape they read. */
export declare function fineFor(text: unknown): Promise<void>;
