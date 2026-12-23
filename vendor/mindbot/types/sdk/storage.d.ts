import type { KeptStore } from '../space.js';
import type { RuntimePermissionGuard } from './permissions.js';
/** Pluggable host storage backend extending KeptStore for encrypted vaults (e.g. SQLCipher) and app-scoped persistence. */
export interface StorageAdapter extends KeptStore {
    readonly id?: string;
    readonly encrypted?: boolean;
    flush?(): Promise<void> | void;
    close?(): Promise<void> | void;
}
/** Synchronous encryption/decryption hook supplied by a host app's vault or native crypto layer. */
export interface StorageCipher {
    encrypt(plaintext: string, key: string): string;
    decrypt(ciphertext: string, key: string): string;
}
/** In-memory isolated StorageAdapter for tests, ephemeral Ask sessions, or closed-window hosts. */
export declare function createMemoryStore(id?: string): StorageAdapter;
/** Wraps any KeptStore so every value is encrypted before hitting disk/storage and decrypted on read. */
export declare function createEncryptedStore(backing: KeptStore, cipher: StorageCipher, opts?: {
    id?: string;
    envelopePrefix?: string;
    failClosed?: boolean;
}): StorageAdapter;
export interface StoragePrivacyFilter {
    allowKey?(key: string): boolean;
    allowValue?(value: string, key: string): boolean;
    redact?(value: string, key: string): string;
}
/** Wraps a KeptStore with a hard privacy/isolation wall (e.g. blocking Evidence-mode records from entering MindBot storage). */
export declare function createFilteredStore(backing: KeptStore, filter: StoragePrivacyFilter, id?: string): StorageAdapter;
export interface WindowLifecycleHost {
    pauseStudy(): void | Promise<void>;
    resumeStudy(): void | Promise<void>;
    turnOn?(): void | Promise<void>;
    turnOff?(): void | Promise<void>;
}
/** Coordinates separate-window host apps (e.g. AdeeboMeter) so MindBot stays dormant when closed unless background study is explicitly enabled. */
export declare class WindowLifecycleController {
    private readonly bot;
    private readonly guard;
    private open;
    private disposed;
    constructor(bot: WindowLifecycleHost, guard: RuntimePermissionGuard);
    isWindowOpen(): boolean;
    isActive(): boolean;
    openWindow(): void;
    closeWindow(): void;
    sync(): void;
    dispose(): void;
}
