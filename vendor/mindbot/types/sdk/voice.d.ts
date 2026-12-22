import { RuntimePermissionGuard } from './permissions.js';
export type VoiceState = 'idle' | 'requesting' | 'listening' | 'transcribing' | 'cancelled' | 'error';
export interface VoiceTrack {
    stop(): void;
}
export interface VoiceMediaStream {
    getTracks(): VoiceTrack[];
}
export interface OfflineRecognitionSession {
    /** Finalize capture and return the final offline transcript. */
    stop(): Promise<string>;
    /** Abort capture immediately without producing a final transcript. */
    cancel(): void;
}
export interface OfflineSpeechRecognizer {
    readonly name: string;
    /** Starts an offline recognition session over the granted microphone stream. */
    start(input: {
        stream: VoiceMediaStream | null;
        signal: AbortSignal;
        onPartial?: (text: string) => void;
    }): Promise<OfflineRecognitionSession>;
}
export interface VoiceSnapshot {
    state: VoiceState;
    partial: string;
    transcript: string;
    error: string | null;
    activeTracks: number;
}
export interface OfflineVoiceOptions {
    permissions: RuntimePermissionGuard;
    /** Optional custom microphone acquirer (defaults to navigator.mediaDevices.getUserMedia). */
    acquireMicrophone?: (signal: AbortSignal) => Promise<VoiceMediaStream | null>;
    /** Pluggable offline STT recognizer (local WASM/Whisper/Vosk adapter or offline Web Speech). */
    recognizer?: OfflineSpeechRecognizer;
    onStateChange?: (snapshot: VoiceSnapshot) => void;
    onPartial?: (text: string) => void;
    onTranscript?: (text: string) => void;
}
/** The browser's own speech recognition, only where it can be held to this device (`processLocally`): a browser may
 *  otherwise send the sound to a server. Null where it can't, so the app supplies a local recognizer or voice stays off. */
export declare function createBrowserOfflineRecognizer(lang?: string): OfflineSpeechRecognizer | null;
/** Manages the complete offline voice recording, transcription, cancellation, and mic teardown lifecycle. */
export declare class OfflineVoiceController {
    private state;
    private partial;
    private transcript;
    private error;
    private stream;
    private session;
    private abortController;
    private unsubPermissions;
    private readonly options;
    constructor(options: OfflineVoiceOptions);
    snapshot(): VoiceSnapshot;
    isActive(): boolean;
    private emit;
    private releaseStream;
    /** Starts listening after checking Voice runtime permission. Keeps microphone active until stop() or cancel(). */
    start(): Promise<VoiceSnapshot>;
    /** Stops recording, finishes offline transcription, tears down microphone tracks, and returns the transcript. */
    stop(): Promise<string>;
    /** Cancels recording or transcription immediately and stops all microphone tracks. */
    cancel(reason?: string): void;
    destroy(): void;
}
