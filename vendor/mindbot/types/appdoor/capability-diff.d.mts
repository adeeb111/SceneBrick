/**
 * Capability Diff & Compatibility Checker (AppDoor V1.5).
 *
 * Compares two validated abilities manifests and classifies additions, removals,
 * breaking input changes, permission escalations, data-class weakenings,
 * approval weakenings, and destination allowlist expansions.
 */
export declare function diffCapabilityManifests(prevManifest: any, nextManifest: any): {
    app_id: any;
    from_version: any;
    to_version: any;
    verdict: string;
    recommended_semver_bump: string;
    added: {
        id: any;
        level: any;
        data_class: any;
        default_on_upgrade: string;
    }[];
    removed: any[];
    security_changes: ({
        capability_id: any;
        severity: string;
        kind: string;
        from: any;
        to: any;
        added_destinations?: undefined;
    } | {
        from?: undefined;
        to?: undefined;
        capability_id: any;
        severity: string;
        kind: string;
        added_destinations: any;
    })[];
    breaking_changes: {
        capability_id: any;
        kind: string;
        detail: string;
    }[];
    minor_changes: {
        capability_id: any;
        kind: string;
        detail: string;
    }[];
};
