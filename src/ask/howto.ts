// How things are done in SceneBrick, in the words of its own buttons: Ask tells them, it never does them.
import { os } from '../core/os';

const inOrder = (id: string, title: string, words: string[]) => ({
  title,
  procedure: { id, version: 1, steps: words.map((_, i) => ({ id: `s${i + 1}`, tool: `${id}-${i + 1}`, authorization: 'none', pre: i ? [{ fact: `s${i}`, holds: true }] : [], effects: [{ fact: `s${i + 1}`, holds: true }] })) },
  labels: Object.fromEntries(words.map((w, i) => [`s${i + 1}`, w])),
});

export const HOWTO = [
  inOrder('capture', 'take a screenshot', [os('Press Print Screen (Ctrl+Shift+X works too)', 'Press Print Screen, or the key in Settings'), 'Drag a region or click a window', 'Copy, save, pin it, or send it to Edit']),
  inOrder('steps', 'record steps for a guide', ['On Home, choose Record steps', 'Do the task: every capture is a numbered step', 'Turn Steps off and choose Make the tutorial']),
  inOrder('pin', 'pin a screenshot', ['Take the screenshot', 'Choose Pin: it stays on top of other windows']),
  inOrder('read', 'copy text from a screenshot', ['Open the picture in Collect', 'Choose Copy text', 'For a whole collection, choose Read all']),
  inOrder('compare', 'compare two screenshots', ['In Collect, select the two pictures', 'Choose Compare', 'Confirm or correct each change']),
  inOrder('incident', 'report an incident', ['In Collect, select the pictures and choose Incident', 'Compare them and write what you saw', 'Choose Review and share, look over each picture, then Save package']),
  inOrder('check', 'check a package you were sent', ['In Collect, choose Incident', 'Choose Check a package and pick the file']),
  inOrder('evidence', 'keep screenshots as evidence', ['In Collect, choose More, then Make this Evidence', 'Capture as usual: originals never change', 'Choose Verify to check them, and keep the fingerprint somewhere else']),
  inOrder('seen', 'see whether an error happened before', ['In Collect, choose Seen before']),
  inOrder('export', 'export a collection', ['Open it in Collect', 'Choose Export and pick the format']),
  inOrder('batch', 'resize, convert or watermark many pictures', ['Open Batch', 'Add the pictures and choose the steps', 'Run it: the originals stay as they are']),
  inOrder('hide', 'black out private info in many screenshots', ['Open Automate', 'Run a recipe that blacks out private info']),
  inOrder('story', 'make a video from screenshots', ['Open Story', 'Add Pictures and set how each moves', 'Export the video']),
  inOrder('draw', 'draw a diagram', ['Open Draw', 'Add shapes and lines, or paste a Mermaid flowchart']),
  inOrder('ai', 'let an AI app use SceneBrick', ['Open Settings, Let AI apps use SceneBrick?', 'Tick the collections it may see', 'Copy the command shown there into the AI app']),
  inOrder('cleanup', 'clean up old screenshots', ['Open Settings, Clean up old captures?', 'Pick after how many days: they go to the Recycle bin first']),
];
