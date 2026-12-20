/** Line icons on a 24×24 grid (stroke-based, currentColor). */
const P: Record<string, string> = {
  cursor: 'M5 3l13 8-6 1.5L9 19z',
  road: 'M7 21L10 3M17 21L14 3M12 6v2M12 11v2M12 16v2',
  zone: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  services: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z',
  utilities: 'M13 2L5 13h6l-1 9 8-11h-6z',
  parks: 'M12 3a5 5 0 015 5 4 4 0 01-1 7H8a4 4 0 01-1-7 5 5 0 015-5zM12 15v6M9 21h6',
  districts: 'M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  bulldoze: 'M3 17h11l3-6h-5V7H7v4H3zM6 20a2 2 0 100-4 2 2 0 000 4zM12 20a2 2 0 100-4 2 2 0 000 4zM17 11l4 2v5h-3',
  stats: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  budget: 'M12 2v20M17 6.5C17 4.6 14.8 3.5 12 3.5S7 4.6 7 6.5 9 9.4 12 10s5 1.6 5 3.6-2.2 3.4-5 3.4-5-1.1-5-3',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4l13 8-13 8z',
  fast: 'M4 5l8 7-8 7zM12 5l8 7-8 7z',
  faster: 'M2 5l6 7-6 7zM9 5l6 7-6 7zM16 5l6 7-6 7z',
  close: 'M6 6l12 12M18 6L6 18',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21a7 7 0 0114 0M17 11a3 3 0 100-6M22 21a6 6 0 00-5-6',
  money: 'M3 6h18v12H3zM12 15a3 3 0 100-6 3 3 0 000 6zM6 9v.01M18 15v.01',
  happy: 'M12 21a9 9 0 100-18 9 9 0 000 18zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
  power: 'M13 2L5 13h6l-1 9 8-11h-6z',
  water: 'M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z',
  sewage: 'M3 7h9a4 4 0 014 4v9M3 4v6M13 20h6',
  police: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM12 8l1.2 2.4 2.6.4-1.9 1.8.5 2.6L12 14l-2.4 1.2.5-2.6-1.9-1.8 2.6-.4z',
  fire: 'M12 22c4 0 7-3 7-7 0-5-4-7-5-11-2 2-3 4-3 6-1-1-2-2-2-4-2 2-4 5-4 9 0 4 3 7 7 7z',
  health: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  flask: 'M9 3h6M10 3v6.5L4.6 18.2A2 2 0 006.3 21h11.4a2 2 0 001.7-2.8L14 9.5V3M7.3 15h9.4',
  education: 'M2 9l10-5 10 5-10 5zM6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5M22 9v6',
  garbage: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  park: 'M12 3a5 5 0 015 5 4 4 0 01-1 7H8a4 4 0 01-1-7 5 5 0 015-5zM12 15v6',
  street: 'M8 21L9.5 3M16 21L14.5 3M12 7v2M12 13v2',
  avenue: 'M5 21L8 3M19 21L16 3M10.5 7v2M13.5 7v2M10 13v2M14 13v2',
  boulevard: 'M3 21L7 3M21 21L17 3M11 3v18M13 3v18M8 9v2M16 9v2',
  highway: 'M3 21L8 3M21 21L16 3M12 3v4M12 10v4M12 17v4',
  straight: 'M4 20L20 4',
  curve: 'M4 20C4 10 10 4 20 4',
  upgrade: 'M12 20V5M5 11l7-7 7 7',
  brush: 'M14 4l6 6-9 9H5v-6zM12 6l6 6',
  fill: 'M4 20h16M6 15l6-10 6 10z',
  erase: 'M7 21h12M5 15l9-10 6 6-7 8H8z',
  save: 'M5 3h11l4 4v14H5zM8 3v5h7V3M8 21v-7h8v7',
  folder: 'M3 6h6l2 2h10v11H3z',
  info: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-5M12 8v.01',
  warning: 'M12 3l10 18H2zM12 10v5M12 18v.01',
  check: 'M4 12l5 5L20 6',
  chevron: 'M9 6l6 6-6 6',
  home: 'M3 11l9-8 9 8v10H3zM9 21v-6h6v6',
  factory: 'M3 21V10l6 4V10l6 4V6l6 3v12zM7 18h2M12 18h2M17 18h2',
  office: 'M5 21V4h10v17M15 9h4v12M8 8h4M8 12h4M8 16h4',
  shop: 'M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 3',
  traffic: 'M5 17h14v-5l-2-5H7l-2 5zM5 12h14M8 17v2M16 17v2M7.5 14.5h.01M16.5 14.5h.01',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 100-8 4 4 0 000 8z',
  milestone: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4',
  build: 'M3 21h18M5 21V8l7-5 7 5v13M10 21v-6h4v6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  download: 'M12 3v12M6 10l6 6 6-6M4 21h16',
  upload: 'M12 21V9M6 14l6-6 6 6M4 3h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  roofGable: 'M3 12l9-8 9 8M6 11v9h12v-9',
  roofHip: 'M2 12l5-6h10l5 6H2zM5 12v8h14v-8',
  roofFlat: 'M3 7h18v3H3zM5 10v10h14V10',
  roofMansard: 'M4 12l2-6 4-2h4l4 2 2 6H4zM6 12v8h12v-8',
  roofGreen: 'M4 10h16v10H4zM7 10c0-3 3-3 3 0M11 10c0-5 5-5 5 0M16 10c0-2 3-2 3 0',
  roofButterfly: 'M3 5l9 5 9-5M5 7v13h14V7',
  roofSawtooth: 'M3 20V6l6 5V6l6 5V6l6 5v9H3z',
  roofVault: 'M4 20v-8a8 7 0 0116 0v8H4zM4 12h16',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  dice: 'M4 4h16v16H4zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z',
  compass: 'M12 21a9 9 0 100-18 9 9 0 000 18zM15.5 8.5l-2 5-5 2 2-5z',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  photo: 'M4 8h3l2-3h6l2 3h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  lock: 'M7 11V8a5 5 0 0110 0v3M5 11h14v10H5zM12 15v2',
  grid: 'M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  plane: 'M21 15.5l-8-5V4.5a1.5 1.5 0 00-3 0v6l-8 5v2l8-2.5V20l-2 1.5V23l3.5-1 3.5 1v-1.5L13 20v-5.5l8 2.5z',
  metro: 'M7 3h10a3 3 0 013 3v9a3 3 0 01-3 3H7a3 3 0 01-3-3V6a3 3 0 013-3zM4 11h16M8 15h.01M16 15h.01M8 18l-2 3M16 18l2 3M9 7h6',
  bike: 'M5.5 19a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM18.5 19a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM5.5 15.5L9 9h6l3.5 6.5M9 9L12 15.5h1.5M15 9l-1-3h-2.5M8 6h2.5',
  bus: 'M6 3h12a2 2 0 012 2v12H4V5a2 2 0 012-2zM4 11h16M7 20v-3M17 20v-3M7.5 14h.01M16.5 14h.01M8 7h8',
  stop: 'M12 22V11M7 3h10v8H7zM10 7h4',
  line: 'M5 19a2 2 0 100-4 2 2 0 000 4zM19 9a2 2 0 100-4 2 2 0 000 4zM12 14a2 2 0 100-4 2 2 0 000 4zM6.5 15.5l4-2.5M13.5 11l4-2.5',
  cloud: 'M7 18h10a4 4 0 00.6-7.96A6 6 0 006.2 9.2 4.5 4.5 0 007 18z',
  rain: 'M7 14h10a4 4 0 00.6-7.96A6 6 0 006.2 5.2 4.5 4.5 0 007 14zM8 17l-1 3M12 17l-1 3M16 17l-1 3',
  snow: 'M7 13h10a4 4 0 00.6-7.96A6 6 0 006.2 4.2 4.5 4.5 0 007 13zM8 17h.01M12 19h.01M16 17h.01M10 21h.01M14 21h.01',
  storm: 'M7 14h10a4 4 0 00.6-7.96A6 6 0 006.2 5.2 4.5 4.5 0 007 14zM12 14l-2 4h3l-2 4',
  fog: 'M4 9h16M3 13h18M5 17h14M8 21h8',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  policy: 'M7 3h8l4 4v14H7zM15 3v4h4M10 11h6M10 15h6M10 19h3',
  oneway: 'M3 12h14M13 7l5 5-5 5',
  terrain: 'M2 20l6.5-11 4 6.5 2.5-3.5L22 20zM8.5 9l1.8 3',
  raise: 'M3 20h18M5 20l7-8 7 8M12 3v6M9 6l3-3 3 3',
  lower: 'M3 12h4l5 7 5-7h4M12 2v6M9 5l3 3 3-3',
  level: 'M3 15h18M6 11h12v8H6zM12 11v8M8 6h8',
  smooth: 'M3 15c3-6 6-6 9 0s6 6 9 0M3 20h18',
  tree: 'M12 3a5 5 0 015 5 4 4 0 01-1.5 7.5h-7A4 4 0 017 8a5 5 0 015-5zM12 15.5V21M9 21h6',
  axe: 'M14.5 3.5l6 6-2.5 2.5-6-6zM12 6l-8.5 8.5a2 2 0 002.8 2.8L14.8 9',
  roundabout: 'M12 7a5 5 0 105 5M17 12l-2-2.5M17 12l2.5-2M12 2v5M12 17v5M2 12h5',
  landmark: 'M3 21h18M5 21V11M9 21V11M15 21V11M19 21V11M3 11h18L12 4z',
  museum: 'M3 21h18M4 10h16v11H4zM8 14h3v3H8zM13 14h3v3h-3zM2 10l10-6 10 6',
  cathedral: 'M4 21V9l3-5 3 5v12M14 21V9l3-5 3 5v12M10 21v-8h4v8M10 13l2-3 2 3',
  stadium: 'M12 7c5 0 9 2 9 5s-4 5-9 5-9-2-9-5 4-5 9-5zM12 10c2.5 0 4.5.9 4.5 2s-2 2-4.5 2-4.5-.9-4.5-2 2-2 4.5-2zM3 12v4c0 2.5 4 4.5 9 4.5s9-2 9-4.5v-4',
  obstower: 'M12 2v6M9 8h6l-1 3h-4zM11 11l-1 10M13 11l1 10M8 21h8',
  anchor: 'M12 5a2 2 0 100-4 2 2 0 000 4zM12 5v16M8 9h8M4 13a8 8 0 0016 0M4 13H2M20 13h2',
  news: 'M4 5h13v14a2 2 0 002 2H6a2 2 0 01-2-2zM17 9h3v10a2 2 0 01-2 2M7 9h7M7 13h7M7 17h4',
};

const missingIcons = new Set<string>();

export function icon(name: string, size = 20, cls = ''): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const path = document.createElementNS(ns, 'path');
  if (!P[name] && import.meta.env.DEV && !missingIcons.has(name)) {
    missingIcons.add(name);
    console.warn(`[icons] no icon named "${name}"`);
  }
  path.setAttribute('d', P[name] ?? P.info);
  svg.appendChild(path);
  return svg;
}
