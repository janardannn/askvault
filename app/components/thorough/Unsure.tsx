import { plural } from "@/app/lib/format";
import { Icon } from "../ui/Icon";

/** Notes nobody could look into, so whether they matter here has to be left open. */
export function Unsure({ paths }: { paths?: string[] }) {
  if (!paths?.length) return null;
  return (
    <details className="unsure">
      <summary>
        <Icon name="warning" size={15} />
        <span>
          {plural(paths.length, "note")} couldn’t be opened, so it isn’t known whether {paths.length === 1 ? "it belongs" : "they belong"} here.{" "}
          <span className="unsure-more">Which notes</span>
        </span>
      </summary>
      <ul>
        {paths.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </details>
  );
}
