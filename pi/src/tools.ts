// What the engine can do, written so that a brain can choose: each tool with its input as a JSON schema.
import { FPS, FULL, LEAST, MOST } from './film';
import { languages } from './read';

const path = (what: string) => ({ type: 'string', description: `${what} A full path, beginning with /.` });
const size = { width: { type: 'integer', minimum: 64, maximum: 1920, description: 'The film\'s width. Give both or neither; without them it is as large as the first picture, 720 x 1280 at most.' }, height: { type: 'integer', minimum: 64, maximum: 1920 } };
const fit = { type: 'string', enum: ['whole', 'fill'], description: 'whole: all of every picture is seen, with black beside it where the shape differs (this is the default). fill: the film is filled and the edges are cut.' };
const pics = { description: 'A picture, or a list of up to 100 (PNG, JPEG, WebP). Full paths.', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 }] };
const tool = (name: string, description: string, required: string[], properties: Record<string, unknown>, changes: string) => ({ name, description, input: { type: 'object', additionalProperties: false, required: ['do', ...required], properties: { do: { const: name }, ...properties } }, changes, offline: true, cancellable: true });

export const tools = () => {
  const langs = { type: 'array', items: { type: 'string', enum: languages() }, minItems: 1, maxItems: 3, description: 'The languages in the picture. English (eng) without it. Each one more takes longer.' };
  return [
    tool('clip', `Makes one MP4 of ${LEAST} to ${MOST} seconds from pictures and a sound file. It plays on any phone.`, ['pictures', 'out'], {
      pictures: { description: `A folder (its pictures in the order of their names), a list of paths, or a list of { file, ms } where ms is when each picture came. All PNG, all JPEG or all WebP.`, anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1 }, { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, required: ['file', 'ms'], properties: { file: { type: 'string' }, ms: { type: 'number', minimum: 0 } } } }] },
      fps: { type: 'number', minimum: 1, maximum: FPS, description: `Pictures a second, ${FPS} without it. Not together with ms.` },
      sound: path('A WAV file. Without it the film is silent.'),
      seconds: { type: 'number', minimum: LEAST, maximum: MOST, description: 'How long it is to be. Without it, as long as the pictures; fewer than 5 seconds of pictures end with the last one standing.' },
      ...size, fit, out: path('Where the MP4 goes.') }, 'writes the file out'),
    tool('story', `Joins clips and pictures into one short film with sound, ${FULL} seconds at most.`, ['items', 'out'], {
      items: { type: 'array', minItems: 1, maxItems: 30, description: 'In order. A path, or more about it.', items: { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: false, required: ['file'], properties: {
        file: path('A clip (MP4) or a picture (PNG, JPEG, WebP).'),
        seconds: { type: 'number', description: 'How long it is seen. A picture: 1 to 20, 3 without it. A clip: all of it without it.' },
        from: { type: 'number', minimum: 0, description: 'Clips: the second it begins at.' },
        volume: { type: 'number', minimum: 0, maximum: 2, description: 'Clips: how loud its own sound is. 1 as it is, 0 silent.' },
        zoom: { type: 'string', enum: ['in', 'out', 'none'], description: 'Pictures: slowly in (without it), slowly out, or standing still.' },
        at: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'Pictures: the part to move in on, x, y, width, height in its own pixels. find_text gives such places.' } } }] } },
      sound: { description: 'Music or a voice under all of it: a WAV file, or { file, volume, loop }. The clips keep their own sound.', anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: false, required: ['file'], properties: { file: { type: 'string' }, volume: { type: 'number', minimum: 0, maximum: 2 }, loop: { type: 'boolean' } } }] },
      fade: { type: 'boolean', description: 'A short fade through black between items. On without it.' },
      ...size, fit, out: path('Where the MP4 goes.') }, 'writes the file out'),
    tool('draw', 'Draws a diagram from boxes and links, or from a Mermaid flowchart. It places everything itself.', [], {
      boxes: { type: 'array', minItems: 1, maxItems: 100, description: 'Words, or more about each box.', items: { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: false, required: ['text'], properties: { id: { type: 'string', description: 'What links call it. Without it, its text.' }, text: { type: 'string' }, icon: { type: 'string', description: 'A picture in place of the box, like router, wifi, laptop, server, cloud. A wrong one is answered with all of them.' }, shape: { type: 'string', enum: ['box', 'circle', 'diamond', 'slant', 'cloud', 'server', 'router', 'switch', 'stamp'] }, color: { type: 'string', description: '#1F5FD6' }, fill: { type: 'string', description: '#FFFFFF' } } }] } },
      links: { type: 'array', maxItems: 300, items: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' }, text: { type: 'string' }, dash: { type: 'boolean' }, arrow: { type: 'string', enum: ['to', 'both', ''] }, color: { type: 'string' } } } },
      mermaid: { type: 'string', description: 'Instead of boxes: a flowchart, like flowchart LR; A[Phone] --> B[Router]' },
      page: { type: 'object', description: 'Instead of boxes: a whole SceneBrick drawing, with pen strokes and notes.' },
      direction: { type: 'string', enum: ['LR', 'TD', 'RL', 'BT'], description: 'LR: left to right (without it). TD: from the top down.' },
      theme: { type: 'string', enum: ['light', 'dark'] }, paper: { type: 'string', description: 'The ground: a colour, or none for see-through.' }, font: { type: 'string' },
      width: { type: 'integer', minimum: 64, maximum: 4000, description: '720 without it.' }, height: { type: 'integer', minimum: 64, maximum: 8000, description: 'As high as the drawing needs without it.' },
      out: path('Where it goes, ending in .png or .svg. Without it the SVG is in the answer.') }, 'writes the file out, if one is given'),
    tool('read_text', 'Reads the text in pictures: line by line, with the place of each.', ['pictures'], { pictures: pics, languages: langs, words: { type: 'boolean', description: 'Also the place of every single word.' } }, 'nothing'),
    tool('find_text', 'Finds words inside pictures and says where they stand. Nearly right counts too: exact says which.', ['pictures', 'find'], { pictures: pics, find: { type: 'string', description: 'The words, as they stand next to each other.' }, most: { type: 'integer', minimum: 1, maximum: 500, description: 'Places for each picture at most, 50 without it.' }, languages: langs }, 'nothing'),
  ];
};
