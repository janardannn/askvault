"use client";

import { ErrorPage } from "./components/ErrorPage";

export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  return <ErrorPage error={error} onRetry={reset} />;
}
