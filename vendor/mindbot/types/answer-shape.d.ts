import type { Reply } from './chat-types';
type P = {
    path: string;
    name: string;
    where: string;
    text: string;
    page?: number;
    modified?: number;
};
/** The answer the question's shape asks for, from the passages found; undefined when they do not settle it. */
export declare function shapeAnswer(question: string, found: P[]): Reply | undefined;
export {};
