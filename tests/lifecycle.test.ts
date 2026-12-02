/* @vitest-environment happy-dom */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../src/studio/studio', () => ({ guardLeave: () => undefined }));
const made: { terminate: ReturnType<typeof vi.fn> }[] = [];
vi.mock('tesseract.js', () => ({
  createWorker: vi.fn(async () => {
    const w = { recognize: vi.fn(async () => ({ data: { blocks: [] } })), terminate: vi.fn(async () => undefined) };
    made.push(w);
    return w;
  }),
}));

describe('pages let go when they close', () => {
  it('runs each page tidy-up once, and one failing does not stop the rest', async () => {
    const { onClose, endSession } = await import('../src/studio/workspace');
    const ran: string[] = [];
    onClose(() => ran.push('edit'));
    onClose(() => { throw new Error('broken'); });
    onClose(() => ran.push('story'));
    endSession();
    endSession();
    expect(ran).toEqual(['edit', 'story']);
  });
});

describe('text reading', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('reads a run of pictures with one worker and shuts it down when idle', async () => {
    vi.useFakeTimers();
    const { readWords } = await import('../src/core/ocr');
    const pic = new Blob([new Uint8Array([1])]);
    await readWords(pic, 'eng');
    await readWords(pic, 'eng');
    await Promise.all([readWords(pic, 'eng'), readWords(pic, 'eng')]);
    expect(made.length).toBe(1);
    expect(made[0].terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(made[0].terminate).toHaveBeenCalledTimes(1);
    /* the next job starts a fresh one */
    await readWords(pic, 'eng');
    expect(made.length).toBe(2);
  });
});

describe('dialogs', () => {
  it('a page change cancels an open question, as Esc would', async () => {
    const { dialog, closeDialogs } = await import('../src/ui/dom');
    const answer = dialog('What do you do?', '', [['', 'Skip']]);
    expect(document.querySelectorAll('.dlg-back').length).toBe(1);
    closeDialogs();
    expect(await answer).toBeNull();
    expect(document.querySelectorAll('.dlg-back').length).toBe(0);
  });
});
