// Pages whose checkpoint is still being built on dev-1.0. Each says what is coming, in a line or two.
import { icons } from '../ui/icons';

const WHAT: Record<string, [string, string, string]> = {
  story: [icons.story, 'Story', 'Scenes, timeline, motion paths, GIF and MP4.'],
  automate: [icons.automate, 'Automate', 'Recipes: capture, redact, resize, number, export.'],
};

export function soon(main: HTMLElement, page: string): void {
  const [ic, title, line] = WHAT[page] ?? [icons.home, page, ''];
  main.innerHTML = `<div class="page"><h1>${title}</h1><div class="surface"><div class="empty">${ic}<p>${line}</p><p>Coming in this build.</p></div></div></div>`;
}
