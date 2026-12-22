import type { Reply } from '../chat-types';
export declare function heard(text: string, r: Reply): Promise<Reply>;
/** Everything told that is said as so, in order, from the stores that keep it. */
export declare function toldNow(): Promise<{
    said: string;
    at: number;
}[]>;
