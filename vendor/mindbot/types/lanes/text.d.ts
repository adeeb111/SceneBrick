import type { Reply, Sources } from '../chat-types';
/** A request to check or fix the writing of the text that follows it: which, and the text. */
export declare function grammarAsk(text: string): {
    mode: 'check' | 'fix';
    text: string;
} | null;
export declare function proofTurn(text: string): Promise<{
    reply: Reply;
    why: string;
} | null> | null;
export declare function pastedTurn(text: string, src: Sources): Promise<Reply | null>;
/** A screenshot named the way people name one (lanes/steps.ts SCENE_NAME). */
export declare function sceneTurn(t: string, src: import('../chat').Sources, note: (s: string) => void): Promise<import('../chat').Reply | null>;
