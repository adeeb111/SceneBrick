import type { Doc } from './find';
import type { Reply } from './chat-types';
type Note = (s: string) => void;
/** A question across files, answered; undefined when it is not one, or the book does not settle it. `out.closed` says
 *  the book read it as its own question over events that hold what it asks, and did not settle it: fail closed (Fable
 *  5.2's architecture review, 2a), so the files lane answers "I don't know" rather than let an older reader of the files'
 *  totals answer after it. A question of one document by its number, and one record's own figure, stay that file's. */
export declare function across(text: string, docs: Doc[], now: Date, note: Note, loose?: boolean, out?: {
    closed?: boolean;
    read?: boolean;
}): Reply | undefined;
export {};
