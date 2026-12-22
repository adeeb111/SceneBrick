import type { Reply, Sources } from './chat-types';
/** Whether a question may be answered again from what it got before */
export declare function reusable(text: string, src: Sources): boolean;
/** The answer given before to this same question, when nothing it rests on changed */
export declare function reused(text: string, src: Sources): Promise<Reply | null>;
export declare function keepAnswer(text: string, src: Sources, r: Reply): Promise<void>;
