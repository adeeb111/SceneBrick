/** Forgets everything said of order in which every one of these words is. How many things went. */
export declare const forgetOrderOf: (want: readonly string[]) => number;
/** What is kept of order, each as it was said, with how to forget it (forget-told.ts). */
export declare const orderSaid: () => {
    said: string;
    undo: () => boolean;
}[];
/** Keeps what a sentence puts in order. How many things it said. */
export declare function tell(text: string): Promise<number>;
export interface Said {
    text: string;
    why: string;
}
/** Answers a question of order from what was told; null when it is none, or what was told does not say. */
export declare function ask(question: string): Promise<Said | null>;
