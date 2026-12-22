/** One form of a path, for comparing: forward slashes, no long-form prefix, no trailing slash; small letters on Windows. */
export declare function pathKey(p: string): string;
/** The same place, however each is written. */
export declare const samePath: (a: string, b: string) => boolean;
/** Whether the file (or folder) is the folder itself or inside it. */
export declare function inFolder(path: string, folder: string): boolean;
/** Whether it is inside any of the folders. */
export declare const inFolders: (path: string, folders: readonly string[]) => boolean;
