import { type ByteSource, type DocumentText, type ReadLimits } from './bytes';
export declare function readMedia(s: ByteSource, o: ReadLimits): Promise<DocumentText>;
