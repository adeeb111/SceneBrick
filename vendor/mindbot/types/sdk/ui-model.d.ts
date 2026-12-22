import type { Shell } from '../host';
import type { Doc, MindBot, Offer, Reply } from '../index.js';
import { DEFAULT_SETTINGS, PermissionDeniedError, RuntimePermissionGuard, type MindBotSettings, type RuntimePermission } from './permissions.js';
export { DEFAULT_SETTINGS, PermissionDeniedError, RuntimePermissionGuard, type MindBotSettings, type RuntimePermission, };
export type MindBotTab = 'ask' | 'memory' | 'academy' | 'settings';
/** What a message is for. auto: whatever was understood. chat: only what is kept here (memory, files, lessons); nothing is run. do: use an app or this PC.
 *  connect: ask the connected apps and nothing else. */
export type AskMode = 'auto' | 'chat' | 'do' | 'connect';
export interface AskModeMeta {
    readonly id: AskMode;
    readonly label: string;
    readonly hint: string;
    readonly placeholder: string;
}
export interface UiGuideStep {
    label: string;
    path?: string;
    selector?: string;
    description?: string;
}
export interface ActionExecutionRecord {
    key: string;
    label: string;
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'dismissed' | 'denied';
    output?: string;
    error?: string;
    ms?: number;
}
export type ActionRunnerResult = void | string | {
    ok?: boolean;
    summary?: string;
    output?: unknown;
};
export declare const MIND_TABS: readonly {
    readonly id: MindBotTab;
    readonly pane: 'chat' | 'mind' | 'academy' | 'settings';
    readonly label: string;
}[];
export declare const ASK_MODES: readonly AskModeMeta[];
export declare function normalizeTab(tab: string | undefined): MindBotTab;
export declare function normalizeMode(mode: string | undefined): AskMode;
export declare function modeMeta(mode: AskMode): AskModeMeta;
/** A message tagged for one mode ("@Do rotate page 3", "@chat what is due"): that mode for this message only, the tag
 *  taken off. null when it has no tag. */
export declare function modeTag(text: string): {
    mode: Exclude<AskMode, 'auto'>;
    text: string;
} | null;
/** One mode offered after "@" at the start of the box. */
export interface ModeSuggestion {
    mode: Exclude<AskMode, 'auto'>;
    label: string;
    hint: string;
}
/** The modes to offer for what is typed so far: only while the box holds "@" and the start of a mode's name, and only
 *  the modes this screen has (Connect when an app is connected). */
