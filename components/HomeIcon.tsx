const paths = {
  layers: "m3 7 9-5 9 5-9 5z M3 12l9 5 9-5 M3 17l9 5 9-5",
  chart: "M4 20v-6h3v6z M10 20V9h3v11z M16 20V3h3v17z",
  repeat: "M3 11a9 9 0 0 1 15-6l3 3 M21 3v5h-5 M21 13a9 9 0 0 1-15 6l-3-3 M3 21v-5h5",
  gem: "M2 9l4-6h12l4 6-10 13z M2 9h20 M8 9l4 13 4-13-4-6z",
  people: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-2a7 7 0 0 1 14 0v2 M16 5a4 4 0 0 1 0 7 M18 14a6 6 0 0 1 4 6",
  reel: "M3 5h18v15H3z M3 9h18 M6 5l3 4 M13 5l3 4 M10 12l5 3-5 3z",
  qr: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4h-3 M14 20v1",
  focus: "M5 5h14v14H5z M9 2v3 M15 2v3 M9 19v3 M15 19v3 M2 9h3 M2 15h3 M19 9h3 M19 15h3 M9 9h6v6H9z",
  target: "M20 10a9 9 0 1 1-6-7 M16 11a5 5 0 1 1-4-4 M12 12l9-9 M17 3v4h4",
  calendar: "M3 5h18v16H3z M7 2v6 M17 2v6 M3 11h18 M7 15h2 M12 15h2",
  edit: "M14 4H4v16h16V10 M9 15l1-4 9-9 3 3-9 9z",
  shield: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
  handshake: [
    "m11 17 2 2a1 1 0 1 0 3-3",
    "m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4",
    "m21 3 1 11h-2",
    "M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3",
    "M3 4h8",
  ],
};
export default function HomeIcon({name}: {name: keyof typeof paths}) {
  const d = paths[name];
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{(Array.isArray(d) ? d : [d]).map((path) => <path key={path} d={path} />)}</svg>;
}
