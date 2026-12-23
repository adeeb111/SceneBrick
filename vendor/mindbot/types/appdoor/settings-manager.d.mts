/**
 * Standalone Reusable Agent Settings Manager (AppDoor V1b).
 *
 * Manages durable user privacy/permission settings for any host application
 * without any dependency on MindBot:
 * - Atomic save/load with SHA-256 integrity verification and .bak failover.
 * - Corrupt settings quarantine + fail-closed fallback to masterEnabled: false.
 * - Upgrade-safe reconciliation: newly added capabilities always start OFF
 *   even when their parent group is enabled.
 * - Rejects tampered settings (e.g., P4 permission level, wildcard destinations,
 *   or relaxing confidential rules).
 */
export declare class AgentSettingsManager {
    policy: any;
    settingsPath: string | null;
    bakPath: string | null;
    autoSave: any;
    clock: any;
    listeners: Set<any>;
    lastRecoveryEvent: any;
    constructor(policy: any, options?: {});
    onChange(listener: any): () => boolean;
    _notify(reason: any): void;
    /**
     * Returns a UI-ready, serializable snapshot of all Agent Settings for host view-models.
     */
    getSnapshot(): any;
    _serializePayload(): {
        schema_version: string;
        updated_at: any;
        integrity_sha256: string;
        data: {
            app_id: any;
            master_enabled: boolean;
            allow_headless_launch: boolean;
            max_enabled_level: any;
            allow_personal_data: boolean;
            allow_sensitive_data: boolean;
            allowed_folders: any[];
            folder_data_classes: {};
            allowed_destinations: any[];
            groups: {};
            capability_visibility: {};
        };
    };
    _parseAndVerify(rawText: any): any;
    _applyLoadedData(data: any): void;
    _quarantine(filePath: any): string | null;
    /**
     * Loads settings from disk with checksum verification and .bak failover.
     * If both primary and backup are corrupted, quarantines corrupt files and
     * fails closed to safe defaults (masterEnabled = false).
     */
    load(): {
        loaded: boolean;
        source: string;
        recovery?: undefined;
    } | {
        loaded: boolean;
        source: string;
        recovery: any;
    };
    save(): boolean;
    _commit(reason: any): any;
    setMasterEnabled(enabled: any): any;
    setAllowHeadlessLaunch(allowed: any): any;
    setMaxEnabledLevel(level: any): any;
    setDataAccess({ allowPersonalData, allowSensitiveData }?: {}): any;
    setGroupEnabled(group: any, enabled: any): any;
    setCapabilityVisibility(capabilityId: any, visibility: any): any;
    setAllowedFolders(folders: any): any;
    setFolderDataClass(folderPath: any, dataClass: any): any;
    setAllowedDestinations(destinations: any): any;
    resetToSafeDefaults({ persist }?: {
        persist?: boolean | undefined;
    }): any;
}
