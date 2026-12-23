import type { Worth } from '../clean';
export interface Chunk extends Worth {
    shape: string;
    values: string[];
    as: string;
}
export declare const keepAll: (l: Chunk[]) => void;
/** A question's shape and the values in it, in order. */
export declare function shapeOf(text: string): {
    shape: string;
    values: string[];
};
export declare const read: () => Chunk[];
/** The plan reader could not answer this question: kept for the next two messages, in case it is asked again. */
export declare function stuck(text: string): void;
/** A plan answered this question: when it is a rewording of one it got stuck on, it waits for whether it was right. */
export declare function answered(text: string): void;
/** Every message, heard where its turn starts: after a rewording's answer, "that's right" keeps the rewording. */
export declare function heard(text: string): void;
/** A question of a shape you confirmed a rewording for, read as that rewording with its own values: the question to
 *  give the plan reader, and the one it was confirmed for. Null when none fits. */
export declare function reworded(text: string): {
    as: string;
    was: string;
} | null;
type R = import('../chat').Reply;
/** After a turn (chat.ts respond): a question that found nothing is read as a rewording you confirmed for its shape,
 *  said as a guess, or waits for one; an answer to a rewording waits for whether it was right. */
export declare function settle(text: string, r: R, again: (t: string) => Promise<R>): Promise<R>;
/** Every kept rewording forgotten. */
export declare function forgetChunks(): void;
export {};
