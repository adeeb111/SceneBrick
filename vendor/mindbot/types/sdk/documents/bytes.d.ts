export interface ByteSource {
    size: number; /** up to `length` bytes from `at`; fewer at the end of the file */
    read(at: number, length: number): Promise<Uint8Array>;
}
export interface Part {
    where: string;
    text: string;
    page?: number;
}
export interface DocumentText {
    parts: Part[]; /** what was left out or could not be read, said to the person */
    notes: string[];
}
export interface ReadLimits {
    maxParts: number; /** most bytes unpacked from one file, however small it is packed */
    maxUnpacked: number; /** most of a file read whole */
    maxWhole: number;
    signal?: AbortSignal;
}
export declare const LIMITS: ReadLimits;
/** A file that is damaged, locked, or not the kind its name says: `message` is said to the person. */
export declare class NotRead extends Error {
    constructor(message: string);
}
export declare const bytesOf: (b: Uint8Array) => ByteSource;
export declare function whole(s: ByteSource, max: number): Promise<Uint8Array>;
/** Bytes as letters one for one (a TextDecoder's "latin1" is Windows-1252, which changes 0x80 to 0x9F). */
export declare const ascii: (b: Uint8Array, at?: number, n?: number) => string;
export declare const view: (b: Uint8Array) => DataView<ArrayBufferLike>;
export declare const stopped: (o: ReadLimits) => void;
/** A size as people say it. */
export declare const sizeText: (n: number) => string;
export declare const lasts: (seconds: number) => string;
/** Collects parts up to the limit and says when there were more. */
export declare class Parts {
    readonly parts: Part[];
    readonly notes: string[];
    private over;
    private max;
    constructor(max: number);
    add(where: string, text: string, page?: number): void;
    get full(): boolean;
    done(): DocumentText;
}
