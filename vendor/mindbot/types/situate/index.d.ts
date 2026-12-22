import type { Reply } from '../chat-types';
/** Whether something said back, or a list of steps, is the kind of thing the question asked for. */
export declare function fits(question: string, reply: string): boolean;
export declare function after(text: string, r: Reply): Promise<Reply>;
