import { type AskBook, type BookReply } from './host';
export type { AskBook, BookReply };
export declare const isBook: (name: string) => Promise<boolean>;
export declare const readBook: (name: string, bytes: Uint8Array) => Promise<unknown[]>;
export declare const askBooks: (q: string, books: AskBook[], o: {
    now?: Date | number;
    ask?: unknown;
    note: (s: string) => void;
}) => Promise<BookReply | null>;
/** Whether this app reads spreadsheets at all: without it, every workbook is "not a book" and a question about one is
 *  searched as text, which is said (lanes/ask.ts), never taken for a workbook with nothing in it. */
export declare const booksHosted: () => boolean;
