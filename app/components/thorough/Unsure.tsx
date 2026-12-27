import { plural } from "@/app/lib/format";
import type { Report, RunPlan } from "@/lib/analysis/types";
import { Icon } from "../ui/Icon";

/** What a run may be missing, apart from the notes it failed to read. */
export function Unsure({ of }: { of: RunPlan | Report | null }) {
  if (!of) return null;
  const { unsure: paths = [], unchecked } = of;
  const leftOut = "leftOut" in of ? of.leftOut : 0;
  return (
    <>
      {unchecked && <Line>{unchecked}</Line>}
      {!!leftOut && (
        <Line>
          {plural(leftOut, "note")} {leftOut === 1 ? "was" : "were"} taken out, because you have left {leftOut === 1 ? "its" : "their"} folder out since.
        </Line>
      )}
      {/* nobody could look into these, so whether they matter here has to be left open */}
      {paths.length > 0 && (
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
      )}
    </>
  );
}

const Line = ({ children }: { children: React.ReactNode }) => (
  <div className="unsure unsure-line">
    <Icon name="warning" size={15} />
    <span>{children}</span>
  </div>
);
