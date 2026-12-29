"use client";

import { useState } from "react";
import type { PageFound } from "@/app/lib/web-pages";
import { Icon } from "../ui/Icon";

const SHOWN = 4;

/** Opens in a new tab, and doesn't tell the site where it was opened. */
export function PageLink({ page: { url, title, site }, children }: { page: Pick<PageFound, "url" | "title" | "site">; children?: React.ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" title={`${title}\n${url}`}>
      {children ?? site}
    </a>
  );
}

/** The pages an answer links to, or all that were found when it links to none. */
export function WebPages({ pages }: { pages: PageFound[] }) {
  const [open, setOpen] = useState(false);
  if (!pages.length) return null;
  const cited = pages.filter((p) => p.cited);
  const list = cited.length ? cited : pages;
  const rest = list.length - SHOWN;
  return (
    <div className="web-pages">
      <Icon name="globe" size={13} />
      <span>{cited.length ? "From the web" : "Found on the web, but not linked in the answer"}</span>
      <ul aria-label="Web pages">
        {(open ? list : list.slice(0, SHOWN)).map((p) => (
          <li key={p.url}>
            <PageLink page={p}>
              <span className="web-page-title">{p.title}</span>
              {p.title !== p.site && <span className="web-page-site">{p.site}</span>}
            </PageLink>
          </li>
        ))}
        {rest > 0 && (
          <li>
            <button type="button" className="text-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? "Show fewer" : `and ${rest} more`}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
