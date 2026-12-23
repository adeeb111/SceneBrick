export interface Lang {
    name: string;
    /** an import, its name in the first group */
    imp?: RegExp;
    /** a function or a method, a class or a type, each name in the first group */
    fn?: RegExp;
    cls?: RegExp;
    /** calls (or commands) that read a file, write one, run a command, delete something */
    read: string[];
    write: string[];
    run: string[];
    del: string[];
}
export declare const LANGS: Record<string, Lang>;
export declare const LANG_OF: Record<string, string>;
