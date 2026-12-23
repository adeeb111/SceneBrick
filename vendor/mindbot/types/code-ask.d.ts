import type { Doc } from './find';
import type { Reply } from './chat-types';
/** A question about code files, answered from their fields; undefined when it names no code file and asks no field. */
export declare function codeAnswer(text: string, docs: Doc[]): Reply | undefined;
