import type { Passage } from './find';
import type { Cite, Reply } from './chat-types';
export declare function whereLine(ps: Passage[], cite: (p: Passage) => Cite, query?: string): Reply | undefined;
