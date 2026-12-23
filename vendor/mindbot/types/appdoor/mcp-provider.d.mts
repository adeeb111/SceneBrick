import readline from 'node:readline';
/**
 * AppDoor V1a MCP Provider Server.
 * - Supports in-memory JSON-RPC calls (for unit/conformance tests) AND real stdio transport.
 * - Enforces mandatory middleware on EVERY tool invocation (including remembered IDs).
 * - Supports standard paginated tools/list, featured_only profile, and compact mode + search tool.
 * - Versioned opaque cursors invalidate immediately when policy/catalog changes.
 */
export declare class AppDoorMcpProvider {
    policy: any;
    jobEngine: any;
    listingMode: any;
    pageSize: any;
    maxRequestBytes: any;
    syncWaitMs: any;
    approvalWaitMs: any;
    sessionId: any;
    claimedClientName: string;
    callerTrust: any;
    origin: any;
    notifications: any[];
    maxRetainedNotifications: number;
    notificationSink: any;
    disposed: boolean;
    _attachedInterfaces: Set<any>;
    _unsubscribeCatalog: any;
    constructor(policy: any, jobEngine: any, options?: {});
    /**
     * Fail-closed disposal (F31/F33):
     * - Rejects all subsequent JSON-RPC requests immediately.
     * - Closes all attached stdio readline interfaces.
     * - Clears retained diagnostic notifications and unsubscribes from policy events.
     */
    dispose(): void;
    _emitNotification(method: any, params: any): void;
    _buildContext(overrides?: {}): Readonly<{
        origin: any;
        caller_trust: any;
        principal: string;
        claimed_client_name: string;
        session_id: string;
        request_id: string;
        parent_request_id: null;
        depth: number;
        max_depth: number;
        deadline_ms: number;
        granted_scopes: readonly any[];
    }>;
    handleRawMessage(rawLine: any): Promise<{
        jsonrpc: string;
        id: any;
        result: {
            protocolVersion: string;
            capabilities: {
                tools: {
                    listChanged: boolean;
                };
            };
            serverInfo: {
                name: string;
                version: any;
            };
            appdoor: {
                app_id: any;
                listing_mode: any;
                caller_trust: any;
                access_enabled: any;
            };
        };
    } | {
        jsonrpc: string;
        id: any;
        result: {
            tools: any;
            nextCursor?: string | undefined;
        };
    } | {
        jsonrpc: string;
        id: any;
        result: {
            content: {
                type: string;
                text: string;
            }[];
            structuredContent: any;
            isError: boolean;
        };
    } | {
        jsonrpc: string;
        id: any;
        error: {
            code: any;
            message: any;
            data: {
                appdoor_code: any;
                correlation_id: string;
                retry_after_ms?: undefined;
            };
        };
    }>;
    handleRequest(msg: any, contextOverrides?: {}): Promise<{
        jsonrpc: string;
        id: any;
        result: {
            protocolVersion: string;
            capabilities: {
                tools: {
                    listChanged: boolean;
                };
            };
            serverInfo: {
                name: string;
                version: any;
            };
            appdoor: {
                app_id: any;
                listing_mode: any;
                caller_trust: any;
                access_enabled: any;
            };
        };
    } | {
        jsonrpc: string;
        id: any;
        result: {
            tools: any;
            nextCursor?: string | undefined;
        };
    } | {
        jsonrpc: string;
        id: any;
        result: {
            content: {
                type: string;
                text: string;
            }[];
            structuredContent: any;
            isError: boolean;
        };
    } | {
        jsonrpc: string;
        id: any;
        error: {
            code: any;
            message: any;
            data: {
                appdoor_code: any;
                correlation_id: string;
                retry_after_ms?: undefined;
            };
        };
    }>;
    _handleInitialize(id: any, params: any): {
        jsonrpc: string;
        id: any;
        result: {
            protocolVersion: string;
            capabilities: {
                tools: {
                    listChanged: boolean;
                };
            };
            serverInfo: {
                name: string;
                version: any;
            };
            appdoor: {
                app_id: any;
                listing_mode: any;
                caller_trust: any;
                access_enabled: any;
            };
        };
    };
    _handleToolsList(id: any, params: any): {
        jsonrpc: string;
        id: any;
        result: {
            tools: any;
            nextCursor?: string | undefined;
        };
    };
    _handleToolsCall(id: any, params: any, contextOverrides: any): Promise<{
        jsonrpc: string;
        id: any;
        result: {
            content: {
                type: string;
                text: string;
            }[];
            structuredContent: any;
            isError: boolean;
        };
    }>;
    _toolResult(id: any, payload: any): {
        jsonrpc: string;
        id: any;
        result: {
            content: {
                type: string;
                text: string;
            }[];
            structuredContent: any;
            isError: boolean;
        };
    };
    _rpcError(id: any, rpcCode: any, appdoorCode: any, message: any, retryAfterMs?: undefined): {
        jsonrpc: string;
        id: any;
        error: {
            code: any;
            message: any;
            data: {
                appdoor_code: any;
                correlation_id: string;
                retry_after_ms?: undefined;
            };
        };
    };
    _encodeCursor(obj: any): string;
    _decodeCursor(cursor: any): any;
    /**
     * Attaches this provider to stdio (stdin/stdout newline-delimited JSON-RPC 2.0).
     * Zero listening network ports.
     */
    attachStdio(input?: NodeJS.ReadStream & {
        fd: 0;
    }, output?: NodeJS.WriteStream & {
        fd: 1;
    }): readline.Interface;
}
