/** Numbers, dates and money, written the same way everywhere. */

export const count = (n: number) => n.toLocaleString("en-US");

export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export function money(n: number): string {
  if (n > 0 && n < 0.01) return "under $0.01";
  return `$${n.toFixed(2)}`;
}

/** "just now", "5 min ago", "3 h ago", then the date. */
export function ago(ts: number): string {
  const minutes = Math.floor((Date.now() - ts) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : shortDate(ts);
}

/** "27 Dec 2026". A bare YYYY-MM-DD is taken as that day, in any time zone. */
export function shortDate(value: number | string): string {
  const d = new Date(typeof value === "string" && value.length === 10 ? `${value}T12:00:00` : value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function clock(iso?: string): string {
  const d = new Date(iso ?? NaN);
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function fullTime(iso?: string): string {
  const d = new Date(iso ?? NaN);
  if (isNaN(d.getTime())) return "";
  return `${shortDate(d.getTime())}, ${clock(iso)}`;
}

/** Local YYYY-MM-DD, `days` ago. */
export function dayString(days = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const fileName = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");
export const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
