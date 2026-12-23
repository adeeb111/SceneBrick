import type { Doc } from './find';
import type { Reply } from './chat-types';
import type { Sources } from './chat';
import type { Pages } from './stages/scholar.js';
import { type KnownFile } from './known-fields';
/** A document given with the question, read as a known file is. */
export declare const fileOf: (d: Doc) => KnownFile;
export declare function across(text: string, src: Sources, pages: Pages, refused: (d: Doc) => boolean, said: readonly string[], one?: KnownFile): Promise<Reply | null>;
