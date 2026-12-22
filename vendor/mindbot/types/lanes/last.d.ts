import type { Reply, Sources } from '../chat';
export declare function lastTurn(text: string, src: Sources, r: Reply): Promise<Reply>;
/** Common knowledge (src/world/ask.ts), as a reply that says where it is from; null when it has nothing. */
export declare function worldReply(text: string, src: {
    why?: string[];
}, last?: boolean): Promise<Reply | null>;