export declare function modeSuggestions(typed: string, available: readonly AskMode[]): ModeSuggestion[];
export declare function readSettings(storageKey: string, store?: Pick<Storage, 'getItem'>): MindBotSettings;
export declare function writeSettings(storageKey: string, settings: MindBotSettings, store?: Pick<Storage, 'setItem'>): void;
/** Extracts offers from a reply without ever executing them. */
export declare function offersOf(reply: Reply | undefined): Offer[];
/** True when a reply contains a runnable offer or plan that requires explicit user approval. */
export declare function needsApproval(reply: Reply | undefined): boolean;
/** True when actions in this mode may present explicit approval controls (never in Explain or Show). */
export declare function modeAllowsExecution(mode: AskMode): boolean;
export interface AskExecutionResult {
    reply: Reply;
    why: string[];
    guideSteps: UiGuideStep[];
    proposedOffers: Offer[];
    allowExecution: boolean;
    pipelineNote: string;
    /** Auto took the message for an order (the command rule) and answered it as Do, keeping nothing: 'sure' when
     *  something here does it, 'unsure' when nothing does (then the person says which they meant). */
    order?: 'sure' | 'unsure';
    /** Do: whether something here does it (false: "I have nothing here that does that"). */
    doable?: boolean;
}
/** Executes the actual Ask pipeline for the mode chosen. */
export declare function executeAskMode(input: {
    bot: MindBot;
    text: string;
    mode: AskMode;
    docs: () => Promise<Doc[]>;
    prev?: string;
    lastKind?: Reply['kind'];
    locateGuide?: (query: string) => UiGuideStep[] | Promise<UiGuideStep[]>;
    proposeAction?: (query: string, reply: Reply) => Offer[] | Promise<Offer[]>;
    /** Do: what uses an app; null when it has nothing for the message. */
    act?: (text: string) => Promise<Reply | null>;
    /** Connect: what asks the connected apps; null when none has it. */
    connect?: (text: string) => Promise<Reply | null>;
    /** The app's own way to answer (its engine in a worker, with its files); without it, `bot.respond`. */
    respond?: (text: string, o: {
        prev?: string;
        lastKind?: Reply['kind'];
        why: string[];
        doing?: boolean;
    }) => Promise<Reply>;
    /** Whether the message is an order by the command rule (its form, and the app's own doing words); without it,
     *  `bot.isOrder`. Auto answers such a message as Do and keeps nothing of it. */
    isOrder?: (text: string) => boolean | Promise<boolean>;
    /** Do found nothing: the app's tools closest to the message, shown as buttons that open them. */
    closestTools?: (text: string) => Offer[] | Promise<Offer[]>;
    /** The app's shell (Host.run and Host.catalog): Do plans the order with its commands (investigate.ts), and `act` is
     *  not asked. */
    shell?: Shell | null;
}): Promise<AskExecutionResult>;
/** Tracks approved action executions with strict duplicate prevention, real outcomes, and AbortSignal cancellation. */
export declare class ActionExecutionController {
    private readonly records;
    private readonly running;
    private readonly started;
    private readonly permissions;
    private readonly onChange?;
    constructor(permissions: RuntimePermissionGuard, onChange?: () => void);
    get(key: string): ActionExecutionRecord | undefined;
    hasStarted(key: string): boolean;
    dismiss(key: string, label: string): ActionExecutionRecord;
    cancel(key: string): boolean;
    approve(input: {
        key: string;
        label: string;
        requiredPermission?: RuntimePermission;
        run: (signal: AbortSignal) => Promise<ActionRunnerResult> | ActionRunnerResult;
    }): Promise<ActionExecutionRecord>;
    cancelAll(): void;
}
export type IdleStudyState = 'disabled' | 'paused-active' | 'idle-ready' | 'studying';
/** Pauses background study ONLY during active user interaction (typing, in-flight reply, voice)
    or when disabled in Settings, and automatically resumes & runs idle recovery when quiet. */
export declare class IdleStudyController {
    private inFlight;
    private voiceActive;
    private userActive;
    private studyCtrl;
    private idleTimer;
    private destroyed;
    private status;
    private readonly botReady;
    private readonly permissions;
    private readonly idleDelayMs;
    private readonly autoStudyOnIdle;
    private readonly onStatus?;
    private unsubPermissions;
    constructor(options: {
        bot: Promise<MindBot>;
        permissions: RuntimePermissionGuard;
        idleDelayMs?: number;
        autoStudyOnIdle?: boolean;
        onStatus?: (state: IdleStudyState) => void;
    });
    state(): IdleStudyState;
    private setStatus;
    private clearTimer;
    private abortActiveStudy;
    private pauseBot;
    private resumeBotAndScheduleIdle;
    private runIdleSlice;
    private isBusy;
    private scheduleRecovery;
    /** Marks active user typing or interaction; pauses background learning immediately and recovers after idleDelayMs. */
    noteUserActivity(): void;
    /** Marks an in-flight turn start/end so background learning never competes with an active reply. */
    setTurnActive(active: boolean): void;
    /** Marks active voice recording/transcription. */
    setVoiceActive(active: boolean): void;
    /** Reconciles study state with Settings and interaction state immediately. */
    reconcile(): void;
    destroy(): void;
}
export type MicStatus = 'disabled' | 'granted' | 'denied' | 'unavailable';
/** Backwards-compatible microphone consent helper; strictly respects Voice opt-in. */
export declare function requestMicConsent(voiceEnabled: boolean, requestMicrophone?: () => Promise<boolean>): Promise<MicStatus>;
/** Escapes text safely for HTML insertion and strips bidi control overrides. */
export declare function escHtml(s: string): string;
