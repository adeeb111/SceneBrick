import { type Doc, type Passage } from '../find';
import { type Span } from '../when';
import type { FieldWords } from '../domains/fields';
import type { Reply } from '../chat-types';
type Fields = typeof import('../fields');
export declare function newestFirst(ps: Passage[], own: Doc[], question: string, note: (s: string) => void): Promise<{
    ps: Passage[];
    lead: string;
} | {
    ask: Reply;
} | undefined>;
/** The field asked, from the record it belongs to: the line, a lead to say with it, or a question back. */
export declare function fieldStep(field: FieldWords, F: Fields, unsaid: string, note: (s: string) => void, own: Doc[], top?: Passage, span?: Span | null): Promise<{
    passage?: Passage;
    lead?: string;
    choose?: Reply;
}>;
export {};
