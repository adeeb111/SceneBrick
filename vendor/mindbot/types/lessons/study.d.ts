import type { Budget } from '../doc-time';
/** What the files of a study pass taught, kept as `learn` keeps each sentence (the file's path as its teacher), into
 *  one book read once and saved once for the whole pass: what each file's earlier version taught goes first. The pass
 *  gives the thread back every few sentences and stops at its memory line (study-pace.ts); the files it finished, in
 *  order (one it stopped inside is not among them, and is read again by the next pass). */
export declare function learnFiles(files: readonly (readonly [string, readonly string[], Budget?])[], now?: number): Promise<{
    kept: number;
    done: string[];
    short: Map<string, number>;
}>;
