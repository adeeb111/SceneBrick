import { type ByteSource, type DocumentText, type ReadLimits } from './documents/bytes';
export { bytesOf, LIMITS, NotRead, type ByteSource, type DocumentText, type Part, type ReadLimits } from './documents/bytes';
export type Kind = 'pdf' | 'office' | 'archive' | 'media' | 'program';
export declare const extensionOf: (name: string) => string;
/** Which kind of document a name says it is; null for plain text and what is not read. */
export declare const kindOf: (name: string) => Kind | null;
/** About how many bytes reading a file of this kind and size costs: a film's details are a few KB whatever its length. */
export declare const costOf: (kind: Kind, size: number) => number;
/** A page's lines of text, in reading order. The host's PDF reader (the desktop app's uses pdf.js). */
export interface PdfReader {
    read(bytes: Uint8Array, o: {
        maxPages: number;
        signal?: AbortSignal;
    }): Promise<{
        pages: {
            page: number;
            lines: string[];
        }[];
        total: number;
    }>;
}
export interface ReadOptions {
    pdf?: PdfReader;
    limits?: Partial<ReadLimits>;
}
/** A document's text. Throws NotRead, with words for the person, when it is locked, damaged, too large or of a kind not read; whatever
 *  the source's own `read` throws goes through as it is (the file went away, a drive is asleep). */
export declare function readDocument(name: string, source: ByteSource, o?: ReadOptions): Promise<DocumentText>;
