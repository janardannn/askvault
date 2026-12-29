"use client";

import {
  BEHAVIOR_PRESETS,
  loadAgentConfig,
  saveAgentConfig,
  useAgentConfig,
  UTILITY_PRESETS,
  type AgentConfig,
  type AgentPreset,
} from "@/lib/agent-config";
import { useSettings } from "@/lib/settings";
import { fmtTokens, type CtxUsage } from "@/lib/usage";
import { fillTone } from "../ContextRing";

/** Builds on what is saved now, which a sync or another tab may just have changed. */
function change(next: (now: AgentConfig) => Partial<AgentConfig>) {
  const now = loadAgentConfig();
  saveAgentConfig({ ...now, ...next(now) });
}

const toggle = (id: string) =>
  change(({ presets }) => ({ presets: presets.includes(id) ? presets.filter((p) => p !== id) : [...presets, id] }));

/** Ways to answer, each on or off. */
export function PresetPills({ presets }: { presets: AgentPreset[] }) {
  const config = useAgentConfig();
  return (
    <div className="agent-pills">
      {presets.map((p) => (
        <button key={p.id} type="button" className="pill" onClick={() => toggle(p.id)} title={p.hint} aria-pressed={config.presets.includes(p.id)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function OwnInstructions({ rows = 4 }: { rows?: number }) {
  const { custom } = useAgentConfig();
  return (
    <textarea
      className="field"
      aria-label="Extra instructions"
      value={custom}
      onChange={(e) => change(() => ({ custom: e.target.value }))}
      placeholder="For example: answer in the same voice as my notes, and group results by month."
      autoComplete="off"
      spellCheck={false}
      rows={rows}
    />
  );
}

/** How full the current chat is, and how the assistant should behave. */
export function AssistantSection({ usage }: { usage: CtxUsage }) {
  const { space } = useSettings().chat;
  const { pct, used, budget, window: win } = usage;

  return (
    <>
      <h3>Assistant</h3>
      <section className={`agent-ctx ctx-${fillTone(pct)}`}>
        <div className="agent-ctx-bar">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="agent-ctx-row">
          <strong>{pct}%</strong>
          <span className="muted">
            of this chat&apos;s space used, about {fmtTokens(used)} of {fmtTokens(budget)} tokens
          </span>
        </div>
        <p className="agent-ctx-note muted">
          The model can hold {fmtTokens(win)} tokens{space > 0 && `, and you chose to send at most ${fmtTokens(space)}`}. When the space fills up, the
          oldest messages are left out of what it sees. Your chat on screen stays whole.
        </p>
      </section>

      <section className="agent-section">
        <h4>Answers</h4>
        <PresetPills presets={UTILITY_PRESETS} />
      </section>

      <section className="agent-section">
        <h4>Personality</h4>
        <PresetPills presets={BEHAVIOR_PRESETS} />
      </section>

      <section className="agent-section">
        <h4>Extra instructions</h4>
        <OwnInstructions />
        <p className="muted agent-foot">Applies to every chat, from your next message.</p>
      </section>
    </>
  );
}
