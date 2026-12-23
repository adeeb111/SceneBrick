import type { Doc } from './find';
import type { Sources } from './chat';
import { type Pages } from './stages/scholar.js';
export type StudiedDoc = Doc & {
    studied: true;
    partly?: {
        read: number;
        total: number;
    };
};
type Folder = NonNullable<Sources['index']> & {
    list(): Promise<string[]>;
};
/** Every studied file not among `given`, as a document. */
export declare function studiedDocs(pages: Pages, given: ReadonlySet<string>): StudiedDoc[];
/** A turn's sources with what study kept added: the files it is not given, and an index over all of them read as a
 *  folder index is (every file by its facts for a question about all of them, chat.ts guarded). A turn given every
 *  studied file is left as it is. */
export declare function withStudied(src: Sources, pages: Pages, refused: (d: Doc) => boolean, folder?: Folder, text?: string): Promise<Sources>;
export {};
