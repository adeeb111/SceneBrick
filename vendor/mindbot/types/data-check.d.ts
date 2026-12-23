/** The folder's file hashes when its digest is this engine's, else null. */
export declare function folderList(h: object, read: (path: string) => Promise<string | null>): Promise<Map<string, string> | null>;
/** Whether a file's text has the hash the checked list gives it. */
export declare const fileFits: (text: string, hash: string | undefined) => Promise<boolean>;
