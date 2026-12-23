/**
 * Standalone External Ask Bridge (AppDoor V1b, F03).
 *
 * Cleanly separates:
 * 1. Embedded Local Ask (works with AppDoor completely OFF, using the host app's
 *    existing local permissions without extra AppDoor prompts).
 * 2. External Ask (external agents invoking Ask through AppDoor):
 *    - Requires AppDoor master switch ON and explicit external Ask opt-in.
 *    - Forces origin = external_ask, caller_trust = external_ask (never elevates
 *      to embedded_local_ask).
 *    - Narrows RequestContext on every nested hop (depth++, intersection of scopes,
 *      capped deadline) to prevent Ask <-> External Agent recursion loops.
 *    - Wraps responses with trust_boundary: "untrusted_data" and explicit
 *      verification_status.
 *
 * Zero dependency on MindBot: any host app (or later MindBot M1) supplies an
 * `answerProvider` callback.
 */
export declare class ExternalAskBridge {
    policy: any;
    clock: any;
    allowExternalAsk: boolean;
    externalAllowedScopes: Set<any>;
    maxQuestionLength: any;
    answerProvider: any;
    disposed: boolean;
    constructor(policy: any, options?: {});
    dispose(): void;
    _assertNotDisposed(): void;
    setExternalAskEnabled(enabled: any): void;
    setExternalAllowedScopes(scopes: any): void;
    /**
     * Embedded Local Ask — runs directly inside the host app UI.
     * Works even when AppDoor masterEnabled is FALSE (Rule: embedded local Ask keeps working).
     */
    askEmbeddedLocal({ question, sessionId, principal, scopes }?: {
        principal?: string | undefined;
        scopes?: string[] | undefined;
        sessionId?: string | undefined;
    }): Promise<{
        origin: any;
        appdoor_bypassed_for_local_ui: boolean;
        as_of: string;
        verified: boolean;
        verification_status: "unverified" | "verified";
        answer: any;
        citations: any;
    }>;
    /**
     * External Ask — invoked by external MCP clients or nested external agents.
     * Enforces AppDoor policy boundary, scope intersection, and recursion depth limit.
     */
    askExternal({ question, parentCtx, sessionId, requestedScopes }?: {
        parentCtx?: null | undefined;
        requestedScopes?: null | undefined;
        sessionId?: null | undefined;
    }): Promise<{
        trust_boundary: string;
        origin: any;
        caller_trust: any;
        depth: number;
        granted_scopes: readonly any[];
        as_of: string;
        source: any;
        verified: boolean;
        verification_status: "unverified" | "verification_failed" | "verified";
        data_class: "general";
        answer: any;
        citations: any;
    }>;
    _validateQuestion(question: any): void;
}
