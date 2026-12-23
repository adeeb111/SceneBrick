import type { IndexJob } from './developmental/restraint';
import type { Ledger } from './ledger';
import type { FolderIndex } from './folder-index.js';
import type { Host } from './host';
import type { Kept } from './space';
import type { Doc } from './find';
type Ctx = {
    gen: () => number;
    most: number;
    ledgerOf: () => Promise<Ledger>;
    folder?: FolderIndex;
    queue: {
        drop(match: (path: string) => boolean): number;
    };
    queued: Doc[];
    host: Host;
    kept: Kept; /** where the list of waiting files is kept (the app's own store) */
    list?: Kept; /** secrets.ts withoutSecrets (kept with the entry) */
    hide: (ds: Doc[]) => Doc[];
};
export declare function lived(job: IndexJob, x: Ctx): IndexJob;
export {};
