const paths = {
  tree: '<path d="M12 21v-5m-5-5L4 8l4-1-1-3 4 1 2-3 2 4 3-1-1 4 4 1-4 4c-1 2-3 3-5 3-3 0-5-1-6-3"/><path d="m8 12 4 4 4-6"/>',
  home: '<path d="m3 10 9-7 9 7v10H6V10"/><path d="M10 20v-6h4v6"/>',
  network:
    '<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M12 7.5v4M5 15v-3.5h14V15"/>',
  people:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5"/>',
  generations: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.7"/><path d="m16 16 5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M20 4l-2 2M6 18l-2 2"/>',
  moon: '<path d="M20 15a8.5 8.5 0 0 1-11-11A9 9 0 1 0 20 15Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  chevs: '<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  sheet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M10 9v12M4 15h16"/>',
  picture:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m4 17 5-4 4 3 3-4 5 5"/>',
  vector:
    '<rect x="3" y="4" width="4" height="4" rx=".6"/><rect x="17" y="16" width="4" height="4" rx=".6"/><path d="M7 6c10 0 0 12 10 12"/>',
  fit: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  book: '<path d="M3 4h6c2 0 3 1 3 3v14c0-2-1-3-3-3H3Zm18 0h-6c-2 0-3 1-3 3v14c0-2 1-3 3-3h6Z"/>',
  location:
    '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V4h8v3M3 12c4 3 14 3 18 0"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  edit: '<path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm9-9 4 4"/>',
  filter:
    '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  leaf: '<path d="M20 4c-8-1-16 1-16 9a6 6 0 0 0 6 6c7 0 9-8 10-15ZM3 21l13-13"/>',
  sprig:
    '<path d="M5 21c5-5 8-10 9-18m-3 12c-4 0-6-3-6-6 4 0 6 2 6 6Zm2-6c1-3 4-5 7-4-1 4-3 6-7 6"/>',
  link: '<path d="m9 15 6-6m-6 8-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 8a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-2 2" transform="translate(1 0) scale(.92)"/>',
  compass: '<path d="m8 16 2.5-6 6-2.5-2.5 6Z"/><circle cx="12" cy="12" r="9"/>',
  shield:
    '<path d="M4 4c4 0 6-1 8-2 2 1 4 2 8 2v7c0 5-4 9-8 11-4-2-8-6-8-11Z"/><path d="M12 16V7m0 6 4-3m-4 1L9 8"/>',
  more: '<circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  folder: '<path d="M3 7V4h7l2 3h9v13H3Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  hand: '<path d="M8 13V7a1.5 1.5 0 0 1 3 0v4-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5c0 4-2 7-6 7h-2c-2 0-3-1-4-2l-4-6a1.5 1.5 0 0 1 2-2l2 2Z"/>'
};
export const icon = (key, size = 18) =>
  '<svg class="icon" viewBox="0 0 24 24" width="' +
  size +
  '" height="' +
  size +
  '" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  (paths[key] || '') +
  '</svg>';
export const crest = (index = 0) =>
  '<svg viewBox="0 0 48 52" fill="none" aria-hidden="true"><path fill="currentColor" opacity=".14" d="M7 7q9 1 17-5 8 6 17 5v18q-1 13-17 23Q8 39 7 25Z"/><g stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7q9 1 17-5 8 6 17 5v18q-1 13-17 23Q8 39 7 25Z"/><path opacity=".55" d="M10 10q8 0 14-4 6 4 14 4v15q-2 12-14 19-12-7-14-19Z"/>' +
  (index % 2 === 0
    ? '<path d="M18 34c7-7 10-16 10-23m-5 15c-6 0-8-5-8-8 5 0 8 4 8 8Zm3-7c0-4 3-8 7-9 0 5-3 9-7 9Zm-6 12c5 1 10-1 12-6-5-1-10 2-12 6Z"/>'
    : '<path d="M13 28 21 16l5 8 3-4 7 10M17 26l4-4 3 2m-10 9q6-4 11-1t9-1m-17 6q5-3 9-1t5-1"/><circle cx="29.5" cy="14" r="2.2"/>') +
  '</g></svg>';
export const brandMark =
  '<svg class="brandmark" viewBox="0 0 44 44" fill="none" aria-hidden="true"><rect x="1" y="1" width="42" height="42" rx="12" fill="#EEF0D5"/><g stroke="#375442" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 36V16m0 10c-5-2-8-5-10-11m10 6c4-1 7-5 10-10m-10 6c-3-4-3-7 0-11 3 4 3 7 0 11Z"/><path d="M16 20c-5 1-8-2-9-6 5 0 8 2 9 6Zm-3-6c-2-2-2-5 0-8 3 3 3 6 0 8Zm14 5c1-5 5-7 10-7-1 5-5 8-10 7Zm-6 10c-5 1-9-1-12-5 5-1 9 1 12 5Zm2-3c4-4 8-5 12-5-2 5-7 7-12 5Zm-6 10 5-3 5 3"/></g></svg>';
