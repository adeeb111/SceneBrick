/** The told entries of the fact table's index, in order: changes whenever anything told is kept or goes */
export declare const toldIndex: () => string;
export type Held = 'lessons' | 'rels' | 'entities' | 'said';
/** Whether a store holds anything (lessons taught; relations taught; named people and things; facts you told) */
export declare function holds(k: Held): boolean;
/** A fingerprint of every store of told knowledge, to tell after a turn what it changed (Undo, "forget that") */
export interface Stamp {
    entities: string | null;
    lessons: string | null;
    said: string;
    told: string;
}
export declare function stamp(): Promise<Stamp>;
/** Which stores changed between two stamps */
export declare function changedSince(was: Stamp): Promise<{
    said: boolean;
    entities: boolean;
    lessons: boolean;
    told: boolean;
}>;
export declare const sign: (v: string | null) => string;
/** A fingerprint of everything told and taught (the paged store's index, lessons, named things): any change, another
 *  fingerprint (reuse.ts keys answers with it) */
export declare function toldSign(): string;
/** A fingerprint of a set of files by their content (path, then lifecycle.ts docVersion: every part's text, checked
 *  again each time, so a part changed in place is seen) */
export declare function filesSign(docs: {
    path: string;
    version?: string;
    units: {
        text: string;
    }[];
}[]): string;
