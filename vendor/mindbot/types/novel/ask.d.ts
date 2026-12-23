import type { Doc } from '../find';
import type { Reply } from '../chat-types';
/** A question about a novel in these files, answered; undefined when it asks nothing of one. */
export declare function novelAnswer(text: string, docs: Doc[]): Reply | undefined;
