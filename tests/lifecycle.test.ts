/* @vitest-environment happy-dom */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../src/studio/studio', () => ({ guardLeave: () => undefined }));
const made: { recognize: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[] = [];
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
  it('reads a run of pictures with one worker, never uses more than two, and shuts them down when idle', async () => {
    vi.useFakeTimers();
    HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(4) }) })) as never;
    const { readWords, readScale, twoByTwo } = await import('../src/core/ocr');
    /* small text is read bigger, a very big picture not */
    expect([readScale(400, 300), readScale(1920, 1080), readScale(8000, 4000)]).toEqual([2, 2, 1]);
    const pic = Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
    await readWords(pic, 'eng');
    await readWords(pic, 'eng');
    expect(made.length).toBe(1);
    await Promise.all([1, 2, 3, 4, 5].map(() => readWords(pic, 'eng')));
    expect(made.length).toBe(2);
    expect(made.reduce((n, w) => n + w.recognize.mock.calls.length, 0)).toBe(7);
    expect(made[0].terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(16_000);
    for (const w of made) expect(w.terminate).toHaveBeenCalledTimes(1);
    /* the next job starts a fresh one */
    await readWords(pic, 'eng');
    expect(made.length).toBe(3);
    let now = 0, most = 0;
    expect(await twoByTwo([1, 2, 3, 4, 5], async x => { most = Math.max(most, ++now); await Promise.resolve(); now--; return x * 2; })).toEqual([2, 4, 6, 8, 10]);
    expect(most).toBe(2);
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
