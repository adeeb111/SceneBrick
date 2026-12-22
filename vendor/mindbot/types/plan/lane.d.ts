import type { Doc } from '../find';
import type { Reply } from '../chat';
/** The book's reply, when it answers. (`half`, a question read as a plan but not answered by one, is never set now
 *  that no plan is read here; kept in the shape search.ts reads.) */
export declare function planLane(text: string, docs: Doc[], now: Date | undefined, note: (s: string) => void): Promise<{
    reply?: Reply;
    half?: boolean;
    closed?: boolean;
    read?: boolean;
}>;
