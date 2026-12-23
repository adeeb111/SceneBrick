export type RuntimePermission = 'voice' | 'backgroundStudy' | 'externalAgents' | 'connectedChannels' | 'remoteCommands';
export interface MindBotSettings {
    /** Voice input opt-in. Always false by default; mic consent requested only on click. */
    voice: boolean;
    /** Whether background idle learning may run when the user is not actively interacting. */
    backgroundStudy: boolean;
    /** Host-controlled external agent / AppDoor handoff permission (off by default). */
    externalAgents: boolean;
    /** Host-controlled direct messaging channel permission (off by default). */
    connectedChannels: boolean;
    /** Host-controlled remote-origin command permission (off by default). */
    remoteCommands: boolean;
}
/** Each setting in the person's words: its name and what it allows, as Settings shows it and a refusal says it. */
export declare const SETTING_WORDS: Readonly<Record<RuntimePermission, {
    title: string;
    what: string;
}>>;
export declare const DEFAULT_SETTINGS: Readonly<MindBotSettings>;
export declare class PermissionDeniedError extends Error {
    readonly permission: RuntimePermission;
    readonly code = "MINDBOT_PERMISSION_DENIED";
    constructor(permission: RuntimePermission, reason?: string);
}
export interface PermissionCheck {
    allowed: boolean;
    permission: RuntimePermission;
    reason?: string;
}
/** Enforces runtime permissions backed by live MindBotSettings state. */
export declare class RuntimePermissionGuard {
    private current;
    private listeners;
    constructor(initial?: Partial<MindBotSettings>);
    snapshot(): MindBotSettings;
    isAllowed(permission: RuntimePermission): boolean;
    check(permission: RuntimePermission, actionLabel?: string): PermissionCheck;
    assert(permission: RuntimePermission, actionLabel?: string): void;
    set<K extends keyof MindBotSettings>(key: K, value: MindBotSettings[K]): MindBotSettings;
    update(patch: Partial<MindBotSettings>): MindBotSettings;
    subscribe(fn: (next: MindBotSettings, prev: MindBotSettings) => void): () => void;
}
