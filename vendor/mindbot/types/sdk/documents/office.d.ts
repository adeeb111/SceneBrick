import { type ByteSource, type DocumentText, type ReadLimits } from './bytes';
export declare function readOffice(ext: string, s: ByteSource, o: ReadLimits): Promise<DocumentText>;
export declare function excelDate(v: number, from1904: boolean): string;
