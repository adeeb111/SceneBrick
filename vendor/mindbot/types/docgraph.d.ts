import { type Doc } from './find';
/** Reads the cards of a folder's files ahead of the first question, a few at a time, as indexing reads ahead
 *  (index.ts warm): the first question about a big folder then pays nothing for them. */
export declare function warmCards(docs: Doc[], step: () => Promise<unknown>, stop?: () => boolean): Promise<void>;
/** Files ranked by how well they fit the question, best first, with how much of the question's weight each holds.
 *  Empty when no file's card holds a word of the question. */
export declare function rankDocs(question: string, docs: Doc[]): {
    d: Doc;
    fit: number;
}[];
/** The files to search lines in: those that fit the question about as well as the best one, a few at most. All of
 *  them when none fits by what it is (no word of the question on any card), or when there are few files. */
export declare function narrowDocs(question: string, docs: Doc[], most?: number): Doc[];
