// Edit's own tool icons, drawn in the same stroke as the app's icon set.
const svgIcon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const I = {
  view: svgIcon('<path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5V4a1.5 1.5 0 013 0v7.5M14 11.5V6a1.5 1.5 0 013 0v7c0 4-2.5 7-6 7-2.5 0-4-1-5.5-3L4 13.5a1.5 1.5 0 012.5-1.6L8 13"/>'),
  select: svgIcon('<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 3"/>'),
  lasso: svgIcon('<path d="M7 17c-3-2-3-7 2-9s11-1 11 3-6 6-10 5"/><path d="M7 17l-1 4"/>'),
  magic: svgIcon('<path d="M4 20L15 9M14 4v2M18 6l-1 1M20 10h-2M17 14l-1-1"/>'),
  move: svgIcon('<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>'),
  pencil: svgIcon('<path d="M4 20l1-5L16 4l4 4L9 19z"/>'),
  brush: svgIcon('<path d="M14 4l6 6-8 8-6-6z"/><path d="M6 12c-2 0-3 2-3 4s-1 4-1 4 4 0 6-2 2-4 2-4"/>'),
  eraser: svgIcon('<path d="M4 16l9-9 6 6-7 7H8z"/><path d="M12 20h8"/>'),
  fill: svgIcon('<path d="M5 12l7-7 7 7-7 7z"/><path d="M19 15s2 2 2 3.5a2 2 0 01-4 0c0-1.5 2-3.5 2-3.5"/>'),
  line: svgIcon('<path d="M5 19L19 5"/>'),
  pick: svgIcon('<path d="M3 21l3-1 9-9-2-2-9 9zM14 6l4 4M13 4l1-1a2.8 2.8 0 014 4l-1 1"/>'),
  clone: svgIcon('<circle cx="9" cy="9" r="5"/><circle cx="15" cy="15" r="5"/>'),
  heal: svgIcon('<rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)"/><path d="M11 12h2M12 11v2"/>'),
  crop: svgIcon('<path d="M6 2v16h16M2 6h16v16"/>'),
  persp: svgIcon('<path d="M7 5l11 2 2 12L4 18z"/><circle cx="7" cy="5" r="1.5"/><circle cx="18" cy="7" r="1.5"/><circle cx="20" cy="19" r="1.5"/><circle cx="4" cy="18" r="1.5"/>'),
  looks: svgIcon('<circle cx="9" cy="9" r="5"/><circle cx="15" cy="9" r="5"/><circle cx="12" cy="15" r="5"/>'),
  redo: svgIcon('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h3"/>'),
  mask: svgIcon('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="4"/>'),
  layers: svgIcon('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  more: svgIcon('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'),
};
