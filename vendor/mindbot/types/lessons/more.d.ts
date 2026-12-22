import { type Answer, type Book, type Claim } from './types';
/** "Did the valve open?": forward from what happened, and back from what did not ("if A then B", and not B, so not A). */
export declare function whatFollowed(b: Book, t: string): Answer | null;
export declare function howOften(b: Book, t: string): Answer | null;
export declare function placedBy(b: Book, t: string): Answer | null;
/** Who holds a role ("the Falcon account's manager"), by what they do to it ("is managed by Omar") or by its name. */
export declare function holderOf(claims: readonly Claim[], question: string): {
    phrase: string;
    name: string;
    said: string;
} | null;
/** What the other steps could not say. */
export declare const more: (b: Book, t: string) => Answer | null;
