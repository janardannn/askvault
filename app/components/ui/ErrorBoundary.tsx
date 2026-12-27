"use client";

import { Component } from "react";
import { ConfirmButton } from "./controls";
import { Icon } from "./Icon";

interface Props {
  children: React.ReactNode;
  /** Takes the place of the children when one of them can't be drawn. */
  fallback: (error: Error, retry: () => void) => React.ReactNode;
  /** A new value is worth another try. */
  watch?: unknown;
}

/** Keeps a fault in one part of the window from taking down the rest. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err : new Error(String(err)) };
  }

  componentDidUpdate(before: Props) {
    if (this.state.error && before.watch !== this.props.watch) this.retry();
  }

  retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    return error ? this.props.fallback(error, this.retry) : this.props.children;
  }
}

export function Broken({ what, error, onRetry, onDelete }: { what: string; error: Error; onRetry: () => void; onDelete?: () => void }) {
  return (
    <div className="broken" role="alert">
      <Icon name="warning" size={22} />
      <strong>This {what} can’t be shown</strong>
      <p>Something in it couldn’t be read. Everything else still works.</p>
      <div className="broken-actions">
        <button type="button" className="ghost-sm" onClick={onRetry}>
          Try again
        </button>
        {onDelete && (
          <ConfirmButton confirm="Yes, delete it" onConfirm={onDelete}>
            <Icon name="trash" size={14} />
            Delete this {what}
          </ConfirmButton>
        )}
      </div>
      <ErrorDetails error={error} />
    </div>
  );
}

export function ErrorDetails({ error }: { error: Error }) {
  return (
    <details className="broken-details">
      <summary>Show details</summary>
      <pre className="error-raw">{error.message}</pre>
    </details>
  );
}
