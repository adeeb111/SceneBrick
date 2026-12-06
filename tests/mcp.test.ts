import { describe, it, expect } from 'vitest';
import { fieldsOf, valuesOf, splitCommand, joinCommand, partBlob } from '../src/core/mcp';

describe('AI tools (MCP)', () => {
  it('turns a tool input into fields', () => {
    const f = fieldsOf({ type: 'object', required: ['prompt'], properties: {
      prompt: { type: 'string', description: 'What to draw' }, image_size: { type: ['integer', 'null'], default: 512 },
      style: { enum: ['flat', 'sketch'] }, hd: { type: 'boolean' }, extra: { type: 'object' },
    } });
    expect(f.map(x => [x.key, x.kind, x.required])).toEqual([['prompt', 'text', true], ['image_size', 'number', false], ['style', 'choice', false], ['hd', 'bool', false], ['extra', 'json', false]]);
    expect(f[1].label).toBe('Image size');
    expect(fieldsOf(null)).toEqual([]);
    expect(fieldsOf({ properties: 'nonsense' })).toEqual([]);
  });

  it('reads the form back, leaving empty optional fields out', () => {
    const f = fieldsOf({ required: ['prompt'], properties: { prompt: { type: 'string' }, n: { type: 'number' }, hd: { type: 'boolean' }, o: { type: 'object' } } });
    const form: Record<string, string | boolean> = { prompt: ' a cat ', n: '', hd: true, o: '{"a":1}' };
    const read = (o: Record<string, string | boolean>) => (k: string) => o[k];
    expect(valuesOf(f, read(form))).toEqual({ args: { prompt: ' a cat ', hd: true, o: { a: 1 } } });
    expect(valuesOf(f, read({ ...form, prompt: '  ' }))).toEqual({ error: 'Prompt is needed.' });
    expect(valuesOf(f, read({ ...form, n: 'ten' }))).toEqual({ error: 'N must be a number.' });
    expect(valuesOf(f, read({ ...form, o: '{' }))).toEqual({ error: 'O must be JSON.' });
  });

  it('splits a command line as the command prompt does, and joins it back', () => {
    expect(splitCommand('"C:\\My Tools\\pics.exe" --stdio  --name "a b" ""')).toEqual(['C:\\My Tools\\pics.exe', '--stdio', '--name', 'a b', '']);
    expect(splitCommand('npx -y maker')).toEqual(['npx', '-y', 'maker']);
    expect(splitCommand('   ')).toEqual([]);
    const words = ['C:\\My Tools\\pics.exe', '--stdio', 'a b', ''];
    expect(splitCommand(joinCommand(words))).toEqual(words);
  });

  it('makes a sent picture placeable, and nothing from broken data', () => {
    expect(partBlob({ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' })?.type).toBe('image/png');
    expect(partBlob({ type: 'image', data: '%%%' })).toBeNull();
    expect(partBlob({ type: 'text', text: 'hi' })).toBeNull();
  });
});
