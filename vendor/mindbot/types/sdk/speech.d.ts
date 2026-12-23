import type { OfflineSpeechRecognizer, VoiceMediaStream } from './voice.js';
/** English, small. Its contents are known: a file that is not exactly this one is refused. */
export declare const ENGLISH: {
    readonly url: 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz';
    readonly bytes: 41184862;
    readonly sha256: 'f0b24bb92a48ca575b6a96500d6b543f0f079c573dfe85bbe16001fc0404e1d8';
};
export interface PackInfo {
    url: string;
    bytes: number;
    sha256: string;
}
/** The voice pack on this device. */
export declare class VoicePack {
    readonly info: PackInfo;
    private o;
    constructor(info?: PackInfo, o?: {
        caches?: Pick<CacheStorage, 'open' | 'delete'>;
        fetch?: typeof fetch;
        store?: string;
    });
    private get caches();
    private get store();
    private get at();
    have(): Promise<boolean>;
    blob(): Promise<Blob | null>;
    /** Keeps a pack, once it is the one expected. */
    keep(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
    get(o?: {
        signal?: AbortSignal;
        progress?(share: number): void;
    }): Promise<void>;
    remove(): Promise<void>;
}
export interface SpeechOptions {
    /** where the worker's file is served from */
    worker: string | URL;
    pack: VoicePack;
    /** the person has finished: they were quiet after saying something */
    onPause?(text: string): void;
    /** milliseconds without use before its memory is given back (two minutes) */
    restAfter?: number;
    /** fetch the voice pack on the first use when it is not here (default true); false: the app fetches it itself */
    fetchPack?: boolean;
    /** how much of the voice pack has arrived, 0 to 1, while the first use fetches it */
    onPack?(share: number): void;
}
/** The recognizer. `sound` hands it samples directly (a file, a test); with a microphone it is not needed. */
export declare function offlineRecognizer(o: SpeechOptions): OfflineSpeechRecognizer & {
    close(): void;
};
/** Reads an answer aloud with a voice installed on this device; false when there is none (a voice that needs the internet is never used). */
export declare function readAloud(text: string, lang?: string): boolean;
export declare function hush(): void;
export type { VoiceMediaStream };
