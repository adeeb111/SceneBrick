import { type Kind } from './thread-core';
export * from './thread-core';
/** One of your messages, kept in the thread, masked. Returns how long it was since the one before (for "welcome back").
 *  `keep` false: you were here, but nothing of what you said is kept (a secret told). */
export declare const heard: (text: string, now?: number, keep?: boolean) => number;
/** What is never kept as typed: card, account and ID numbers, long numbers, email addresses, what follows
 *  "password", "PIN", "code is", "token is", "API key:", "community is" or "pre-shared key is", and anything shaped like a key (sk-..., ghp_..., AKIA..., a JWT,
 *  a long run of letters and digits mixed). */
export declare function masked(text: string): string;
/** "back to the invoices", "anyway, back to my rent question": the last question you asked that names it. */
export declare function backTo(text: string, now?: number): string | null;
/** What a thing of yours is called, said back: "my car broke down" → "your car"; "moving to Dhaka" → "the move to Dhaka". */
export declare function topicOf(text: string): string;
/** Something you told Ask about your life that is worth asking about later. */
export declare function opened(kind: Kind, said: string, text: string, now?: number): void;
/** "it's still not fixed", "they fixed it", "it went well": a short line about the last thing you told Ask (in the
 *  last 2 days), answered about that thing. */
export declare function followOn(text: string, now?: number): string | null;
/** "the laptop", "my car": the answer to "do you mean your car or your laptop?" (asked in the last 10 minutes). */
export declare function whichOne(text: string, now?: number): string | null;
/** The follow-up just asked, answered: settled as followOn settles a thing. */
export declare function answerAsked(good: boolean, now?: number): string | null;
/** "what did I say about my boss?", "did I tell you about the move?": your own words from the thread, with when. */
export declare function earlier(text: string, now?: number): string | null;
