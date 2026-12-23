/**
 * F34: Real OS-level runtime exposure measurement (Linux /proc inspection; zero shell calls).
 * Independently observes actual listening sockets, active outbound TCP/UDP connections,
 * open filesystem handles, live child processes, memory footprint, and package dependency surface.
 */
export declare function measureRuntimeExposure({ pid, packageJsonPath, allowedFolders, knownPaths, }?: {
    allowedFolders?: never[] | undefined;
    knownPaths?: never[] | undefined;
    packageJsonPath?: string | undefined;
    pid?: number | undefined;
}): {
    platform: NodeJS.Platform;
    pid: number;
    os_probe_supported: boolean;
    listening_ports: any[];
    outbound_connections: any[];
    child_processes: any[];
    open_file_count: number;
    open_files_outside_declared_roots: number;
    dependencies: {
        package_name: any;
        runtime_dependency_count: number;
        runtime_dependencies: string[];
        dev_dependency_count: number;
        optional_dependency_count: number;
        zero_third_party_runtime_deps: boolean;
    } | null;
    memory_mb: {
        rss: number;
        heap_used: number;
        native_sdk_target_mb: number;
        exceeds_native_sdk_target: boolean;
    };
};
/**
 * Exposure Monitor & Security Posture Examiner (AppDoor V1.5 / F34).
 *
 * Clearly distinguishes:
 * 1. Policy exposure assessment (configured capabilities, levels, verifiers, folders, destinations).
 * 2. Live OS runtime exposure probe (actual listening ports, outbound sockets, child processes,
 *    open file handles, dependency surface, and memory footprint).
 */
export declare function inspectExposure({ policy, jobEngine, askBridge, includeRuntimeProbe, expectZeroListeningPorts, packageJsonPath, }?: {
    askBridge?: null | undefined;
    expectZeroListeningPorts?: boolean | undefined;
    includeRuntimeProbe?: boolean | undefined;
    jobEngine?: null | undefined;
    packageJsonPath?: string | undefined;
}): {
    report_kind: string;
    app_id: any;
    app_version: any;
    catalog_version: any;
    posture: string;
    master_enabled: any;
    max_enabled_level: any;
    allow_personal_data: any;
    allow_sensitive_data: any;
    allow_headless_launch: any;
    windows_hello_available: any;
    interactive_desktop_available: any;
    external_ask_enabled: boolean;
    exposed_count: number;
    total_manifest_capabilities: any;
    exposed_by_level: {
        P0: number;
        P1: number;
        P2: number;
        P3: number;
    };
    exposed_by_data_class: {
        public: number;
        general: number;
        personal: number;
        sensitive: number;
    };
    exposed_capabilities: {
        id: any;
        group: any;
        level: any;
        data_class: any;
        visibility: any;
        approval: any;
        connectivity: any;
        has_verifier: boolean;
    }[];
    allowed_folders: any[];
    allowed_destinations: any[];
    revoked_sessions_count: any;
    pending_approval_cards: any;
    journal_health: {
        durable_on_disk: boolean;
        corrupted_unrecoverable: boolean;
        entry_count: any;
        require_durable_for_mutations: boolean;
    } | null;
    retention_stats: any;
    runtime_exposure: {
        platform: NodeJS.Platform;
        pid: number;
        os_probe_supported: boolean;
        listening_ports: any[];
        outbound_connections: any[];
        child_processes: any[];
        open_file_count: number;
        open_files_outside_declared_roots: number;
        dependencies: {
            package_name: any;
            runtime_dependency_count: number;
            runtime_dependencies: string[];
            dev_dependency_count: number;
            optional_dependency_count: number;
            zero_third_party_runtime_deps: boolean;
        } | null;
        memory_mb: {
            rss: number;
            heap_used: number;
            native_sdk_target_mb: number;
            exceeds_native_sdk_target: boolean;
        };
    } | null;
    warnings: ({
        severity: string;
        code: string;
        capability_id: any;
        message: string;
    } | {
        capability_id?: undefined;
        severity: string;
        code: string;
        message: string;
    })[];
};
