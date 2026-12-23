import { type Kind } from './net/ranges';
export * from './net-read';
export type { Kind } from './net/ranges';
/** What kind of IPv4 address this is, or null when it is not one. */
export declare function kind4(address: string): Kind | null;
/** What kind of IPv6 address this is, or null when it is not one. */
export declare function kind6(address: string): Kind | null;
/** An answer to a networking question that can be worked out exactly, or null when the text is not one. */
export declare function netAnswer(text: string, note?: (s: string) => void): string | null;
