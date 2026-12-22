import type { Reply } from './chat-types';
/** Whether a sentence states something lasting about you or someone you named. */
export declare function lasting(text: string): boolean;
/** Keeps a plain sentence about you, or null when it isn't one to keep. */
export declare function keepPlain(text: string): Promise<Reply | null>;
