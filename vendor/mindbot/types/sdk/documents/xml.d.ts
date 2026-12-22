export interface Tag {
    name: string;
    full: string;
    open: boolean;
    close: boolean;
    attrs: string;
}
export declare const unescape: (s: string) => string;
export declare function attr(t: Tag, name: string): string | undefined;
/** Gives each tag and each run of text in order. `on` returning false stops the walk. */
export declare function walk(xml: string, on: (t: Tag | null, text: string) => boolean | void): void;
