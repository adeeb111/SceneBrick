export declare function validateManifest(manifest: any): boolean;
export declare function validateToolInputs(capability: any, rawInputs: any, { maxBytes }?: {
    maxBytes?: number | undefined;
}): any;
/**
 * Verifies a discovery manifest before launching a provider binary (R8 / F12).
 * Rejects tampered hashes, unapproved install roots, or invalid manifest shapes.
 */
export declare function verifyDiscoveryManifest(manifest: any, { approvedInstallRoots }?: {
    approvedInstallRoots?: never[] | undefined;
}): Promise<{
    verified: boolean;
    resolvedExe: string;
    sha256: string;
}>;
