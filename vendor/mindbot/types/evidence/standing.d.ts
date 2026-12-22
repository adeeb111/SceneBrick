import type { Reply } from '../chat-types';
import { LABEL_ASKED, type Ask } from './ask';
export { LABEL_ASKED };
/** The header of a message: who, to whom, when, about what. */
export declare const HEADING: RegExp;
export declare const needsAll: (a: Ask) => boolean;
/** How a reply made before stands: it answers ("good"), it gave up, or it says something of another kind than was asked. */
export type Standing = 'good' | 'gave up' | 'unfit';
export declare function standing(r: Reply, a: Ask): Standing;
/** Whether a reply needs no second look, told without reading a file: it is sure and was worked out or read from a record, or it
 *  quotes a line that has the question's own words, of the kind asked, outside a file of messages. */
export declare function settled(text: string, r: Reply, now: Date): boolean;
