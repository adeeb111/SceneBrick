import { type Shell } from '../host';
import type { Doc, MindBot, Offer, Reply } from '../index.js';
import type { Models } from './models.js';
import { ASK_MODES, ActionExecutionController, DEFAULT_SETTINGS, IdleStudyController, MIND_TABS, PermissionDeniedError, RuntimePermissionGuard, executeAskMode, modeMeta, modeSuggestions, modeTag, needsApproval, normalizeMode, normalizeTab, offersOf, readSettings, requestMicConsent, writeSettings, type ActionExecutionRecord, type ActionRunnerResult, type AskMode, type IdleStudyState, type MicStatus, type MindBotSettings, type MindBotTab, type RuntimePermission, type UiGuideStep } from './ui-model.js';
import { OfflineVoiceController, type OfflineSpeechRecognizer, type VoiceMediaStream, type VoiceSnapshot } from './voice.js';
export type { Reply, Offer } from '../index.js';
export type { Shell, ShellRun, ShellTool } from '../host';
export { ASK_MODES, ActionExecutionController, DEFAULT_SETTINGS, IdleStudyController, MIND_TABS, OfflineVoiceController, PermissionDeniedError, RuntimePermissionGuard, executeAskMode, modeMeta, modeSuggestions, modeTag, needsApproval, normalizeMode, normalizeTab, offersOf, readSettings, requestMicConsent, writeSettings, type ActionExecutionRecord, type ActionRunnerResult, type AskMode, type IdleStudyState, type MicStatus, type MindBotSettings, type MindBotTab, type OfflineSpeechRecognizer, type RuntimePermission, type UiGuideStep, type VoiceMediaStream, type VoiceSnapshot, };
export interface MindBotUITurn {
    id: string;
    me: string;
    mode: AskMode;
    reply?: Reply;
    why: string[];
    ms: number;
    pipelineNote?: string;
    guideSteps?: UiGuideStep[];
    proposedOffers?: Offer[];
    allowExecution?: boolean;
    /** Auto took it for an order and kept nothing (ui-model.ts executeAskMode); `chosen`: what the person pressed after. */
    order?: 'sure' | 'unsure';
    chosen?: 'do' | 'note';
}
export interface MindBotUIWords {
    empty?: string;
    subjects?: (subject: string) => boolean;
}
export interface MindBotUIOptions {
    target: HTMLElement;
    bot: MindBot | Promise<MindBot>;
    title?: string;
    subtitle?: string;
    docs?: (q: string) => Doc[] | Promise<Doc[]>;
    storageKey?: string;
    settingsKey?: string;
    priorityKey?: string;
    defaultTab?: MindBotTab;
    defaultMode?: AskMode;
    idleDelayMs?: number;
    autoStudyOnIdle?: boolean;
    words?: MindBotUIWords;
    injectStyles?: boolean;
    permissions?: RuntimePermissionGuard;
    hostCapabilities?: {
        externalAgents?: boolean;
        connectedChannels?: boolean;
        remoteCommands?: boolean;
    };
    /** Optional application-scoped UI guide locator for Chat. */
    locateGuide?: (query: string) => UiGuideStep[] | Promise<UiGuideStep[]>;
    /** Optional action proposer (e.g. AppDoorBridge.proposeForQuery) for Auto and Do. */
    proposeAction?: (query: string, reply: Reply) => Offer[] | Promise<Offer[]>;
    /** Do: what uses an app (mindbot/hands, an app's own tools); null when it has nothing for the message. */
    act?: (text: string) => Promise<Reply | null>;
    /** Connect: what asks the connected apps (mindbot/apps, MCP); null when none has it. */
    connect?: (text: string) => Promise<Reply | null>;
    /** The app answers with its own engine (one run in a worker, with the app's files): every mode asks through it, and
     *  `bot` serves Memory and Academy. Without it, `bot.respond`. */
    respond?: (text: string, o: {
        prev?: string;
        lastKind?: Reply['kind'];
        why: string[];
        doing?: boolean;
    }) => Promise<Reply>;
    /** Whether a message is an order (the command rule); without it, the bot's own `isOrder`. Auto answers an order as Do
     *  and keeps nothing, with "Do it" and "Keep as a note" to choose from. */
    isOrder?: (text: string) => boolean | Promise<boolean>;
    /** Do found nothing: the app's tools closest to the message, as buttons that open them. */
    closestTools?: (text: string) => Offer[] | Promise<Offer[]>;
    /** Examples shown as chips while the chat is empty; a press puts one in the box. */
    starters?: string[];
    /** One of the app's own actions, said as an order ("rotate page 3"): shown first as the chip "@Do rotate page 3". */
    doExample?: string;
    /** Opens an answer's source in the app (a file at its page). Without it, sources are labels. */
    openSource?: (source: {
        path: string;
        name: string;
        where: string;
        page?: number;
        quote?: string;
    }) => void;
    /** The language models the person may choose from (mindbot/models); the list is first beside the message box. Offline until one is chosen. Without this there is no list. */
    models?: Models;
    /** Opens the app's own place to connect a model (its key is kept by the app, never here). */
    addModel?: () => void;
    /** Optional highlight callback when the user clicks a guide step. */
    onHighlightGuide?: (step: UiGuideStep) => void;
    /** The app's shell, the same object as Host.run and Host.catalog (without it, the host's when it gives both): Do and
     *  Auto's orders are planned with its commands (investigate.ts), each change shown as its exact command line and run
     *  here on the person's yes (an offer whose call is `run:` and the line). With a shell, `act` is not asked: it and
     *  `onOffer` are for apps without one (VeraXfer). */
    shell?: Shell;
    /** Runs ONLY after explicit user approval (never auto-run). Supports AbortSignal cancellation and structured results.
     *  Not asked for a `run:` offer when there is a shell: that one is run through it. */
    onOffer?: (offer: Offer, turn: MindBotUITurn, ctx: {
        signal: AbortSignal;
    }) => Promise<ActionRunnerResult> | ActionRunnerResult;
    /** Runs ONLY after explicit user approval of a plan reply (never auto-run). */
    onApprovePlan?: (plan: Extract<Reply, {
        kind: 'plan';
    }>, turn: MindBotUITurn, ctx: {
        signal: AbortSignal;
    }) => Promise<ActionRunnerResult> | ActionRunnerResult;
    /** Optional custom microphone acquirer for OfflineVoiceController. */
    acquireMicrophone?: (signal: AbortSignal) => Promise<VoiceMediaStream | null>;
    /** Legacy boolean microphone permission hook (wraps into a stream for compatibility). */
    requestMicrophone?: () => Promise<boolean>;
    /** Pluggable offline speech recognizer (local Whisper/Vosk/WASM or browser SpeechRecognition). */
    speechRecognizer?: OfflineSpeechRecognizer;
    onVoiceStatus?: (status: MicStatus) => void;
    onVoiceStateChange?: (snapshot: VoiceSnapshot) => void;
    onModeChange?: (mode: AskMode) => void;
    onTabChange?: (tab: MindBotTab) => void;
    onSettingsChange?: (settings: MindBotSettings) => void;
    onPriorityChange?: (priorities: string[]) => void;
    /** The app's own mark beside the title (an image path the page may load), in place of MindBot's face. */
    logo?: string;
    /** The app's look: its colours (each a CSS colour), its font, its corners in px and light or dark. Set on the screen's
     *  own element, so they win over the defaults and over a dark Windows when the app is light. */
    theme?: MindBotUITheme;
    /** The modes the app offers beside the message box (default all four): an app without connected apps leaves out Connect. */
    modes?: AskMode[];
    /** Copy chat and Start over under the message box (default on). Start over asks once more, in place, then forgets this
     *  chat and what was learned in it. */
    chatTools?: boolean;
    /** One short line under the message box: what runs where (an app's own words). */
    fine?: string;
    /** The name it goes by on the Academy ("Ask is resting"); without it, the bot's own name. */
    name?: string;
    /** false: the app has no lessons of its own, so the Academy shows only what was learned from the person's files, not
     *  MindBot's built-in course (an English lesson in a network app). */
    lessons?: boolean;
}
export interface MindBotUITheme {
    colors?: Partial<Record<'bg' | 'card' | 'soft' | 'line' | 'ink' | 'text' | 'muted' | 'accent' | 'onAccent' | 'focus' | 'danger' | 'warn' | 'ok', string>>;
    font?: string;
    radius?: number;
    dark?: boolean;
}
export interface MindBotUI {
    readonly root: HTMLElement;
    readonly permissions: RuntimePermissionGuard;
    readonly actions: ActionExecutionController;
    readonly voice: OfflineVoiceController;
    readonly idleStudy: IdleStudyController;
    tab(): MindBotTab;
    open(tab: MindBotTab, about?: string): void;
    mode(): AskMode;
    setMode(mode: AskMode): void;
    /** after a model was connected or removed: the list is drawn again */ drawModels(): void;
    settings(): MindBotSettings;
    setSetting<K extends keyof MindBotSettings>(key: K, value: MindBotSettings[K]): void;
    priorities(): string[];
    setPriorities(domains: string[]): void;
    turns(): readonly MindBotUITurn[];
    ask(text: string): Promise<MindBotUITurn>;
    note(me: string, text: string): void;
    text(): string;
    clear(): void;
    destroy(): void;
}
export declare const MINDBOT_UI_STYLES = "\n/* the same graphite family as the desktop app: quiet greys, one dark button, colour only in the face. The colours are\n   defaults of no weight (:where): an app that sets any of them on its own element (light or dark, as the app is) wins\n   whatever the order of the styles */\n:where(.mb-shell) { --mb-bg: #f4f4f6; --mb-card: #fff; --mb-soft: #f1f2f4; --mb-line: #e5e6ea; --mb-ink: #17181b; --mb-text: #2a2c31; --mb-muted: #656973; --mb-accent: #1b1c1f; --mb-on-accent: #fff; --mb-focus: #2457c5; --mb-danger: #b4381d; --mb-ok: #177a4c; }\n@media (prefers-color-scheme: dark) { :where(.mb-shell:not([data-theme=\"light\"])) { --mb-bg: #161719; --mb-card: #1d1e22; --mb-soft: #2a2c31; --mb-line: #313338; --mb-ink: #f1f2f4; --mb-text: #dcdee2; --mb-muted: #9b9fa8; --mb-accent: #ecedef; --mb-on-accent: #1b1c1f; --mb-focus: #8fb0f7; --mb-danger: #ff8a6e; --mb-ok: #4cc38a; } }\n:where(.mb-shell[data-theme=\"dark\"]) { --mb-bg: #161719; --mb-card: #1d1e22; --mb-soft: #2a2c31; --mb-line: #313338; --mb-ink: #f1f2f4; --mb-text: #dcdee2; --mb-muted: #9b9fa8; --mb-accent: #ecedef; --mb-on-accent: #1b1c1f; --mb-focus: #8fb0f7; --mb-danger: #ff8a6e; --mb-ok: #4cc38a; }\n.mb-shell {\n  position: relative;\n  font: 400 14.5px/1.5 var(--mb-font, \"Segoe UI Variable Text\", \"Segoe UI\", -apple-system, BlinkMacSystemFont, Roboto, system-ui, sans-serif);\n  color: var(--mb-text);\n  background: var(--mb-card);\n  border: 1px solid var(--mb-line);\n  border-radius: 16px;\n  display: flex;\n  flex-direction: column;\n  min-height: 540px;\n  overflow: hidden;\n}\n/* the screen's own parts keep their place whatever an app's styles say of the same class names (a phone layout's\n   .mb-tabs fixed to the window's foot, a large .mb-title): each part's rules below set the rest */\n.mb-shell [class*=\"mb-\"] { position: static; inset: auto; z-index: auto; margin: 0; border-top: 0; letter-spacing: normal; line-height: inherit; font-weight: inherit; }\n.mb-shell .mb-face { position: relative; flex: none; width: 30px; height: 30px; border-radius: 50%; background: radial-gradient(circle at 34% 24%, #d6dbff 0, #a9b4ff 38%, #6a74e8 100%); }\n.mb-shell .mb-face i { position: absolute; top: 11px; width: 3.5px; height: 6.5px; border-radius: 2px; background: #1b1c1f; } .mb-shell .mb-face i:first-child { left: 9px; } .mb-shell .mb-face i:last-child { right: 9px; }\n.mb-shell .mb-head {\n  display: flex;\n  flex: none;\n  flex-wrap: nowrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n  padding: 14px 18px;\n  background: var(--mb-card);\n  border-bottom: 1px solid var(--mb-line);\n}\n.mb-shell .mb-title { display: block; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15.5px; font-weight: 600; color: var(--mb-ink); letter-spacing: -0.01em; }\n.mb-shell .mb-sub { font-size: 12.5px; color: var(--mb-muted); white-space: nowrap; }\n.mb-shell .mb-tabs {\n  display: flex;\n  flex: none;\n  align-items: stretch;\n  gap: 2px;\n  margin: 12px 18px 0;\n  padding: 3px;\n  border-radius: 10px;\n  background: var(--mb-soft);\n}\n.mb-shell .mb-tabs button {\n  flex: 1;\n  min-height: 32px;\n  padding: 4px 8px;\n  border: 0;\n  border-radius: 8px;\n  background: transparent;\n  color: var(--mb-muted);\n  font: inherit;\n  font-weight: 550;\n  cursor: pointer;\n  white-space: nowrap;\n}\n.mb-shell .mb-tabs button[aria-selected=\"true\"] {\n  color: var(--mb-ink);\n  background: var(--mb-card);\n  box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);\n  font-weight: 600;\n}\n.mb-shell .mb-tabs button:focus-visible,\n.mb-shell .mb-btn:focus-visible {\n  outline: 2px solid var(--mb-focus);\n  outline-offset: -2px;\n}\n.mb-shell .mb-pane { flex: 1; display: flex; flex-direction: column; min-height: 0; overflow-y: auto; padding: 16px 18px; gap: 14px; }\n.mb-shell .mb-pane[hidden] { display: none; }\n/* Ask: the thread scrolls, the question box stays at the foot */\n.mb-shell #mb-pane-ask { overflow: hidden; }\n.mb-shell .mb-thread { overflow-y: auto; overscroll-behavior: contain; }\n.mb-shell .mb-form, .mb-shell .mb-voice-bar { flex: none; }\n.mb-shell .mb-hint { margin: 0; font-size: 12.5px; color: var(--mb-muted); }\n.mb-shell .mb-thread { flex: 1; display: flex; flex-direction: column; gap: 10px; min-height: 120px; }\n.mb-shell .mb-empty { margin: auto; text-align: center; color: var(--mb-muted); font-size: 14px; max-width: 42ch; }\n.mb-shell .mb-msg { max-width: 84%; padding: 9px 15px; border-radius: 19px; white-space: pre-wrap; overflow-wrap: anywhere; }\n.mb-shell .mb-me { align-self: flex-end; background: var(--mb-soft); color: var(--mb-ink); }\n.mb-shell .mb-bot { align-self: flex-start; max-width: 100%; padding: 3px 0; border-radius: 6px; }\n.mb-shell .mb-note { margin-top: 6px; font-size: 12px; color: var(--mb-muted); }\n.mb-shell .mb-said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }\n.mb-shell .mb-cites { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }\n.mb-shell button.mb-cite { font: inherit; font-size: 12px; border: 0; cursor: pointer; }\n.mb-shell .mb-cite { font-size: 12px; padding: 2px 8px; border-radius: 6px; background: var(--mb-soft); color: var(--mb-muted); }\n.mb-shell .mb-guide { margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: var(--mb-bg); border: 1px solid var(--mb-line); display: flex; flex-direction: column; gap: 6px; }\n.mb-shell .mb-guide-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }\n.mb-shell .mb-opens { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }\n.mb-shell .mb-open { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; padding: 8px 12px; border: 1px solid var(--mb-line); border-radius: 10px; background: var(--mb-card); color: var(--mb-ink); font: inherit; font-size: 13.5px; text-align: start; cursor: pointer; }\n.mb-shell .mb-open:hover { background: var(--mb-soft); }\n.mb-shell .mb-open:focus-visible { outline: 2px solid var(--mb-focus); outline-offset: -2px; }\n.mb-shell .mb-open strong { font-weight: 600; }\n.mb-shell .mb-open small { color: var(--mb-muted); font-size: 12.5px; }\n.mb-shell .mb-approve {\n  margin-top: 10px;\n  padding: 10px 12px;\n  border: 1px solid var(--mb-line);\n  border-radius: 10px;\n  background: var(--mb-bg);\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n.mb-shell .mb-approve-head { font-size: 13px; font-weight: 600; color: var(--mb-ink); }\n.mb-shell .mb-approve-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }\n.mb-shell .mb-outcome { font-size: 12.5px; color: var(--mb-muted); font-variant-numeric: tabular-nums; }\n.mb-shell .mb-outcome.ok { color: var(--mb-ok); }\n.mb-shell .mb-outcome.err { color: var(--mb-danger); }\n.mb-shell .mb-btn {\n  min-height: 36px;\n  padding: 6px 12px;\n  border-radius: 9px;\n  border: 1px solid var(--mb-line);\n  background: var(--mb-card);\n  color: var(--mb-ink);\n  font: inherit;\n  font-size: 13px;\n  font-weight: 500;\n  cursor: pointer;\n  white-space: nowrap;\n  transition: transform 140ms cubic-bezier(0.23, 1, 0.32, 1);\n}\n.mb-shell .mb-btn:active:not(:disabled) { transform: scale(0.97); }\n@media (prefers-reduced-motion: reduce) { .mb-shell .mb-btn:active:not(:disabled) { transform: none; } }\n.mb-shell .mb-btn-primary { background: var(--mb-accent); border-color: var(--mb-accent); color: var(--mb-on-accent); }\n.mb-shell .mb-btn-danger { color: var(--mb-danger); }\n.mb-shell .mb-btn:disabled { opacity: 0.5; cursor: default; }\n.mb-shell .mb-form {\n  display: flex;\n  align-items: flex-end;\n  gap: 8px;\n  padding: 8px 8px 8px 16px;\n  border: 1px solid color-mix(in srgb, var(--mb-muted) 34%, var(--mb-line));\n  border-radius: 22px;\n  background: var(--mb-card);\n}\n.mb-shell .mb-form textarea {\n  flex: 1;\n  min-height: 24px;\n  max-height: 120px;\n  border: 0;\n  background: transparent;\n  color: var(--mb-ink);\n  font: inherit;\n  resize: none;\n  outline: none;\n}\n.mb-shell .mb-form .mb-btn { border-radius: 17px; }\n.mb-shell .mb-form textarea { align-self: center; }\n/* (a narrow screen: the box takes the first line, the model, the mode and Send the line under it) */\n.mb-shell .mb-form { flex-wrap: wrap; align-items: center; border-radius: 16px; padding: 8px 8px 8px 12px; }\n.mb-shell .mb-form textarea { flex: 1 1 100%; order: 0; min-height: 28px; padding: 4px; line-height: 1.45; overflow-y: auto; scrollbar-width: thin; }\n.mb-shell .mb-form .mb-model, .mb-shell .mb-form .mb-modes { order: 1; flex: none; }\n.mb-shell .mb-form [data-role=\"mic-btn\"], .mb-shell .mb-form [data-role=\"send-btn\"] { order: 2; }\n.mb-shell .mb-form [data-role=\"mic-btn\"]:not([hidden]), .mb-shell .mb-form [data-role=\"mic-btn\"][hidden] + [data-role=\"send-btn\"] { margin-inline-start: auto; }\n.mb-shell .mb-voice-bar { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--mb-muted); }\n.mb-shell .mb-voice-bar[hidden] { display: none; }\n.mb-shell .mb-card { padding: 16px 18px; border: 1px solid var(--mb-line); border-radius: 14px; background: var(--mb-card); }\n.mb-shell .mb-card h3 { margin: 0 0 8px; font-size: 15px; color: var(--mb-ink); display: flex; align-items: center; justify-content: space-between; gap: 8px; }\n.mb-shell .mb-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--mb-line); cursor: pointer; }\n.mb-shell .mb-setting:first-of-type { border-top: 0; }\n.mb-shell .mb-setting input { width: 18px; height: 18px; accent-color: var(--mb-accent); flex: none; }\n.mb-shell .mb-setting small { display: block; color: var(--mb-muted); font-size: 12.5px; }\n";
/** What the screen adds for an app's look and its measured readings (with MINDBOT_UI_STYLES). */
export declare const MINDBOT_UI_EXTRA = "\n.mb-shell .mb-logo { flex: none; width: 30px; height: 30px; display: block; }\n.mb-shell .mb-headline { font-weight: 600; color: var(--mb-ink); }\n.mb-shell .mb-aside { margin: 0 0 8px; font-style: italic; }\n.mb-shell details.mb-how { margin-top: 2px; font-size: 11.5px; }\n.mb-shell details.mb-how > summary { display: inline-block; list-style: none; cursor: pointer; padding: 0 6px; border: 1px solid var(--mb-line); border-radius: 999px; color: var(--mb-muted); }\n.mb-shell details.mb-how > summary::-webkit-details-marker { display: none; }\n.mb-shell details.mb-how[open] > summary { color: var(--mb-ink); }\n.mb-shell .mb-facts { display: grid; grid-template-columns: auto 1fr; gap: 2px 14px; margin: 8px 0; padding: 8px 12px; border: 1px solid var(--mb-line); border-radius: var(--mb-radius, 10px); background: var(--mb-bg); font-variant-numeric: tabular-nums; white-space: normal; }\n.mb-shell .mb-fact-name { display: flex; align-items: center; gap: 7px; color: var(--mb-muted); }\n.mb-shell .mb-fact-name::before { content: \"\"; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--mb-muted); opacity: 0.5; }\n.mb-shell .mb-fact-name[data-level=\"fine\"]::before { background: var(--mb-ok); opacity: 1; }\n.mb-shell .mb-fact-name[data-level=\"warn\"]::before { background: var(--mb-warn, #b7791f); opacity: 1; }\n.mb-shell .mb-fact-name[data-level=\"bad\"]::before { background: var(--mb-danger); opacity: 1; }\n.mb-shell .mb-fact-value { color: var(--mb-ink); }\n.mb-shell .mb-fact-value small { color: var(--mb-muted); font-size: 12px; margin-inline-start: 6px; }\n.mb-shell .mb-chat-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: none; }\n.mb-shell .mb-chat-tools .mb-btn { min-height: 30px; padding: 3px 10px; font-size: 12.5px; color: var(--mb-muted); }\n.mb-shell .mb-chat-tools .mb-btn[data-sure] { color: var(--mb-danger); border-color: var(--mb-danger); }\n.mb-shell .mb-fine { flex: 1 1 14em; margin: 0; font-size: 12px; line-height: 1.35; color: var(--mb-muted); text-align: end; }\n.mb-shell .mb-btn, .mb-shell .mb-approve, .mb-shell .mb-card, .mb-shell .mb-open, .mb-shell .mb-guide { border-radius: var(--mb-radius, 10px); }\n/* (\"@\" at the start of the box: the modes to tag one message with) */\n.mb-shell .mb-form { position: relative; }\n.mb-shell .mb-tags { position: absolute; inset-inline-start: 8px; bottom: calc(100% + 4px); z-index: 2; margin: 0; padding: 4px; list-style: none; min-width: 16em; border: 1px solid var(--mb-line); border-radius: 10px; background: var(--mb-card); box-shadow: 0 4px 16px rgb(0 0 0 / 0.12); }\n.mb-shell .mb-tags[hidden] { display: none; }\n.mb-shell .mb-tags li { padding: 6px 10px; border-radius: 8px; cursor: pointer; font-size: 13.5px; color: var(--mb-ink); }\n.mb-shell .mb-tags li small { color: var(--mb-muted); margin-inline-start: 6px; }\n.mb-shell .mb-tags li[aria-selected=\"true\"] { background: var(--mb-soft); outline: 2px solid var(--mb-focus); outline-offset: -2px; }\n.mb-shell .mb-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }\n.mb-shell .mb-chips .mb-btn { min-height: 30px; padding: 3px 12px; font-size: 13px; border-radius: 999px; }\n.mb-shell .mb-starters { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 10px; }\n";
/** Every style the screen injects, in one string: for an app whose page takes no <style> (a Content-Security-Policy),
 *  to write into its own stylesheet at build time and mount with injectStyles: false. */
export declare function mindbotUIStyles(): string;
export declare function mountMindBotUI(options: MindBotUIOptions): MindBotUI;
