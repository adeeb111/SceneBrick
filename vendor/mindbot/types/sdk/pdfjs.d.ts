import type { PdfReader } from './documents';
interface Item {
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
}
interface Page {
    getTextContent(o?: object): Promise<{
        items: Item[];
    }>;
    cleanup(): unknown;
}
export interface PdfJs {
    getDocument(o: object): {
        promise: Promise<{
            numPages: number;
            getPage(n: number): Promise<Page>;
        }>;
        destroy(): Promise<void>;
    };
}
/** A page's pieces of text as lines: what stands on one line reads as one line (a name and its amount far to its right), except where the
 *  page is set in columns of running text, which are read one after the other. */
export declare function linesOf(items: readonly Item[]): string[];
/** `load`: the host's pdf.js, with its worker set. It is let go after each file, so reading one PDF keeps no memory. */
export declare function pdfJsReader(load: () => Promise<PdfJs>, options?: object): PdfReader;
export {};
