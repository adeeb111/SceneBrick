// The More panel of Edit, as markup: layers, selection, mask, adjustments, colour and marks.
import { icons } from '../ui/icons';
import { esc } from '../ui/dom';

export const BLENDS: GlobalCompositeOperation[] = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'luminosity'];
const BLEND_NAMES: Partial<Record<GlobalCompositeOperation, string>> = { 'source-over': 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten', 'color-dodge': 'Dodge', 'color-burn': 'Burn', difference: 'Difference', luminosity: 'Luminosity' };
interface L { id: number; name: string; visible: boolean; opacity: number; blend: GlobalCompositeOperation; mask: unknown; marks: unknown[] }

export function sideHtml(layers: L[], active: L): string {
  return `<h3>Layers</h3><div class="ed-layers">${[...layers].reverse().map(l => `<div class="ed-layer ${l === active ? 'on' : ''}" data-l="${l.id}">
        <button data-la="eye" title="Show or hide" aria-label="${l.visible ? 'Hide' : 'Show'} ${esc(l.name)}" aria-pressed="${l.visible}">${l.visible ? '●' : '○'}</button><span tabindex="0" role="button" aria-label="Use ${esc(l.name)}">${esc(l.name)}${l.mask ? ' · mask' : ''}${l.marks.length ? ` · ${l.marks.length} marks` : ''}</span></div>`).join('')}</div>
      <div class="row"><button class="btn" data-s="addlayer">${icons.plus} Layer</button><button class="btn" data-s="dup">Copy</button><button class="btn" data-s="dellayer" aria-label="Delete layer" title="Delete layer">${icons.trash}</button>
      <button class="btn" data-s="up" aria-label="Move layer up" title="Move layer up">↑</button><button class="btn" data-s="down" aria-label="Move layer down" title="Move layer down">↓</button></div>
      <label class="row">Opacity <input type="range" min="0" max="100" value="${Math.round(active.opacity * 100)}" data-s="opacity"></label>
      <label class="row">Blend <select data-s="blend">${BLENDS.map(b => `<option value="${b}" ${b === active.blend ? 'selected' : ''}>${BLEND_NAMES[b] ?? b}</option>`).join('')}</select></label>
      <h3>Selection</h3><div class="row">
        <button class="btn" data-s="all">All</button><button class="btn" data-s="none">None</button><button class="btn" data-s="invert">Invert</button>
        <button class="btn" data-s="feather">Feather</button><button class="btn" data-s="grow">Grow</button><button class="btn" data-s="shrink">Shrink</button></div>
      <div class="row"><button class="btn" data-s="cutout" title="Copy the selection to a new layer, with clear background">Cut out to layer</button>
        <button class="btn" data-s="copysel">Copy selection</button><button class="btn" data-s="savecut" title="Save the selection as a transparent PNG">Save as PNG</button></div>
      <h3>Mask</h3><div class="row">
        <button class="btn" data-s="maskfromsel" title="Hide everything outside the selection, without deleting it">From selection</button>
        <button class="btn" data-s="maskapply" title="Make the mask permanent">Apply</button><button class="btn" data-s="maskdrop">Remove</button></div>
      <h3>Change this layer for good</h3><div class="row">${[['bright', 'Brighter'], ['dark', 'Darker'], ['contrast', 'Contrast'], ['soft', 'Softer'], ['sat', 'Colour'], ['gray', 'Grey'], ['sepia', 'Sepia'], ['invert', 'Invert'], ['blur', 'Blur'], ['sharpen', 'Crisper']]
        .map(([k, l]) => `<button class="btn" data-adj="${k}">${l}</button>`).join('')}</div>
      <div class="row"><button class="btn" data-s="ai" title="Runs on this PC. The result is a new layer, marked as edited.">AI cut-out</button><button class="btn" data-s="nobg" title="For flat backgrounds: screenshots, logos, product shots">Remove plain background</button></div>
      <h3>Colour</h3><div class="row"><button class="btn" data-s="palette">Palette</button><span class="ed-pal row"></span></div>
      <div class="row" title="Contrast of your two colours, for readable text"><span class="ed-con"></span></div>
      <h3>Marks</h3><div class="row"><button class="btn" data-s="flatmarks" title="Turn this layer's marks into pixels">Burn in marks</button><button class="btn" data-s="clearmarks">Clear marks</button></div>`;
}
