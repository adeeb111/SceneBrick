/**
 * Atomic, integrity-checked, lock-coordinated Write-Ahead Operation Journal (F22 + F30).
 * - Computes SHA-256 integrity digest over canonical operation records.
 * - Preserves a recoverable previous generation (.bak) on every rotation.
 * - Quarantines corrupted journals (never silently resets recovery history).
 * - Blocks uncertain mutations when corruption is unrecoverable until explicitly reconciled.
 * - Never evicts unresolved operations (staged / committed / outcome_unknown) on capacity pressure.
 * - Uses atomic O_EXCL lockfile + reload-before-write to prevent lost updates across concurrent writers.
 */
export declare class DurableOperationJournal {
    journalPath: string | null;
    backupPath: string | null;
    lockPath: string | null;
    maxEntries: any;
    entries: Map<any, any>;
    corruptedUnrecoverable: boolean;
    recoveredFromBackup: boolean;
    quarantinedPaths: any[];
    constructor(journalPath?: null, options?: {});
    get isDurable(): boolean;
    getHealth(): {
        durable: boolean;
        entries: number;
        unresolved_entries: number;
        corrupted_unrecoverable: boolean;
        recovered_from_backup: boolean;
        quarantined_paths: any[];
    };
    _readAndValidateFile(filePath: any): any;
    _quarantineFile(filePath: any): string | null;
    _loadFromDiskWithRecovery(): void;
    assertMutationsAllowed(): void;
    /**
     * Explicit host-only recovery acknowledgement after an operator reconciles quarantined corruption.
     */
    acknowledgeRecovery(): void;
    get(operationId: any): any;
    has(operationId: any): boolean;
    size(): number;
    upsert(record: any): {
        operation_id: any;
        job_id: any;
        capability_id: any;
        input_digest: any;
        data_class: any;
        stage: any;
        status: any;
        verification_status: any;
        staged_ref: any;
        committed_ref: any;
        result_summary: any;
        updated_at: any;
    };
    /**
     * F30: Evict ONLY resolved entries above maxEntries.
     * NEVER evicts unresolved operations (staged / committed / outcome_unknown).
     */
    _pruneResolvedOnly(): void;
    _withLock(fn: any): any;
    _writeAtomicallyUnlocked(): void;
}
