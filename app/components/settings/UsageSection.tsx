"use client";

import { useEffect, useState } from "react";
import { count, plural, shortDate } from "@/app/lib/format";
import type { Usage } from "@/lib/api";
import { call } from "@/lib/remote";
import { Loading } from "../ui/controls";
import { failure, ResultLine, type Result } from "./parts";

/** For whoever runs the site: how many people use it. Nothing about anybody. */
export function UsageSection() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [problem, setProblem] = useState<Result>(null);
  useEffect(() => {
    let live = true;
    call("/api/usage").then(async (r) => live && setUsage(await r.json())).catch((err) => live && setProblem(failure(err)));
    return () => void (live = false);
  }, []);

  const most = Math.max(1, ...(usage?.joined.map((d) => d.count) ?? []));
  const month = usage?.joined.reduce((sum, d) => sum + d.count, 0) ?? 0;
  return (
    <>
      <h3>People using askvault</h3>
      <p className="set-lead">Only you see this. These are counts and nothing else. Visits to the site, with countries and pages, are under Analytics on Vercel.</p>
      {!usage && !problem && <Loading label="Counting" />}
      <ResultLine result={problem} />
      {usage && (
        <>
          <dl className="usage-facts">
            <Fact n={usage.people} label="accounts" />
            <Fact n={usage.active.today} label="here today" />
            <Fact n={usage.active.week} label="in 7 days" />
            <Fact n={usage.active.month} label="in 30 days" />
          </dl>
          <figure className="usage-bars">
            <figcaption>{month ? `${plural(month, "new account")} in 30 days` : "No new accounts in 30 days"}</figcaption>
            <div role="img" aria-label={usage.joined.filter((d) => d.count).map((d) => `${shortDate(d.day)}: ${d.count}`).join(", ") || "None"}>
              {usage.joined.map((d) => (
                <span key={d.day} title={`${shortDate(d.day)}: ${plural(d.count, "new account")}`} style={{ height: `${(d.count / most) * 100}%` }} />
              ))}
            </div>
            <div className="usage-ends">
              <span>{usage.joined[0] && shortDate(usage.joined[0].day)}</span>
              <span>today</span>
            </div>
          </figure>
        </>
      )}
    </>
  );
}

const Fact = ({ n, label }: { n: number; label: string }) => (
  <div>
    <dt>{label}</dt>
    <dd>{count(n)}</dd>
  </div>
);
