import { type Answer, type Book } from './types';
export interface HolderNode {
    key: string;
    name: string;
    said: string;
    at: number;
    former: boolean;
    year?: number;
    words: string[];
}
/** Builds a directed precedence graph over all role holders and transitively linked succession statements. */
export declare function buildRoleTimeline(b: Book, roleW: string[], verb?: string): {
    order: HolderNode[];
    predOf: Map<string, HolderNode>;
    current: HolderNode | null;
};
/** Answers "Who was <role> before <Name>?" and "Who is/verbs <role> (now)?" using the temporal precedence graph. */
export declare function answerTemporalRole(b: Book, t: string): Answer | null;
