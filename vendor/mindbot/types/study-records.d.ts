/** One kept line: the part or page of the file it is in, its text, and its line in the file. */
export type StudyLine = {
    where: string;
    text: string;
    n?: number;
};
export declare function recordLine(line: string): boolean;
/** A sentence that says something: three words or more, ending as a sentence, not a "label: value". */
export declare function sentence(t: string): boolean;
/** The read part of a file (in parts, as scholar reads it) as record lines and sentences to keep. */
export declare function studyParts(parts: readonly string[], wheres: readonly string[]): {
    lines: StudyLine[];
    sentences: string[];
};
