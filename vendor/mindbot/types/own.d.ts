export declare const own: <T>(o: Readonly<Record<string, T>> | null | undefined, key: string) => T | undefined;
export declare const hasOwn: (o: object | null | undefined, key: string) => boolean;
/** A table written in code (word to anything) with no object parts behind it: indexing it with any word finds only its own
 *  entries, so a lookup never needs own(). */
export declare const table: <T extends object>(o: T) => T;
