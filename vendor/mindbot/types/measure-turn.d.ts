import { type Offer } from "./host";
import type { Reply, Sources } from "./chat";
/** An offer as the app gave it, kept only when it has a call and a label; what it may say of itself (opens, reads, note) is kept */
export declare const validOffer: (x: unknown) => Offer | null;
export declare function complains(text: string): Promise<boolean>;
export declare function measuredTurn(text: string, src: Sources, note: (s: string) => void, last?: boolean): Promise<Reply | null>;
