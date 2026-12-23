/** A record's number, as a question names it ("invoice 1003"). */
export declare const NUM: RegExp;
/** A question that asks for files ("show my bills") or which is due first. */
export declare const FILES_ASKED: RegExp;
/** The question is a file's own: by its number, or for files. */
export declare const filesOwn: (q: string) => boolean;
