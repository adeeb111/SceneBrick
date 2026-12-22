import type { MindBot, Offer } from '../index.js';
import { RuntimePermissionGuard, type MindBotSettings } from './permissions.js';
import type { ActionRunnerResult, AskMode, UiGuideStep } from './ui-model.js';
export interface AppDoorCapability {
    id: string;
    label: string;
    description: string;
    scope: 'local' | 'external';
    keywords: readonly string[];
    requiresApproval?: boolean;
    execute: (input: {
        query: string;
        args?: Record<string, unknown>;
        signal: AbortSignal;
    }) => Promise<ActionRunnerResult> | ActionRunnerResult;
}
export interface AppDoorExecutionResult {
    id: string;
    status: 'succeeded' | 'failed' | 'cancelled' | 'denied';
    summary?: string;
    error?: string;
}
/** Capability-scoped AppDoor bridge enforcing runtime permissions and explicit approval before execution. @deprecated since 19 December 2026: use `Apps` of `mindbot/apps`, which asks the app itself (AppDoor) and runs a change only after a yes. */
export declare class AppDoorBridge {
    private readonly caps;
    private readonly permissions;
    constructor(permissions: RuntimePermissionGuard);
    register(cap: AppDoorCapability): void;
    unregister(id: string): boolean;
    list(): readonly AppDoorCapability[];
    /** Proposes matching offers for a query without executing anything. */
    proposeForQuery(query: string): Offer[];
    /** Executes a registered capability only after permission and explicit approval checks pass. */
    execute(input: {
        id: string;
        query: string;
        approved: boolean;
        origin?: 'local' | 'remote';
        args?: Record<string, unknown>;
        signal?: AbortSignal;
    }): Promise<AppDoorExecutionResult>;
}
export interface DiscoveredControl {
    label: string;
    path: string;
    selector: string;
    role: string;
}
/** Discovers controls strictly within a single host application root (never cross-app) for Show guidance. */
export declare class UiDiscoveryGuide {
    private readonly root;
    private highlighted;
    constructor(root: HTMLElement);
    discover(): DiscoveredControl[];
    locate(query: string): UiGuideStep[];
    highlight(selector: string): boolean;
    clearHighlight(): void;
}
export interface DeskDiveSnapshot {
    appName: string;
    capturedAt: number;
    headings: string[];
    controls: string[];
    summaryText: string;
}
/** Captures a lightweight, offline structural snapshot strictly from the host app container. */
export declare function captureDeskDiveSnapshot(root: HTMLElement, appName?: string): DeskDiveSnapshot;
export type ChannelPlatform = 'telegram' | 'discord' | 'whatsapp-evaluation';
export interface IncomingChannelMessage {
    platform: ChannelPlatform;
    channelId: string;
    senderId: string;
    text: string;
    isCommand?: boolean;
}
export interface OutgoingChannelMessage {
    channelId: string;
    text: string;
}
export interface ChannelTransport {
    send(message: OutgoingChannelMessage): Promise<void>;
}
export interface ChannelAdapter {
    readonly platform: ChannelPlatform;
    readonly evaluationOnly?: boolean;
    handleIncoming(msg: IncomingChannelMessage): Promise<{
        delivered: boolean;
        replyText?: string;
        blockedReason?: string;
    }>;
}
/** Telegram direct messaging channel adapter (priority 1, gated by connectedChannels / remoteCommands). @deprecated since 19 December 2026: use `Channel` with `telegram(token)` of `mindbot/channels`. */
export declare function createTelegramChannelAdapter(options: {
    permissions: RuntimePermissionGuard;
    botForChannel: (channelId: string) => MindBot | Promise<MindBot>;
    transport: ChannelTransport;
}): ChannelAdapter;
/** Discord direct messaging channel adapter (gated by connectedChannels / remoteCommands). @deprecated since 19 December 2026: use `Channel` with `discord(token)` of `mindbot/channels`. */
export declare function createDiscordChannelAdapter(options: {
    permissions: RuntimePermissionGuard;
    botForChannel: (channelId: string) => MindBot | Promise<MindBot>;
    transport: ChannelTransport;
}): ChannelAdapter;
/** WhatsApp evaluation adapter: enforces webhook verification hook & runtime permissions. @deprecated since 19 December 2026: WhatsApp's terms no longer allow an assistant there (docs/SDK.md). */
export declare function createWhatsAppEvaluationAdapter(options: {
    permissions: RuntimePermissionGuard;
    botForChannel: (channelId: string) => MindBot | Promise<MindBot>;
    transport: ChannelTransport;
    verifyWebhook?: (token: string) => boolean;
}): ChannelAdapter & {
    verifyWebhook(token: string): boolean;
};
export interface WebView2Transport {
    postMessage(message: unknown): void;
    addEventListener(type: 'message', listener: (ev: {
        data: unknown;
    }) => void): void;
    removeEventListener(type: 'message', listener: (ev: {
        data: unknown;
    }) => void): void;
}
export type WebView2Inbound = {
    type: 'ask';
    text: string;
    mode?: AskMode;
} | {
    type: 'setMode';
    mode: AskMode;
} | {
    type: 'setSetting';
    key: keyof MindBotSettings;
    value: boolean;
} | {
    type: 'approve';
    key: string;
};
export interface WebView2Bridge {
    send(event: Record<string, unknown>): void;
    destroy(): void;
}
/** Bridges a WebView2 native Windows host with MindBot's shared UI controller and permission guard. */
export declare function createWebView2Bridge(options: {
    transport?: WebView2Transport;
    permissions: RuntimePermissionGuard;
    onMessage: (msg: WebView2Inbound) => void | Promise<void>;
}): WebView2Bridge;
