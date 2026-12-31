// Every call to the Rust side goes through here, so the names live in one place.
import type { McpTool, McpPart } from './core/mcp';
import { invoke } from '@tauri-apps/api/core';

export interface Settings {
  root: string; active: string; steps: boolean; autoclean_days: number; hotkey: string; desk_hotkey?: string; draw_hotkey?: string; job: string;
  default_mode: 'creative' | 'evidence'; scatter: boolean; cloud_ok: boolean; theme: 'system' | 'light' | 'dark'; accent: string; ocr_lang: string; recipes: unknown[] | null; looks?: unknown[] | null; batch?: unknown[] | null; open_with?: 'view' | 'edit'; note_after_save?: boolean; replace_ok?: boolean; prtsc_asked?: boolean; keep_warm: boolean; autostart: boolean;
  mcp_hide?: boolean; mcp_words?: string; mcp_client?: boolean; mcp_servers?: McpServer[];
}
/** A tool program added in Settings (MCP): what to start, and with what. */
export interface McpServer { name: string; command: string; args: string[] }
export interface PrintScreen { windows: boolean; taken: boolean; waiting?: boolean; by_hand?: boolean }
export interface Item {
  file: string; label: string; num: number; renamed: boolean; created: number; sha256: string; w: number; h: number;
  caption: string; cursor: [number, number] | null; text?: string | null; protected?: boolean; missing?: boolean; made?: boolean; edited?: boolean; kept?: boolean; shot?: ShotInfo | null; }
/** Where a capture came from. None for a picture brought in from elsewhere. */
export interface ShotInfo { taken: number; app: string; version: string; scale: number; how: string }
export interface Meta { next: number; evidence: boolean; /** shared with AI apps */ ai?: boolean; created: number; /** new pictures go first */ newest?: boolean; items: Item[]; /** pictures taken out of the folder by hand since the last look */ gone?: string[] }
export interface CollectionInfo { name: string; count: number; bytes: number; evidence: boolean; ai?: boolean; created: number }
/** What AI apps may do: nothing, look and draft, or add pictures too (each with a yes). */
export type AiMode = 'off' | 'look' | 'add';
/** One thing an AI app did: when, who, with which tool, on which pictures, and how it ended. */
export interface AiUse { at: number; who: string; tool: string; collection: string | null; files: string[]; outcome: string }
export interface LibInfo { root: string; cloud: boolean; cloud_ok: boolean; active: string; collections: CollectionInfo[]; recycled: number; bytes: number }
export interface Recycled { id: string; collection: string; item: Item; deleted: number; evidence?: boolean }
export interface WinRect { x: number; y: number; w: number; h: number; title: string; app: string }
export interface FrameInfo {
  /** Which capture this is; said back with ready, cancel and finish. */
  gen: number;
  index: number; x: number; y: number; w: number; h: number; scale: number; primary: boolean; windows: WinRect[];
  cursor: [number, number] | null; /** false: the mouse was on the button that started this, so it points at nothing */ pointing?: boolean; mode: 'region' | 'window' | 'screen'; steps: boolean; ocr_lang: string; words?: string; last: [number, number, number, number] | null;
  /** When the key was pressed and when the pictures were taken (ms since 1970), for the speed figures in Settings. */
  pressed?: number; grabbed?: number;
}
/** A press on the freeze screen before the overlay showed, in picture pixels; `up` once let go. */
export interface Press { m: number; x: number; y: number; up: [number, number] | null }

/** A pin: `text` is all of it for its own page, its first line (or the window's name) in Desk's list. */
export interface PinInfo { id: number; kind: 'picture' | 'text' | 'live'; text: string; through: boolean; group: boolean }

/** Something an AI app points at, in the pixels of its monitor. `from` and `text` are untrusted. */
export interface LiveGuide { id: number; from: string; monitor: number; kind: 'pointer' | 'region' | 'arrow' | 'text' | 'step' | 'spotlight'; x: number; y: number; w: number; h: number; text: string; n: number; until: number }
/** Live Draw's state, the same in all its windows (livedraw.rs says what each is). */
export interface LiveView {
  person: boolean; draw: boolean; tool: string; color: string; ink: number; spot: boolean; board: boolean; width: number; spot_r: number; frozen: number; lens: boolean; zoom: number;
  num: number; timer_end: number; timer_on: number; guides: LiveGuide[];
}
export type LiveChange = Partial<{ tool: string; draw: boolean; color: string; ink: number; spot: boolean; board: boolean; width: number; spot_r: number; freeze: boolean; lens: boolean; zoom: number; num: number; timer: number }>;

