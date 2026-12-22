/**
 * Standalone Verified Discovery Manager (AppDoor V1b, R8 / F12).
 *
 * Discovers installed AppDoor-enabled applications from local discovery manifests,
 * validates manifest structure, pins executable SHA-256 + approved install roots,
 * checks abilities manifest compliance, and gates headless on-demand launches.
 * Zero dependency on MindBot.
 */
export declare class VerifiedDiscoveryManager {
    discoveryDir: string | null;
    approvedInstallRoots: any[];
    allowHeadlessByDefault: boolean;
    headlessAllowedApps: Set<any>;
    registeredManifests: Map<any, any>;
    constructor(options?: {});
    setAppHeadlessAllowed(appId: any, allowed: any): void;
    /**
     * Registers an in-memory discovery manifest (still verified against disk executable & hash).
     */
    registerManifest(manifest: any, sourcePath?: string): void;
    _assertManifestShape(manifest: any): void;
    _loadFromDirectory(): Promise<Map<any, any>>;
    /**
     * Verifies a single discovery manifest:
     * 1. Schema shape check
     * 2. Executable realpath confinement + SHA-256 pin verification (R8 / F12)
     * 3. Abilities manifest schema validation (ensuring no P4 / confidential tools)
     */
    verifyEntry(manifest: any): Promise<{
        app_id: any;
        app_version: any;
        protocol_version: any;
        resolved_executable: string;
        executable_sha256: string;
        launch_args: any[];
        signature_policy: any;
        abilities_path: string;
        capability_count: any;
        headless_allowed: boolean;
    }>;
    /**
     * Scans all registered and on-disk discovery manifests, returning verified apps
     * and quarantined/rejected diagnostics separately (fail-closed).
     */
    scan(): Promise<{
        verified: {
            app_id: any;
            app_version: any;
            protocol_version: any;
            resolved_executable: string;
            executable_sha256: string;
            launch_args: any[];
            signature_policy: any;
            abilities_path: string;
            capability_count: any;
            headless_allowed: boolean;
            source: any;
        }[];
        rejected: {
            app_id: any;
            source: any;
            code: any;
            reason: any;
        }[];
    }>;
    /**
     * Re-verifies executable integrity and headless policy immediately prior to spawn.
     * Never trusts cached verification results across launches.
     */
    prepareLaunch(appId: any, { isHeadlessLaunch }?: {
        isHeadlessLaunch?: boolean | undefined;
    }): Promise<{
        app_id: any;
        command: string;
        args: any[];
        executable_sha256: string;
        protocol_version: any;
    }>;
}
