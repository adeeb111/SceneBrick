/**
 * Executes a CPU-intensive capability handler on a real OS Worker thread (F28).
 * - Keeps the main AppDoor event loop completely responsive during synchronous CPU work.
 * - Supports immediate hard termination via worker.terminate() on AbortSignal cancellation or timeout.
 */
export declare function runAdapterInWorker(workerModulePath: any, inputs: any, runtime: any, options?: {}): Promise<any>;
