// The hidden page behind an AI app's questions (`--mcp`, see mcp.rs): it takes one question at a time, works it out with
// the app's own engines, and answers. It can read only the pictures Rust handed over with that question.
import { invoke } from '@tauri-apps/api/core';
import { answer, type Ask } from './answers';

interface Job { id: number; kind: string; ask: Ask }

export async function agent(): Promise<void> {
  for (;;) {
    /* waits on the other side until there is a question (null: nothing yet) */
    const job = await invoke<Job | null>('agent_next');
    if (!job) continue;
    try {
      const { data, image } = await answer(job.kind, job.ask, async n => new Uint8Array(await invoke<ArrayBuffer>('agent_picture', { id: job.id, n })));
      await invoke('agent_done', { id: job.id, ok: true, data, image: image ? base64(image) : null });
    } catch (e) {
      await invoke('agent_done', { id: job.id, ok: false, data: { error: e instanceof Error ? e.message : String(e) }, image: null });
    }
  }
}

function base64(b: Uint8Array): string { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
