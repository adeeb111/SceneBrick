import { type Doc } from '../find';
import { type Query } from './query';
import type { Book } from './build';
export type WordRole = 'book' | 'value' | 'operator' | 'flow' | 'function' | 'unplaced';
export interface Placed {
    word: string;
    role: WordRole;
}
/** The question's words, each with the role that claims it. */
export declare function placeWords(Q: Query, book: Book, now?: Date): Placed[];
/** The question's name words (those the book claims), and the words no role claims. */
export declare function rolesOf(Q: Query, book: Book, now?: Date): {
    names: string[];
    unplaced: string[];
};
/** "How much notice do I need to give": the number the files print beside that word, when they print one and only one. */
export declare function fieldBeside(Q: Query, docs: Doc[]): {
    said: string;
    text: string;
    path: string;
    name: string;
    where?: string;
} | undefined;
/** "How much notice", "how much tuition": the noun after "how much" is what the answer measures, decided by how the
 *  files print it, read by the one value scanner (values.ts): beside an amount of money it is money; beside only other
 *  values (a number of days, a count) it is a field of a file and no measure of the book; printed with no value, or
 *  not at all, it stays the book's (an unprinted word is then unplaced and closes the question). */
export declare function measuredOf(Q: Query, docs: Doc[]): 'money' | 'field' | undefined;
