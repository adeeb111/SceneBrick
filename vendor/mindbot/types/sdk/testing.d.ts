import { type StorageAdapter, type StorageCipher } from './storage.js';
export interface HostContractCheck {
    id: string;
    passed: boolean;
    detail: string;
}
export interface HostContractReport {
    passed: boolean;
    checks: HostContractCheck[];
}
export interface HostContractOptions {
    /** Host app namespace prefix to verify isolation under. */
    spacePrefix?: string;
    /** Optional custom StorageAdapter factory to test the host's own persistence layer. */
    createStore?: () => StorageAdapter;
    /** Optional cipher for encryption verification (defaults to a deterministic test cipher). */
    cipher?: StorageCipher;
    /** Optional custom document stemmer/tokenizer to verify parity with MindBot's folder index. */
    hostTerms?: (text: string) => string[];
    /** Optional blocked token pattern to verify privacy-boundary filtering (e.g. Evidence mode). */
    blockedPattern?: RegExp;
}
/** Runs the full MindBot host integration contract verification suite and returns structured pass/fail results. */
export declare function runHostContractSuite(opts?: HostContractOptions): Promise<HostContractReport>;
/** Throws a descriptive error if any host contract check failed. */
export declare function assertHostContractPassed(report: HostContractReport): void;
