import type { Doc } from './find';
import type { Reply } from './chat-types';
import type { Sources } from './chat';
import type { Pages } from './stages/scholar.js';
export declare const PRIVATE: RegExp;
export declare function told(): Promise<string[]>;
/** A question that names one file ("according to bill-12.txt, ..."): that file alone, its field by the words asked
 *  (field-question.ts), in the file given or, when it is gone, in what study kept of it. */
export declare function oneFile(text: string, src: Sources, pages: Pages, refused: (d: Doc) => boolean): Promise<{
    reply: Reply | null;
    src: Sources;
} | null>;
