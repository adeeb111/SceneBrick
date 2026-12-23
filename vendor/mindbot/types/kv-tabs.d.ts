type Heard = [string, (forget: boolean) => void][];
export declare function listen(name: string, heard: Heard): BroadcastChannel | null;
export declare function tell(name: string, heard: Heard, key: string, forget: boolean): void;
export {};
