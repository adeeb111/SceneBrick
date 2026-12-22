/** What `o` was before it was fenced (itself when it never was). */
export declare const unfenced: <T extends object>(o: T) => T;
export declare function fence<T extends object>(o: T, signal: AbortSignal | undefined, depth?: number): T;
/** A wait that ends when the signal does (Revoked), for MindBot's own waits that could hang (IndexedDB). */
export declare function stoppable<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T>;
