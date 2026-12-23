export declare class PolicyEngine {
    manifest: any;
    clock: any;
    windowsHelloAvailable: any;
    _verifyStrong: any;
    _verifyPlain: any;
    _onRevoke: Set<any>;
    interactiveDesktopAvailable: any;
    masterEnabled: boolean;
    allowHeadlessLaunch: boolean;
    maxEnabledLevel: "P0";
    allowPersonalData: boolean;
    allowSensitiveData: boolean;
    groupsEnabled: Map<any, any>;
    capabilityVisibility: Map<any, any>;
    capabilities: Map<any, any>;
    _searchIndex: Map<any, any>;
    hostAllowedDestinations: Set<any>;
    allowedFolders: any[];
    folderDataClassOverrides: Map<any, any>;
    catalogVersion: number;
    revokedSessions: Set<any>;
    approvals: Map<any, any>;
    pendingCards: Map<any, any>;
    rateConfig: {
        normalWindowMs: any;
        normalLimit: any;
        heavyWindowMs: any;
        heavyLimit: any;
    };
    normalTimestamps: any[];
    heavyTimestamps: any[];
    auditLog: any[];
    changeListeners: Set<any>;
    constructor(manifest: any, options?: {});
    _loadCapabilities(list: any, { isInitial }?: {
        isInitial?: boolean | undefined;
    }): void;
    /**
     * Simulates an app upgrade adding/updating capabilities.
     * New capabilities start Off even when their group is already enabled.
     */
    upgradeManifest(nextManifest: any): void;
    onCatalogChange(listener: any): () => boolean;
    _bumpCatalog(reason: any): void;
    setMasterEnabled(enabled: any): void;
    configureAccess({ masterEnabled, allowHeadlessLaunch, maxEnabledLevel, allowPersonalData, allowSensitiveData, allowedFolders, allowedDestinations, windowsHelloAvailable, interactiveDesktopAvailable, }?: {}): void;
    /**
     * Toggle a capability group. Turning a group Off overrides all children;
     * re-enabling preserves individual child Off exclusions.
     */
    setGroupEnabled(group: any, enabled: any): void;
    setCapabilityVisibility(capabilityId: any, visibility: any): void;
    /**
     * Sets a folder-level data class override. Can ONLY tighten, never relax a capability's default.
     */
    setFolderDataClass(folderPath: any, dataClass: any): void;
    getEffectiveDataClass(capability: any, folderPath?: null): any;
    getEffectiveVisibility(capabilityId: any): any;
    listEffectiveCapabilities({ featuredOnly }?: {
        featuredOnly?: boolean | undefined;
    }): {
        capability: any;
        visibility: any;
    }[];
    searchEffectiveCapabilities(query: any, { limit }?: {
        limit?: number | undefined;
    }): {
        id: any;
        group: any;
        what: any;
        level: any;
        data_class: any;
        cost: any;
        approval: any;
        inputs: any;
        visibility: any;
    }[];
    /**
     * Evaluates whether a capability call is authorized right now.
     * Never trusts self-reported client names; checks master switch, session revocation,
     * visibility, data class, destination policy, and approval requirements.
     */
    evaluateCall(ctx: any, capabilityId: any, inputs: any, { folderPath, batchResources, profileFeaturedOnly }?: {
        batchResources?: null | undefined;
        folderPath?: null | undefined;
        profileFeaturedOnly?: boolean | undefined;
    }): {
        allowed: boolean;
        requiresApproval: boolean;
        effectiveDataClass: any;
        capability: any;
        grant?: undefined;
        approvalMode?: undefined;
        requiresStrongAuth?: undefined;
    } | {
        allowed: boolean;
        requiresApproval: boolean;
        grant: any;
        effectiveDataClass: any;
        capability: any;
        approvalMode?: undefined;
        requiresStrongAuth?: undefined;
    } | {
        grant?: undefined;
        allowed: boolean;
        requiresApproval: boolean;
        approvalMode: any;
        requiresStrongAuth: boolean;
        effectiveDataClass: any;
        capability: any;
    };
    _determineApprovalMode(cap: any, effectiveDataClass: any): any;
    /**
     * Checks cross-session shared rate limits (R7).
     */
    consumeRateLimit(capability: any): void;
    createPendingApprovalCard(ctx: any, capability: any, inputs: any, { approvalMode, effectiveDataClass, batchResources, ttlMs }?: {
        batchResources?: null | undefined;
        ttlMs?: number | undefined;
    }): {
        card_id: string;
        session_id: any;
        principal: any;
        claimed_client_name: any;
        caller_trust: any;
        capability_id: any;
        level: any;
        data_class: any;
        approval_mode: any;
        requires_windows_hello: boolean;
        input_digest: string;
        inputs_summary: {};
        batch_resources: any[] | null;
        created_at: any;
        expires_at: any;
        catalog_version: number;
        status: string;
    };
    /**
     * Host-only approval resolution (agents can NEVER call this directly).
     * Binds grant strictly to session, capability, canonical input or exact bounded batch, and expiry.
     */
    /**
     * Asks the host's native verifier for a card that needs Windows Hello, and marks the card verified only when it says true. The one way a card
     * becomes Hello-verified.
     */
    confirmStrong(cardId: any): Promise<boolean>;
    /**
     * Asks the host's native yes card for a plain approval, and marks the card approved only when it says true: the one way a plain card gets its yes.
     */
    confirmPlain(cardId: any): Promise<boolean>;
    /** Called with the session revoked (null: every session), so whoever runs jobs stops them then, not when it next checks. */
    onRevoke(fn: any): () => boolean;
    _revoked(sessionId: any): void;
    resolveApprovalCard(cardId: any, { approved, maxRuns }?: {
        maxRuns?: number | undefined;
    }): {
        grant?: undefined;
        approved: boolean;
        card: any;
    } | {
        approved: boolean;
        grant: {
            grant_id: string;
            session_id: any;
            principal: any;
            capability_id: any;
            approval_mode: any;
            windows_hello_verified: boolean;
            input_digest: any;
            batch_resource_set: Set<any> | null;
            remaining_runs: number;
            expires_at: any;
            catalog_version: number;
        };
        card: any;
    };
    _findMatchingGrant(ctx: any, capabilityId: any, inputs: any, batchResources: any, requiredApproval: any): any;
    consumeGrant(grant: any): void;
    revokeSession(sessionId: any, reason?: string): void;
    revokeAll(reason?: string): void;
    _cancelPendingForPredicate(pred: any): void;
    recordAudit({ ctx, capabilityId, inputs, outcome, approvedBy, errorCode, correlationId }: {
        approvedBy?: string | undefined;
        capabilityId: any;
        correlationId?: null | undefined;
        ctx: any;
        errorCode?: null | undefined;
        inputs: any;
        outcome: any;
    }): Readonly<{
        timestamp: string;
        epoch_ms: any;
        session_id: any;
        claimed_client: "unknown" | `${any} (${any})`;
        capability_id: any;
        inputs_short: {};
        outcome: any;
        approved_by: string;
        error_code: null;
        correlation_id: null;
    }>;
    getAuditLog(): any[];
    getPendingCards(): any[];
}
