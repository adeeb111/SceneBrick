import { ExternalAskBridge } from './ask-bridge.mjs';
import { VerifiedDiscoveryManager } from './discovery.mjs';
import { JobEngine } from './jobs.mjs';
import { AppDoorMcpProvider } from './mcp-provider.mjs';
import { PolicyEngine } from './policy.mjs';
import { AgentSettingsManager } from './settings-manager.mjs';
/**
 * Integration Assistant — generates a schema-compliant V1 capability manifest entry
 * and matching adapter contract checklist for host developers.
 */
export declare function scaffoldCapabilityTemplate({ id, group, what, level, data_class, connectivity, cost, timeout_ms, allowed_destinations, inputs, }?: {
    allowed_destinations?: never[] | undefined;
    connectivity?: string | undefined;
    cost?: string | undefined;
    data_class?: "general" | undefined;
    group?: string | undefined;
    inputs?: {
        type: string;
        additionalProperties: boolean;
        properties: {};
    } | undefined;
    level?: "P0" | undefined;
    timeout_ms?: number | undefined;
}): {
    capability: {
        id: any;
        capability_version: string;
        group: string;
        what: any;
        level: "P0";
        data_class: "general";
        reviewed_for_agents: boolean;
        default_visibility: string;
        execution: {
            access: "read";
            lifecycle: string;
            interface: string;
            isolation: string;
            connectivity: string;
            approval: "none" | "strong_single";
            recovery: "retry_safe";
            allowed_destinations?: any[] | undefined;
        };
        cost: string;
        timeout_ms: number;
        cancellable: boolean;
        idempotent: boolean;
        inputs: {
            type: string;
            additionalProperties: boolean;
            properties: {};
        };
        output: {
            summary: string;
            fields: never[];
        };
        side_effects: string[];
        verification: string;
        error_codes: string[];
        synonyms: never[];
    };
    adapter_checklist: string[];
};
/**
 * Integration Assistant — audits a host's manifest + adapters + durability configuration
 * before rollout, returning actionable pass/fail readiness diagnostics.
 */
export declare function diagnoseHostIntegration({ manifest, adapters, journalPath, productionMode }?: {
    adapters?: {} | undefined;
    journalPath?: null | undefined;
    productionMode?: boolean | undefined;
}): {
    ready: boolean;
    issues: {
        severity: string;
        code: string;
        message: any;
    }[];
    app_id?: undefined;
    capability_count?: undefined;
} | {
    app_id: any;
    ready: boolean;
    capability_count: any;
    issues: ({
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
/**
 * Standalone AppDoor Host SDK Facade (Zero MindBot Dependency).
 * Wires PolicyEngine, AgentSettingsManager, JobEngine, AppDoorMcpProvider,
 * ExternalAskBridge, Exposure Monitor, Capability Diff, and Integration Assistant.
 */
export declare function createAppDoorHost({ manifest, adapters, settingsPath, journalPath, productionMode, listingMode, syncWaitMs, approvalWaitMs, sweepIntervalMs, askAnswerProvider, clock, policyOptions, jobOptions, }?: {
    adapters?: {} | undefined;
    approvalWaitMs?: number | undefined;
    askAnswerProvider?: null | undefined;
    clock?: undefined;
    jobOptions?: {} | undefined;
    journalPath?: null | undefined;
    listingMode?: string | undefined;
    policyOptions?: {} | undefined;
    productionMode?: boolean | undefined;
    settingsPath?: null | undefined;
    sweepIntervalMs?: number | undefined;
    syncWaitMs?: number | undefined;
}): {
    policy: PolicyEngine;
    settings: AgentSettingsManager;
    jobs: JobEngine;
    provider: AppDoorMcpProvider;
    askBridge: ExternalAskBridge;
    readonly disposed: boolean;
    attachStdio(input?: NodeJS.ReadStream & {
        fd: 0;
    }, output?: NodeJS.WriteStream & {
        fd: 1;
    }): import("node:readline").Interface;
    inspectExposure(options?: {}): {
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
            severity: string;
            code: string;
            message: string;
            capability_id?: undefined;
        })[];
    };
    diagnoseIntegration(): {
        ready: boolean;
        issues: {
            severity: string;
            code: string;
            message: any;
        }[];
        app_id?: undefined;
        capability_count?: undefined;
    } | {
        app_id: any;
        ready: boolean;
        capability_count: any;
        issues: ({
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
    diffUpgrade(nextManifest: any): {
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
    dispose(): void;
    shutdown({ drainTimeoutMs }?: {
        drainTimeoutMs?: number | undefined;
    }): Promise<{
        drained: number;
        remaining: number;
        timed_out: boolean;
        disposed: boolean;
    }>;
};
/**
 * Standalone AppDoor Client SDK Facade (Zero MindBot Dependency).
 * Combines VerifiedDiscoveryManager + AppDoorMcpConsumer lifecycle management.
 */
export declare function createAppDoorClient({ discoveryDir, approvedInstallRoots, allowHeadlessByDefault, headlessAllowedApps, clientInfo, idleTimeoutMs, requestTimeoutMs, maxRetainedNotifications, }?: {
    allowHeadlessByDefault?: boolean | undefined;
    approvedInstallRoots?: never[] | undefined;
    clientInfo?: {
        name: string;
        version: string;
    } | undefined;
    discoveryDir?: null | undefined;
    headlessAllowedApps?: never[] | undefined;
    idleTimeoutMs?: number | undefined;
    maxRetainedNotifications?: undefined;
    requestTimeoutMs?: undefined;
}): {
    discovery: VerifiedDiscoveryManager;
    scanApps(): Promise<{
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
    connect(appId: any, { isHeadlessLaunch, env }?: {
        env?: null | undefined;
        isHeadlessLaunch?: boolean | undefined;
    }): Promise<any>;
    disconnect(appId: any): Promise<void>;
    closeAll(): Promise<void>;
};