const bytes = (v: unknown) => new Uint8Array(v as ArrayBuffer);

/* what the person typed and is on its way to the disk: Studio waits for it before it closes */
const writing = new Set<Promise<unknown>>();
function kept<T>(p: Promise<T>): Promise<T> { writing.add(p); const off = () => writing.delete(p); p.then(off, off); return p; }
/** Resolves once every such write is done, failed or not; three seconds at most. */
export async function written(): Promise<void> {
  const end = Date.now() + 3000;
  while (writing.size && Date.now() < end) await Promise.race([Promise.allSettled([...writing]), new Promise(r => setTimeout(r, end - Date.now()))]);
}

export const api = {
  settings: () => invoke<Settings>('get_settings'),
  setSettings: (settings: Settings) => kept(invoke<void>('set_settings', { settings })),
  info: () => invoke<LibInfo>('lib_info'),
  items: async (collection: string) => {
    const m = await invoke<Meta>('lib_items', { collection });
    if (m.gone?.length) toast(`Not in the folder of ${collection} any more: ${m.gone.slice(0, 4).join(', ')}${m.gone.length > 4 ? ` and ${m.gone.length - 4} more` : ''}`, true);
    return m;
  },
  read: async (collection: string, file: string, thumb = false) => bytes(await invoke('lib_read', { collection, file, thumb })),
  newCollection: (name: string, evidence: boolean) => invoke<string>('lib_new_collection', { name, evidence }),
  setActive: (name: string) => invoke<void>('lib_set_active', { name }),
  setEvidence: (collection: string, evidence: boolean) => invoke<void>('lib_set_evidence', { collection, evidence }),
  setAi: (collection: string, on: boolean) => invoke<void>('lib_set_ai', { collection, on }),
  drafts: (collection: string) => invoke<[string, string][]>('lib_drafts', { collection }),
  draftDone: (collection: string, id: string) => invoke<void>('lib_draft_done', { collection, id }),
  aiLog: () => invoke<AiUse[]>('ai_log'),
  aiMode: () => invoke<AiMode>('ai_mode'),
  setAiMode: (mode: AiMode) => invoke<AiMode>('ai_set_mode', { mode }),
  rename: (collection: string, file: string, label: string) => invoke<Item>('lib_rename', { collection, file, label }),
  caption: (collection: string, file: string, caption: string) => kept(invoke<void>('lib_caption', { collection, file, caption })),
  /** Keeps the text read from pictures; `sha` is the picture it was read from. Answers with the files it was kept for. */
  setTexts: (collection: string, texts: { file: string; sha: string; text: string }[]) => invoke<string[]>('lib_set_texts', { collection, texts }),
  systemFont: (name: string) => invoke<ArrayBuffer>('system_font', { name }).then(b => new Uint8Array(b)),
  editsBase: (collection: string, sha: string, png: Uint8Array) => invoke<void>('lib_edits_base', png, { headers: { 'x-collection': encodeURIComponent(collection), 'x-sha': sha } }),
  editsWrite: (collection: string, sha: string, json: string) => invoke<void>('lib_edits_write', { collection, sha, json }),
  editsRead: (collection: string, sha: string) => invoke<string | null>('lib_edits_read', { collection, sha }),
  editsPng: (collection: string, sha: string) => invoke<ArrayBuffer>('lib_edits_png', { collection, sha }).then(b => new Uint8Array(b)),
  verify: (collection: string) => invoke<{ checked: number; changed: string[]; missing: string[]; unrecorded: string[]; deleted?: string[]; broken_at: number; unreadable: number; lines: number; fingerprint: string }>('lib_verify', { collection }),
  history: (collection: string) => invoke<{ at: number; action: string; file: string; sha256: string; before: string }[]>('lib_history', { collection }),
  stitch: (collection: string, files: string[]) => invoke<Item>('lib_stitch', { collection, files }),
  scrollDone: (keep: boolean) => invoke<string>('scroll_done', { keep }),
  recoveryWrite: (key: string, json: string) => invoke<void>('recovery_write', { key, json }),
  recoveryList: () => invoke<[string, number][]>('recovery_list'),
  recoveryRead: (key: string) => invoke<string>('recovery_read', { key }),
  /** Opens work put aside by recoveryList; returns the page it belongs to. */
  recoveryTake: (key: string) => invoke<string>('recovery_take', { key }),
  recoveryClear: (key: string) => invoke<void>('recovery_clear', { key }),
  setAutostart: (on: boolean) => invoke<void>('set_autostart', { on }),
  openInPdfbrick: (pdf: Uint8Array) => invoke<void>('open_in_pdfbrick', pdf),
  openDefaultApps: () => invoke<void>('open_default_apps'),
  writeStartFile: (path: string, bytes: Uint8Array) => invoke<string>('write_start_file', bytes, { headers: { 'x-path': encodeURIComponent(path) } }),
  reorder: (collection: string, files: string[], /** a chosen order: whether new pictures go first from now on */ newest?: boolean) => invoke<void>('lib_reorder', { collection, files, newest }),
  /** `was`: the SHA-256 it had when opened; a file changed since is refused with "changed outside".
   *  `keep`: the picture as it was goes into the Recycle bin. */
  replace: (collection: string, file: string, png: Uint8Array, was = '', keep = false) =>
    invoke<Item>('lib_replace', png, { headers: { 'x-collection': encodeURIComponent(collection), 'x-file': encodeURIComponent(file), 'x-was': was, ...(keep ? { 'x-keep': '1' } : {}) } }),
  saveNamed: (collection: string, label: string, png: Uint8Array, created = 0) => invoke<Item>('lib_save_named', png, { headers: { 'x-collection': encodeURIComponent(collection), 'x-label': encodeURIComponent(label), 'x-created': String(created) } }),
  /** `fresh`: a first save, which never lands on anything there: 'ask' refuses a taken name, 'next' takes the next free one. Returns the name used. */
  sceneWrite: (collection: string, label: string, json: string, fresh?: 'ask' | 'next') => kept(invoke<string>('lib_scene_write', { collection, label, json, new: fresh ?? null })),
  sceneRead: (collection: string, label: string) => invoke<string | null>('lib_scene_read', { collection, label }),
  remove: (collection: string, files: string[]) => invoke<void>('lib_delete', { collection, files }),
  recycle: () => invoke<Recycled[]>('lib_recycle'),
  recycleRead: async (id: string) => bytes(await invoke('lib_recycle_read', { id })),
  restore: (id: string) => invoke<void>('lib_restore', { id }),
  purge: (ids: string[], all = false) => invoke<void>('lib_purge', { ids, all }),
  openFolder: (collection?: string) => invoke<void>('lib_open_folder', { collection: collection ?? null }),
  setRoot: (path: string) => invoke<void>('lib_set_root', { path }),
  captureInfo: (m: number) => invoke<FrameInfo>('capture_info', { m }),
  captureFrame: async (m: number) => bytes(await invoke('capture_frame', { m })),
  captureReady: (m: number, gen: number) => invoke<Press | null>('capture_ready', { m, gen }),
  captureArmed: (m: number) => invoke<boolean>('capture_armed', { m }),
  captureCancel: (gen?: number) => invoke<void>('capture_cancel', { gen: gen ?? null }),
  /** The picture without the marks that can still be moved, and those marks: kept beside what that capture saved. */
  captureMarks: (gen: number, marks: unknown, px: ImageData) => {
    const j = new TextEncoder().encode(JSON.stringify({ v: 1, marks })), b = new Uint8Array(12 + j.length + px.data.length), d = new DataView(b.buffer);
    d.setUint32(0, j.length, true); d.setUint32(4, px.width, true); d.setUint32(8, px.height, true); b.set(j, 12); b.set(px.data, 12 + j.length);
    return invoke<void>('capture_marks', b, { headers: { 'x-gen': String(gen) } });
  },
  captureFinish: (png: Uint8Array, h: Record<string, string>) => invoke<string>('capture_finish', png, { headers: h }),
  move: (collection: string, to: string, files: string[]) => invoke<number>('lib_move', { collection, to, files }),
  renameCollection: (name: string, to: string) => invoke<string>('lib_rename_collection', { name, to }),
  deleteCollection: (name: string) => invoke<void>('lib_delete_collection', { name }),
  /* the last "ss6 saved" note goes first, and is off the screen when it is grabbed: else it was in the next picture */
  captureStart: async (mode: string, delay = 0) => {
    if (document.querySelector('.toast')) {
      document.querySelectorAll('.toast').forEach(t => t.remove());
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50))));
    }
    return invoke<void>('capture_start', { mode, delay });
  },
  pinImage: async (id: number) => bytes(await invoke('pin_image', { id })),
  pinClose: (id: number) => invoke<void>('pin_close', { id }),
  pinInfo: (id: number) => invoke<PinInfo>('pin_info', { id }),
  pinSet: (id: number, o: { through?: boolean; group?: boolean }) => invoke<void>('pin_set', { id, through: o.through ?? null, group: o.group ?? null }),
  pinsList: () => invoke<PinInfo[]>('pins_list'),
  copyText: (text: string, html?: string) => invoke<void>('copy_text', { text, html }),
  pastePicture: async () => bytes(await invoke('paste_picture')),
  pinText: (text: string) => invoke<void>('pin_text', { text }),
  pinClipboard: () => invoke<void>('pin_clipboard'),
  deskOpen: () => invoke<void>('desk_open'),
  deskClose: () => invoke<void>('desk_close'),
  liveOpen: () => invoke<void>('livedraw_open'),
  liveReady: (m: number) => invoke<{ screen: { m: number; w: number; h: number } | null; view: LiveView }>('livedraw_ready', { m }),
  liveStill: async (m: number) => bytes(await invoke('livedraw_still', { m })),
  liveSet: (change: LiveChange) => invoke<void>('livedraw_set', { change }),
  /** Undo has a step of this monitor to take back. */
  liveDid: (m: number) => invoke<void>('livedraw_did', { m }),
  liveAct: (what: 'undo' | 'clear' | 'capture' | 'close') => invoke<void>('livedraw_act', { what }),
  barReady: () => invoke<{ view: LiveView }>('livebar_ready'),
  barFit: (w: number, h: number) => invoke<void>('livebar_fit', { w, h }),
  barDrag: (step: 'start' | 'move' | 'end') => invoke<void>('livebar_drag', { step }),
  liveFromClose: () => invoke<void>('livefrom_close'),
  /** Opens a web address in the person's browser. */
  openLink: (url: string) => invoke<void>('open_link', { url }),
  pinBytes: (png: Uint8Array) => invoke<void>('pin_bytes', png),
  copy: (png: Uint8Array) => invoke<void>('copy_bytes', png),
  quit: () => invoke<void>('quit_app'),
  /** The answer to 'closing': close the window now, or (false) the person is being asked. */
  studioClose: (now: boolean) => invoke<void>('studio_close', { now }),
  repeatLast: () => invoke<void>('repeat_last'),
  setSteps: (on: boolean) => invoke<void>('set_steps', { on }),
  openStudio: (route?: string) => invoke<void>('open_studio', { route: route ?? null }),
  startFiles: () => invoke<string[]>('start_files'),
  /** The pictures in the same folder as one opened from Windows, in name order, for stepping with the arrow keys. */
  startSiblings: (path: string) => invoke<string[]>('start_siblings', { path }),
  batchTake: () => invoke<string[]>('batch_take'),
  noteTake: () => invoke<{ text: string; collection: string; file: string; secs?: number } | null>('note_take'),
  noteAct: (action: 'edit' | 'show' | 'close', collection: string, file: string) => invoke<void>('note_act', { action, collection, file }),
  /** Starts a drag of pictures out of the app (Windows takes the mouse from here). */
  dragItems: (collection: string, files: string[]) => invoke<void>('drag_items', { collection, files }),
  dragFile: (path: string) => invoke<void>('drag_file', { path }),
  viewTake: () => invoke<[string, number] | null>('view_take'),
  viewRead: async (path: string) => bytes(await invoke('view_read', { path })),
  viewEdit: (path: string) => invoke<void>('view_edit', { path }),
  viewTrash: (path: string) => invoke<void>('view_trash', { path }),
  /** Writes one Batch result into a folder picked with pick('output'); never over a file. Returns the name used. */
  batchWrite: (dir: string, name: string, bytes: Uint8Array) => invoke<string>('batch_write', bytes, { headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(name) } }),
  /** Shows the file saved last in its folder. */
  showSaved: () => invoke<void>('show_saved'),
  saveFile: (bytes: Uint8Array, name: string) => invoke<string>('save_file', bytes, { headers: { 'x-name': encodeURIComponent(name) } }),
  readAudio: async (path: string) => bytes(await invoke('read_audio', { path })),
  /** An Open dialog run by SceneBrick itself: only files picked here (or opened with Windows) can be read. */
  pick: (kind: 'picture' | 'drawing' | 'project' | 'audio' | 'folder' | 'pictures-folder' | 'output', multiple = false) => invoke<string[]>('pick', { kind, multiple }),
  takeNotices: () => invoke<string[]>('take_notices'),
  /** An AI app's diagram for Draw (empty when there is none). */
  diagramTake: () => invoke<string>('diagram_take'),
  /** What an AI app runs to use SceneBrick. */
  mcpCommand: () => invoke<string>('mcp_command'),
  /** Every tool of the programs added in Settings; a program that could not be asked is in errors. */
  mcpTools: () => invoke<{ tools: McpTool[]; errors: string[] }>('mcp_tools'),
  mcpCall: (server: string, tool: string, args: Record<string, unknown>) => invoke<McpPart[]>('mcp_call', { server, tool, args }),
  mcpSetServers: (servers: McpServer[]) => invoke<void>('mcp_set_servers', { servers }),
  /** Whether Windows' own capture tool has Print Screen, and whether SceneBrick took it (and can give it back). */
  /** The keys that take a capture now (the chosen one can be taken by another app). */
  captureKeys: () => invoke<string[]>('capture_keys'),
  printScreen: () => invoke<PrintScreen>('printscreen_state'),
  printScreenTake: () => invoke<PrintScreen>('printscreen_take'),
  printScreenGiveBack: () => invoke<PrintScreen>('printscreen_give_back'),
  share: (collection: string, files: string[]) => invoke<void>('share_items', { collection, files }),
  importFiles: (collection: string, paths: string[]) => invoke<Item[]>('lib_import', { collection, paths }),
  importBytes: (collection: string, name: string, data: Uint8Array) => invoke<Item>('lib_import_bytes', data, { headers: { 'x-collection': encodeURIComponent(collection), 'x-name': encodeURIComponent(name) } }),
  /* Linux: ffmpeg records, as the web view there can't ask for the screen (record.rs) */
  recScreens: () => invoke<{ m: number; name: string; w: number; h: number; primary: boolean }[]>('rec_screens'),
  recWindows: (m: number) => invoke<[number, number, number, number][]>('rec_windows', { m }),
  recStill: async (m: number) => bytes(await invoke('rec_still', { m })),
  recStart: (m: number, b: { x: number; y: number; w: number; h: number }, fps: number) => invoke<void>('rec_start', { m, ...b, fps }),
  recPause: () => invoke<void>('rec_pause'),
  recResume: () => invoke<void>('rec_resume'),
  recLook: () => invoke<number>('rec_look'),
  recStop: () => invoke<void>('rec_stop'),
  clipBegin: (ext: string) => invoke<void>('clip_begin', { ext }),
  clipAppend: (bytes: Uint8Array) => invoke<void>('clip_append', bytes),
  clipFinish: (name: string) => invoke<{ path: string; kept: boolean }>('clip_finish', { name }),
  clipAbort: () => invoke<void>('clip_abort'),
  readStartFile: async (path: string) => bytes(await invoke('read_start_file', { path })),
};

/** `act`: one button on the message, such as Undo. */
export function toast(text: string, bad = false, act?: { label: string; run: () => void }): void {
  if (!text) return;
  /* a progress line (.keep) stays while ordinary messages come and go */
  document.querySelectorAll('.toast:not(.keep)').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = `toast${bad ? ' bad' : ''}`;
  /* read out by screen readers: errors at once, the rest when they are free */
  t.setAttribute('role', bad ? 'alert' : 'status');
  t.textContent = text;
  if (act) {
    const b = document.createElement('button');
    b.textContent = act.label;
    b.addEventListener('click', () => { t.remove(); act.run(); });
    t.append(b);
  }
  document.body.append(t);
  /* a long message needs longer to read; one that says something is going on ("Reading…") waits for the next */
  setTimeout(() => t.remove(), text.endsWith('…') ? 20000 : act ? 8000 : text.length > 60 ? 6000 : 2600);
}

export function errText(e: unknown): string {
  const t = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
  return /ImageBitmap|source image could not be decoded/i.test(t) ? 'That file is damaged or not a picture.' : t;
}
