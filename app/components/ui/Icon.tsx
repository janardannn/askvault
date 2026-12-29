/** One drawn set, on a 24 grid with the same line weight. */
const PATHS = {
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4.5 4.5",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  pin: "M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 15v5",
  pencil: "M4 20h4L18 10l-4-4L4 16v4zM13 7l4 4",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  download: "M12 4v11M7.5 11L12 15.5 16.5 11M5 20h14",
  upload: "M12 15.5V4M7.5 8.5L12 4l4.5 4.5M5 20h14",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  sliders: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  panel: "M4 5h16v14H4zM14.5 5v14",
  folder: "M3.5 6h6l2 2.5h9V19h-17z",
  note: "M6 3.5h8l4 4V20.5H6zM14 3.5v4h4M9 12h6M9 16h6",
  chat: "M4 5h16v11H11l-4.5 4v-4H4z",
  report: "M5 4h14v16H5zM9 15v-3M12 15V9M15 15v-4.5",
  tag: "M4 4h7l9 9-7 7-9-9zM8 8h.01",
  calendar: "M4 6h16v14H4zM4 10.5h16M8.5 3.5v4M15.5 3.5v4",
  filter: "M4 6h16M7 12h10M10 18h4",
  stack: "M12 3.5l9 4.5-9 4.5L3 8zM3.5 12l8.5 4.3 8.5-4.3M3.5 16l8.5 4.3 8.5-4.3",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M7 7h10v10H7z",
  pause: "M8 5v14M16 5v14",
  play: "M7 5l12 7-12 7z",
  retry: "M20 5v5h-5M19.5 10a8 8 0 1 0 .3 4.5",
  globe: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5z",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2",
  warning: "M12 4l9 16H3zM12 10v4.5M12 17.2h.01",
  info: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8h.01",
  key: "M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 12l8-8M16 7l3 3",
  database: "M12 4c4.4 0 7.5 1.2 7.5 3S16.4 10 12 10 4.5 8.8 4.5 7 7.6 4 12 4zM4.5 7v10c0 1.8 3.1 3 7.5 3s7.5-1.2 7.5-3V7M4.5 12c0 1.8 3.1 3 7.5 3s7.5-1.2 7.5-3",
  meaning: "M7 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17.5 4.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9.3 10.2l5.4 4M10 7.5l5.5-.7",
  gauge: "M5 18a8.5 8.5 0 1 1 14 0M12 13.5l3.5-4.5",
  clip: "M8 12.5l6.2-6.2a3 3 0 0 1 4.3 4.3l-8 8a5 5 0 0 1-7-7L11 4",
  picture: "M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 8.5h.01",
  at: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM15.5 8.5v5a2.3 2.3 0 0 0 4.5.6V12a8 8 0 1 0-3.2 6.4",
  prompt: "M5 5h14v14H5zM13.5 8.5l-3 7",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  wide: "M4 12h16M7.5 8.5L4 12l3.5 3.5M16.5 8.5L20 12l-3.5 3.5",
  quote: "M5 7h5v5c0 3-1.5 4.5-4 5M14 7h5v5c0 3-1.5 4.5-4 5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconButton({
  icon,
  label,
  size,
  className = "",
  ...rest
}: { icon: IconName; label: string; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`icon-btn ${className}`} aria-label={label} title={rest.title ?? label}>
      <Icon name={icon} size={size} />
    </button>
  );
}
