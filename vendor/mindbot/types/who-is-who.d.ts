import type { Doc } from './find';
export type Why = 'account' | 'name' | 'initials';
export interface Entity {
    /** one key for every name of the entity */
    key: string;
    /** the name to say: the shortest of its full names */
    name: string;
    names: string[];
    accounts: string[];
    files: Doc[];
    /** what joined its names, each once */
    why: Why[];
}
export interface WhoIsWho {
    /** the entity a name is of, or undefined for a name no file gives */
    of(name: string): Entity | undefined;
    /** the entity a file is from: its first party, or its letterhead when the file names no party */
    ofFile(d: Doc): Entity | undefined;
    entities: Entity[];
}
/** The account numbers a file gives, read in its first 40 lines. */
export declare function accountsOf(d: Doc): string[];
/** A set of documents' version, by their content: the key of anything worked out from several files at once. */
export declare function docsVersion(docs: readonly {
    path: string;
    rev?: string;
    modified?: number;
    version?: string;
    units: readonly {
        text: string;
    }[];
}[]): string;
/** Who is who in these files. */
export declare function whoIsWho(docs: Doc[]): WhoIsWho;
/** What joined an entity's names, as a person says it: "Toronto Hydro and Toronto Hydro-Electric System Limited are one
 *  company: the same account number." */
export declare function joinedSaid(e: Entity): string | undefined;
