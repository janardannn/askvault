/** Numbers, dates and money, written the same way everywhere. */

export const count = (n: number) => n.toLocaleString("en-US");

export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** "A", "A or B", "A, B or C". */
export const anyOf = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;

export function money(n: number): string {
  if (n > 0 && n < 0.01) return "under $0.01";
  return `$${n.toFixed(2)}`;
}

/** The same with what is under a cent, for a single question: "$0.0042", "$0.013", "$0.009", "$0.42". */
export function finely(n: number): string {
  if (n <= 0 || n >= 0.0995) return money(n);
  if (n < 0.0001) return "under $0.0001";
  return `$${n.toFixed(n < 0.00095 ? 5 : n < 0.0095 ? 4 : 3).replace(/(\.\d\d\d*?)0+$/, "$1")}`;
}

/** An estimate: "about $0.42", "under $0.01". */
export const roughly = (n: number) => (n > 0 && n < 0.01 ? money(n) : `about ${money(n)}`);

/** What a run is expected to cost. null when the model's price isn't known. */
export const price = (cost: number | null) =>
  cost === null ? "price unknown" : cost === 0 ? "free with this model" : roughly(cost);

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

/** The time of day, with the day in front when that isn't today. */
export function timeOrDay(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}
