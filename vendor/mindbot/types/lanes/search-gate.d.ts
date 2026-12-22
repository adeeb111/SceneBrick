import type { Reply, Sources } from '../chat';
import type { SearchCarry } from './search';
export type { SearchCarry };
export declare function searchFiles(text: string, src: Sources, typed: string, followed: [string, string] | undefined, c: SearchCarry): Promise<Reply>;
