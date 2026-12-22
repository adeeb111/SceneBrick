import { type ByteSource, type ReadLimits } from './bytes';
export interface ZipEntry {
    name: string;
    size: number;
    packed: number;
    method: number;
    at: number;
    locked: boolean;
    folder: boolean;
}
export interface Zip {
    entries: ZipEntry[];
    more: number;
    get(name: string): ZipEntry | undefined;
    text(name: string): Promise<string | null>;
    bytes(e: ZipEntry, max?: number): Promise<Uint8Array>;
}
export declare function openZip(s: ByteSource, o: ReadLimits): Promise<Zip>;
/** Unpacks a deflated stretch of a file, stopping as soon as more comes out than there is room for. */
export declare function inflate(s: ByteSource, at: number, length: number, room: number, o: ReadLimits, how?: 'deflate-raw' | 'deflate'): Promise<Uint8Array>;
