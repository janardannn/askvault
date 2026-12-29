"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { go } from "@/lib/account";
import type { Me } from "@/lib/api";
import { startCatalog } from "@/lib/catalog";
import { remote } from "@/lib/remote";
import { GateFrame } from "./components/gate/GateFrame";
import { LoadFailed } from "./components/gate/LoadFailed";
import { OldData } from "./components/gate/OldData";
import { NotSetUp, SignIn } from "./components/gate/SignIn";
import { Loading } from "./components/ui/controls";

const opening = () => (
  <GateFrame active>
    <Loading label="Opening askvault" />
  </GateFrame>
);
/** Most of askvault. Nobody has to load it only to see how to sign in. */
const load = () => import("./components/SignedIn").then((m) => m.SignedIn);
const SignedIn = dynamic(load, { loading: opening });

const WORDS: Record<string, string> = {
  "sign-in": "Google didn’t sign you in. Try again.",
  closed: "New accounts are closed at the moment. If you had one before, use the same Google account.",
  connect: "OpenRouter wasn’t connected. Try again, or paste a key.",
};

/** What Google or OpenRouter said on the way back. It is read once, and then taken out of the address. */
function wordFromAddress(): string | null {
  const params = new URLSearchParams(location.search);
  const problem = params.get("problem");
  if (problem || params.has("connected")) history.replaceState(null, "", location.pathname);
  return problem && WORDS[problem] ? problem : null;
}

export default function Page() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [came, setCame] = useState<string | null>(null);

  const look = useCallback(() => {
    setError(null);
    remote.me().then((now) => (now.person && void load(), setMe(now)), (err: Error) => setError(err.message));
  }, []);
  useEffect(() => {
    setCame(wordFromAddress());
    look();
  }, [look]);
  useEffect(() => startCatalog(), []);

  if (me?.person) return <SignedIn me={me} onMe={setMe} keyProblem={came === "connect" ? WORDS.connect : null} />;
  return (
    <GateFrame active={!me && !error}>
      {error ? (
        <LoadFailed what="askvault couldn’t be loaded." why={error} onRetry={look} />
      ) : !me ? (
        <Loading label="Opening askvault" />
      ) : me.missing.length ? (
        <NotSetUp missing={me.missing} />
      ) : (
        <>
          <SignIn open={me.open} problem={came && came !== "connect" ? WORDS[came] : null} go={go.to} />
          <OldData />
        </>
      )}
    </GateFrame>
  );
}
