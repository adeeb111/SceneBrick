/**
 * Immutable RequestContext enforcing F03 (Carry origin through Ask & nested jobs).
 * - External calls always preserve external origin.
 * - Child calls can only intersect/narrow granted scopes and deadline.
 * - Depth limit halts Ask <-> MindBot recursion deterministically.
 */
export declare function createRequestContext({ origin, caller_trust, principal, claimed_client_name, session_id, parent_request_id, request_id, depth, max_depth, deadline_ms, granted_scopes, now_ms, }: {
    caller_trust: any;
    claimed_client_name?: string | undefined;
    deadline_ms?: number | undefined;
    depth?: number | undefined;
    granted_scopes?: never[] | undefined;
    max_depth?: number | undefined;
    now_ms?: number | undefined;
    origin: any;
    parent_request_id?: null | undefined;
    principal: any;
    request_id?: string | undefined;
    session_id: any;
}): Readonly<{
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
/**
 * Derives a strictly narrowed child context. Never widens origin, trust, scopes, or deadline.
 */
export declare function narrowRequestContext(parentCtx: any, { requested_scopes, deadline_ms, now_ms, }?: {
    deadline_ms?: any;
    now_ms?: number | undefined;
    requested_scopes?: null | undefined;
}): Readonly<{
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
export declare function assertNotExpired(ctx: any, nowMs?: number): void;
