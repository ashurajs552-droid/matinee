const make = (body, size = 18, extra = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;

export const icons = {
  play: (s = 18) =>
    `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5.2v13.6c0 .8.9 1.3 1.6.9l11-6.8c.7-.4.7-1.4 0-1.8l-11-6.8C7.9 3.9 7 4.4 7 5.2Z"/></svg>`,
  pause: (s = 18) =>
    `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/></svg>`,
  prev: (s = 16) =>
    make(`<path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/>`, s),
  next: (s = 16) =>
    make(`<path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/>`, s),
  back10: (s = 17) =>
    make(
      `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="15" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.2" font-weight="600" font-family="IBM Plex Mono, monospace">10</text>`,
      s
    ),
  fwd10: (s = 17) =>
    make(
      `<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.2" font-weight="600" font-family="IBM Plex Mono, monospace">10</text>`,
      s
    ),
  volume: (s = 17) =>
    make(`<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>`, s),
  volumeLow: (s = 17) =>
    make(`<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>`, s),
  mute: (s = 17) =>
    make(`<path d="M11 5 6 9H2v6h4l5 4V5Z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>`, s),
  search: (s = 15) =>
    make(`<circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.5-3.5"/>`, s),
  x: (s = 15) =>
    make(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`, s),
  copy: (s = 14) =>
    make(`<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, s),
  check: (s = 14) =>
    make(`<path d="M20 6 9 17l-5-5"/>`, s),
  link: (s = 15) =>
    make(`<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`, s),
  settings: (s = 16) =>
    make(`<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>`, s),
  repeat: (s = 16) =>
    make(`<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>`, s),
  repeatOne: (s = 16) =>
    make(`<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><text x="12" y="14.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.5" font-weight="700" font-family="IBM Plex Mono, monospace">1</text>`, s),
  cc: (s = 17) =>
    make(`<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M10.5 10.2a2 2 0 1 0 0 3.6"/><path d="M16.5 10.2a2 2 0 1 0 0 3.6"/>`, s),
  theater: (s = 17) =>
    make(`<rect x="2.5" y="6" width="19" height="12" rx="2"/>`, s),
  maximize: (s = 16) =>
    make(`<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>`, s),
  minimize: (s = 16) =>
    make(`<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>`, s),
  plus: (s = 14) =>
    make(`<path d="M12 5v14"/><path d="M5 12h14"/>`, s),
  up: (s = 14) =>
    make(`<path d="m18 15-6-6-6 6"/>`, s),
  down: (s = 14) =>
    make(`<path d="m6 9 6 6 6-6"/>`, s),
  trash: (s = 14) =>
    make(`<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>`, s),
  mic: (s = 15) =>
    make(`<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5 10.5a7 7 0 0 0 14 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/>`, s),
  micOff: (s = 15) =>
    make(`<line x1="2" y1="2" x2="22" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 10.5"/><path d="M5 10.5a7 7 0 0 0 12 4.95"/><path d="M15 9.34V5.5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v1.5a3 3 0 0 0 5.12 2.12"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/>`, s),
  phoneOff: (s = 14) =>
    make(`<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" y1="2" x2="2" y2="22"/>`, s),
  folder: (s = 15) =>
    make(`<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>`, s),
};
