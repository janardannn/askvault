import { quoteWarning } from "@/app/lib/quote-check";
import { Icon } from "../ui/Icon";

/** Quotes that aren't in anything the chat has read. The answer itself stays as it was written. */
export function QuoteCheck({ quotes }: { quotes: string[] }) {
  if (!quotes.length) return null;
  const one = quotes.length === 1;
  return (
    <details className="quote-check">
      <summary>
        <Icon name="warning" size={14} />
        <span>
          {quoteWarning(quotes.length)}. <span className="quote-check-more">{one ? "Show it" : "Show them"}</span>
        </span>
      </summary>
      <p>
        {one ? "It" : "They"} may be reworded, translated or made up. Look in the note before you rely on {one ? "it" : "them"}.
      </p>
      <ul>
        {quotes.map((q) => (
          <li key={q}>“{q}”</li>
        ))}
      </ul>
    </details>
  );
}
