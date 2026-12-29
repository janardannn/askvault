import { ICONS } from "./icon-paths";

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const [line, tint] = ICONS[name] as readonly [string, string?];
  return (
    <svg className={`icon icon-${name}`} width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden focusable="false">
      {tint && <path className="icon-tint" d={tint} />}
      <path d={line} />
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
