import type { Reply, Sources } from '../chat-types';
import type { Doc } from '../find';
/** The files the question names, by their whole name (with or without its type), in the order named. */
export declare function namedIn(text: string, ds: Doc[]): Doc[];
export declare function fileFacts(text: string, src: Sources): Promise<Reply | null>;
