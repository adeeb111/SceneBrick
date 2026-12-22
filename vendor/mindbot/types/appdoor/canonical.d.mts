export declare function canonicalStringify(value: any): any;
export declare function sha256Hex(input: any): string;
export declare function randomId(prefix: any): string;
export declare function isPrivateOrReservedIp(host: any): boolean;
/**
 * Validates a network destination strictly against an exact allowlist.
 * - Rejects wildcard rules and subdomain exfiltration.
 * - Rejects non-http/https schemes when a URL is supplied.
 * - Blocks loopback, private RFC1918, and link-local metadata addresses (including IPv4-mapped IPv6)
 *   unless connectivity === 'lan' AND explicitly allowlisted.
 */
export declare function validateDestination(rawTarget: any, { connectivity, allowedDestinations }?: {
    allowedDestinations?: never[] | undefined;
    connectivity?: string | undefined;
}): {
    hostname: string;
    normalizedUrl: string | null;
};
/**
 * Enforces strict filesystem containment inside allowed root folders.
 * Rejects `..`, null bytes, and symlink/junction escapes by resolving canonical real paths.
 */
export declare function assertConfinedPath(candidatePath: any, allowedRoots: any, { mustExist }?: {
    mustExist?: boolean | undefined;
}): Promise<string>;
/**
 * Produces a short, redacted summary safe for local 30-day audit logs.
 * Never logs raw file contents, credentials, inline tokens, full paths (POSIX or Windows), or URL query parameters.
 */
export declare function sanitizeForAudit(inputs: any): {};
