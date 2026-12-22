import type { Reply, Sources } from './chat';
/** "What was the rent before?", "what did the rent use to be?", "what changed in my lease?"; null for anything else. */
export declare function beforeAnswer(t: string, src: Sources, note: (s: string) => void): Promise<Reply | null>;
