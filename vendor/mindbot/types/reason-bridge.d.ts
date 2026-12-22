import type { Reply, Sources } from './chat';
import type { Answer } from './lessons';
export interface BridgeLine {
    text: string;
    from: string;
    modified?: number;
}
export interface BridgeOptions {
    signal?: AbortSignal;
    maxMs?: number;
}
/** Collects active user-told statements from notes, named-entity facts (preserving negation), and said facts. */
export declare function toldLines(): Promise<BridgeLine[]>;
/** Reasons over what you taught together with ephemeral lines (memory + documents), detecting cross-file conflicts. */
export declare function answerWithLines(question: string, lines: BridgeLine[], opts?: BridgeOptions): Promise<(Answer & {
    from: string[];
    disagree?: boolean;
}) | null>;
/** Runs cross-source unified reasoning (memory + lessons + live documents) with memory-driven query expansion and real citations. */
export declare function bridgeAnswer(text: string, src: Sources, opts?: BridgeOptions): Promise<Reply | null>;
