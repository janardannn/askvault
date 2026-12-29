"use client";

import { useState } from "react";
import { useModelOrigin } from "@/app/lib/companies";
import { fileName, finely, plural } from "@/app/lib/format";
import { linkName } from "@/app/lib/link-menu";
import type { Attached, Linked } from "@/lib/attach/types";
import { labelFor } from "@/lib/catalog";
import type { SendCost } from "@/lib/send-cost";
import { usePrices } from "@/lib/settings";
import type { LinkedNow } from "@/lib/use-linked";
import { fmtTokens } from "@/lib/usage";
import { Dialog } from "../ui/Dialog";
import { Icon, type IconName } from "../ui/Icon";

const costOf = (cost: number | null) => (cost === null ? "price unknown" : cost === 0 ? "free" : cost < 0.0001 ? finely(cost) : `about ${finely(cost)}`);

/** Without the pictures, for a model that can't look at them. */
const sentOf = ({ attached, blind }: LinkedNow) => (blind ? attached.filter((p) => p.kind !== "picture") : attached);

interface Props {
  links: Linked[];
  linked: LinkedNow;
  cost: SendCost;
  model: string;
  only: boolean;
}

/** "4.2k tokens, about $0.0084", for all that goes along with the question. Opens the details. Only the tokens when prices are hidden. */
export function SendSize(props: Props) {
  const [open, setOpen] = useState(false);
  const { cost, linked } = props;
  const prices = usePrices();
  return (
    <>
      <button type="button" className={`send-size ${prices && cost.cost && !linked.reading ? "priced" : ""}`} title={`Sends about ${fmtTokens(cost.total)} tokens. Shows what they are${prices ? ", and what the price covers" : ""}`} onClick={() => setOpen(true)}>
        <span className="send-size-text">
          {linked.reading ? (
            "Reading what you linked"
          ) : !prices ? (
            `${fmtTokens(cost.total)} tokens`
          ) : (
            <>
              <span className="send-size-tokens">{fmtTokens(cost.total)} tokens, </span>
              {costOf(cost.cost)}
            </>
          )}
        </span>
        <Icon name="eye" size={14} />
      </button>
      {open && <SendPreview {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function SendPreview({ links, linked, cost, model, only, onClose }: Props & { onClose: () => void }) {
  const { attached, blind, read, reading } = linked;
  const prices = usePrices();
  const sent = sentOf(linked);
  const origin = useModelOrigin(model);
  const problems = links.flatMap(({ key, link }) => {
    const { problem, behind } = read.get(key) ?? {};
    if (problem) return [{ key, title: "This can’t be sent", why: problem }];
    return behind ? [{ key, title: `Not everything “${linkName(link)}” links to is sent`, why: behind }] : [];
  });
  const rows = [
    { name: "Your question", tokens: cost.question },
    links.length > 0 && { name: reading ? "What you linked, still being read" : sent.length ? `What you linked, ${plural(sent.length, "piece")}` : "What you linked, but nothing of it can be sent", tokens: cost.linked },
    cost.memory > 0 && { name: `What fits from your memory${cost.isMost ? ", at most" : ""}`, tokens: cost.memory },
    (cost.chat > 0 || cost.trimmed) && { name: cost.trimmed ? "This chat so far, without older parts that no longer fit" : "This chat so far", tokens: cost.chat },
    { name: "What askvault tells the model, and the tools it can use", tokens: cost.fixed },
  ].filter((row) => !!row);
  return (
    <Dialog label="What will be sent" className="preview-dialog" onClose={onClose}>
      <header>
        <h2>What will be sent</h2>
        <p>When you press Send, all of this goes to the company behind the model. {origin}</p>
      </header>
      <div className="preview-all">
        <table className="preview-sum">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Tokens, about</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{fmtTokens(row.tokens)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">All of it{prices && `, ${costOf(cost.cost)}`}</th>
              <td>{fmtTokens(cost.total)}</td>
            </tr>
          </tfoot>
        </table>
        {links.length > 0 && (
          <ol className="preview-pieces" aria-label="What you linked">
            {attached.map((piece, i) => (
              <Piece key={i} piece={piece} stays={blind && piece.kind === "picture"} />
            ))}
            {problems.map(({ key, title, why }) => (
              <li key={key} className="preview-piece bad">
                <Icon name="warning" />
                <div>
                  <strong>{title}</strong>
                  <p>{why}</p>
                </div>
              </li>
            ))}
            {!attached.length && !problems.length && <li className="picker-empty">{reading ? "Reading what you linked" : "Nothing yet."}</li>}
          </ol>
        )}
      </div>
      <footer>
        {prices && notesOn(cost, model).map((line) => <p key={line}>{line}</p>)}
        <p>{only ? "The assistant can’t open any other note." : "The assistant can still look up notes to answer."}</p>
      </footer>
    </Dialog>
  );
}

/** What the price of sending doesn't say. */
function notesOn({ cost, answer, search, above, holds, again }: SendCost, model: string): string[] {
  const web = search > 0 ? `Each web search adds about ${finely(search)}, also with a free model.` : "";
  if (cost === null) return [`The price of ${labelFor(model)} isn’t known here.`, ...(web ? [web] : [])];
  if (cost === 0) return web ? [web] : [];
  const name = labelFor(model);
  const about = (n: number) => (n < 0.0001 ? finely(n) : `about ${finely(n)}`);
  return [
    ...(again !== null ? [`If the company still holds this chat from your last question, it costs less: ${about(again)}.`] : []),
    `This is for sending it once. Each time the assistant looks something up, it is all sent again together with what was found, often at a lower price, because many companies charge less for text they still hold. An answer of about 400 words adds ${about(answer!)}.`,
    ...(holds ? [`${name} charges extra for holding what it reads, so that sending it again costs less. That is already counted here. You can change it under Settings, Advanced.`] : []),
    ...(above ? [`From ${fmtTokens(above)} tokens on, ${name} charges more for each token. That is already counted here.`] : []),
    ...(web ? [web] : []),
  ];
}

const ICONS: Record<Attached["kind"], IconName> = { note: "note", group: "folder", chat: "chat", report: "report", document: "clip", picture: "picture" };

function iconOf(piece: Attached): IconName {
  if (piece.kind !== "group") return ICONS[piece.kind];
  return piece.filters.folder ? "folder" : piece.filters.tags?.length ? "tag" : "calendar";
}

/** Which part it is, before anything was cut. */
function partOf(piece: Attached): string {
  switch (piece.kind) {
    case "note": {
      const { path, heading, block, startLine, endLine } = piece;
      const part = heading ? linkName({ kind: "note", path, heading }).slice(fileName(path).length + 2) : "";
      if (part) return `The section “${part}”`;
      if (block) return `The block ^${block}`;
      if (startLine) return endLine && endLine > startLine ? `Lines ${startLine} to ${endLine}` : `Line ${startLine}`;
      return "The whole note";
    }
    case "group":
      return `${plural(piece.notes, "note")}. Only the name goes along, and tells the assistant where to look`;
    case "chat":
      return "What was asked and answered in it";
    case "report":
      return "The whole report";
    case "document":
      return piece.pages ? `The text of ${plural(piece.pages, "page")}` : "The whole file";
    case "picture":
      return `${piece.page ? `Page ${piece.page}, as a picture` : "The picture"}, ${piece.width} by ${piece.height} pixels`;
  }
}

/** `stays` for one that isn't sent. */
function Piece({ piece, stays }: { piece: Attached; stays: boolean }) {
  const [open, setOpen] = useState(false);
  const { title, tokens, cut } = piece;
  const via = "via" in piece ? piece.via : undefined;
  return (
    <li className="preview-piece">
      <Icon name={iconOf(piece)} />
      <div>
        <strong title={"path" in piece ? piece.path : undefined}>{title}</strong>
        <p>
          {stays ? <span className="preview-cut">Not sent, because this model can’t look at pictures.</span> : cut ? <span className="preview-cut">{cut}</span> : `${partOf(piece)}.`}
          {via && ` Came with ${fileName(via)}, which links to it.`}
        </p>
        {/* any other address could load something from the internet */}
        {piece.kind === "picture" && piece.url?.startsWith("data:image/") && <img src={piece.url} alt={title} />}
        {"text" in piece && (
          <>
            <button type="button" className="text-btn" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the text of ${title}`} onClick={() => setOpen((o) => !o)}>
              {open ? "Hide the text" : "Show the text"}
            </button>
            {open && (
              <pre tabIndex={0} aria-label={`Text of ${title}`}>
                {piece.text || "There is no text in it."}
              </pre>
            )}
          </>
        )}
      </div>
      <span className="preview-size">{piece.kind === "group" || stays ? "" : `${fmtTokens(tokens)} tokens`}</span>
    </li>
  );
}
