import readline from 'node:readline';
/**
 * Standalone AppDoor MCP Consumer SDK (V1b).
 *
 * Connects to verified AppDoor MCP Providers over stdio (zero listening ports)
 * without any dependency on MindBot:
 * - Launches only via VerifiedDiscoveryManager (re-verifying SHA-256 + install root + headless policy)
 *   or explicit non-shell command/args.
 * - Handles MCP initialize, paginated tools/list with cache invalidation on list_changed,
 *   progressive compact search (appdoor_search_tools), hybrid sync->async polling,
 *   cancellation, progress notifications, and idle subprocess teardown.
 */
export declare class AppDoorMcpConsumer {
    clientInfo: any;
    requestTimeoutMs: any;
    idleTimeoutMs: any;
    pollIntervalMs: any;
    child: import("node:child_process").ChildProcessWithoutNullStreams | null;
    rl: readline.Interface | null;
    nextId: number;
    pending: Map<any, any>;
    serverInfo: any;
    connected: boolean;
    cachedTools: any[] | null;
    cacheInvalidations: number;
    notifications: any[];
    maxRetainedNotifications: number;
    notificationListeners: Set<any>;
    idleTimer: NodeJS.Timeout | null;
    constructor(options?: {});
    onNotification(listener: any): () => boolean;
    _touchActivity(): void;
    /**
     * Verifies the target application via VerifiedDiscoveryManager (SHA-256 + install root +
     * headless policy) and launches its stdio MCP provider with shell: false.
     */
    connectViaDiscovery(discoveryManager: any, appId: any, { isHeadlessLaunch, env }?: {
        env?: null | undefined;
        isHeadlessLaunch?: boolean | undefined;
    }): Promise<any>;
    /**
     * Spawns a stdio MCP provider subprocess (never through a shell) and runs MCP initialize.
     */
    connectStdio({ command, args, cwd, env }?: {
        args?: never[] | undefined;
        cwd?: undefined;
        env?: undefined;
    }): Promise<any>;
    _handleNotification(msg: any): void;
    request(method: any, params?: {}, { timeoutMs }?: {
        timeoutMs?: any;
    }): Promise<any>;
    /**
     * Lists tools across all cursor pages, caching until notifications/tools/list_changed arrives.
     */
    listTools({ forceRefresh }?: {
        forceRefresh?: boolean | undefined;
    }): Promise<any[]>;
    /**
     * Progressive compact search via appdoor_search_tools.
     */
    searchTools(query: any): Promise<any>;
    getJobStatus(jobId: any): Promise<any>;
    cancelJob(jobId: any): Promise<any>;
    /**
     * Invokes a capability with optional automatic async job polling.
     * Preserves trust_boundary: "untrusted_data" and returns the verified envelope.
     */
    callTool(name: any, args?: {}, { async: asyncMode, syncWaitMs, operationId, folderPath, batchResources, pollUntilDone, pollIntervalMs, maxPollMs, }?: {
        async?: boolean | undefined;
        batchResources?: undefined;
        folderPath?: undefined;
        maxPollMs?: number | undefined;
        operationId?: undefined;
        pollIntervalMs?: any;
        pollUntilDone?: boolean | undefined;
        syncWaitMs?: undefined;
    }): Promise<any>;
    _extractEnvelope(toolResult: any): any;
    close(): Promise<void>;
}
