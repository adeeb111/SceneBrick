export interface Said {
    text: string;
    why: string;
}
/** Whether a story has been told in this conversation. */
export declare const told: () => boolean;
/** Forgets the events of the story that name every one of these words. How many went. */
export declare function forgetOf(want: readonly string[]): number;
/** Forget the story (forget.ts, "forget everything"). */
export declare const forgetStory: () => void;
/** Read one sentence of a story into the world; true when it said something the world keeps. */
export declare const tell: (text: string) => boolean;
/** One message of a story: a question about it is answered, a sentence of it is kept; null when it is neither. */
export declare function turn(text: string): Said | null;
/** Answer a question about the story told; null when it is not one, or the story does not say. */
export declare function ask(question: string): Said | null;
