/** Bytes of a set of files' text, as a JS string holds it (two bytes a letter), and a little for each part. */
export declare const bytesOf: (docs: readonly {
    units: readonly {
        text: string;
    }[];
}[]) => number;
/** A turn loaded these bytes. */
export declare function noteLoaded(bytes: number): void;
/** The turn has ended: what it loaded is let go. */
export declare function endLoaded(): void;
/** What the turn running now has loaded. */
export declare const loadedNow: () => number;
/** The most loaded at once since the last call. */
export declare function loadedPeak(): number;
