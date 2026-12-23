/**
 * F27: Strict verification result parser.
 * Accepts ONLY:
 *  - strict boolean (`true` -> verified, `false` -> verification_failed), OR
 *  - plain object `{ verified: boolean, reason?: string }`, OR
 *  - plain object `{ status: VerificationStatus, reason?: string }`.
 * Rejects strings ("false", "true"), numbers, null, undefined, arrays, or malformed objects.
 */
export declare function parseVerificationResult(raw: any): {
    valid: boolean;
    status: any;
};
/**
 * Durable Hybrid Sync-to-Async Job Engine (F10-F11, F21-F24, F27-F30).
 * - F21/F27: Strict verification schema validation; rejects truthy strings/malformed objects.
 * - F22/F30: Integrity-checked WAL journal with .bak recovery, corruption quarantine, unresolved-entry
 *            protection, multi-process lockfile coordination, and optional mandatory durability for mutations.
 * - F23/F28: True non-blocking async execution via real OS worker_threads (workerModule) and macrotask deferral.
 * - F24/F29: Automatic expiration of orphaned pending_approval jobs + bounded retention & memory-pressure cleanup.
 */
export declare class JobEngine {
    policy: any;
    hostAdapters: {};
    _stopOnRevoke: any;
    clock: any;
    defaultSyncWaitMs: any;
    defaultApprovalWaitMs: any;
    requireDurableJournalForMutations: boolean;
    maxCompletedJobs: any;
    completedJobTtlMs: any;
    maxRetainedResultBytes: any;
    evictedJobsCount: number;
    journal: any;
    jobs: Map<any, any>;
    activeExecutions: Map<any, any>;
    waiters: Map<any, any>;
    disposed: boolean;
    _sweepTimer: NodeJS.Timeout | null;
    _unsubscribeCatalog: any;
    constructor(policy: any, hostAdapters?: {}, options?: {});
    _assertNotDisposed(): void;
    _revokeJobs(sessionId: any): void;
    _cancelAllPendingAndCancellable(reason?: string): void;
    /**
     * Synchronous fail-closed disposal (F31/F32):
     * - Stops accepting all new jobs immediately.
     * - Aborts all pending approvals & uncommitted running operations (terminating workers).
     * - Releases sweep timers, policy listeners, and waiters.
     */
    dispose(): void;
    /**
     * Graceful async shutdown (F31/F32/F35):
     * Stops accepting requests, cancels pending/cancellable jobs, drains any already-committed
     * operations up to drainTimeoutMs, and accurately reports { drained, remaining, timed_out }.
     */
    shutdown({ drainTimeoutMs }?: {
        drainTimeoutMs?: number | undefined;
    }): Promise<{
        drained: number;
        remaining: number;
        timed_out: boolean;
    }>;
    registerHostAdapter(capabilityId: any, adapter: any): void;
    submit({ ctx, capabilityId, inputs, operationId, folderPath, batchResources, profileFeaturedOnly, async: asyncMode, syncWaitMs, approvalWaitMs, onProgress, }: {
        approvalWaitMs?: any;
        async?: boolean | undefined;
        batchResources?: null | undefined;
        capabilityId: any;
        ctx: any;
        folderPath?: null | undefined;
        inputs: any;
        onProgress?: null | undefined;
        operationId?: null | undefined;
        profileFeaturedOnly?: boolean | undefined;
        syncWaitMs?: any;
    }): Promise<{
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    }>;
    _reconcileDurableOperation(ctx: any, operationId: any, capabilityId: any, inputDigest: any, correlationId: any): Promise<{
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    }>;
    resolveJobApproval(jobId: any, { approved, waitForCompletion, syncWaitMs }?: {
        syncWaitMs?: any;
        waitForCompletion?: boolean | undefined;
    }): Promise<{
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    }>;
    _launchExecution(job: any, { onProgress, deferToMacrotask }?: {
        deferToMacrotask?: boolean | undefined;
        onProgress?: null | undefined;
    }): Promise<any>;
    _executeJob(job: any, { onProgress }?: {
        onProgress?: null | undefined;
    }): Promise<void>;
    _persistOperation(job: any, stagedRef: any, committedRef: any, resultSummary?: null): void;
    getJobStatus(ctx: any, jobId: any): {
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    };
    cancelJob(ctx: any, jobId: any): {
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    };
    /**
     * F24 + F29:
     * 1. Automatically sweeps expired pending_approval jobs into terminal EXPIRED state
     *    independently of client polling (closing the orphaned-pending-job leak).
     * 2. Evicts terminal jobs past TTL, strips result payloads under memory pressure,
     *    and caps terminal job count while preserving truly active jobs.
     */
    pruneJobs(): void;
    getRetentionStats(): {
        active_jobs: number;
        terminal_jobs: number;
        retained_result_bytes: number;
        evicted_jobs_count: number;
        journal_entries: any;
        journal_health: any;
    };
    _handlePolicyNarrowing(): void;
    _waitForTerminalOrTimeout(jobId: any, timeoutMs: any): Promise<any>;
    _notifyWaiters(jobId: any): void;
    _buildEnvelope(job: any): {
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    };
    _buildEnvelopeFromJournal(op: any, resultOverride?: null, errorObj?: null): {
        schema_version: string;
        app_id: any;
        app_version: any;
        capability_id: any;
        job_id: any;
        operation_id: any;
        status: any;
        as_of: string;
        source: string;
        verified: boolean;
        verification_status: any;
        data_class: any;
        trust_boundary: string;
    };
}
