"use client";

import {
  BEHAVIOR_PRESETS,
  UTILITY_PRESETS,
  type AgentConfig,
  type AgentPreset,
} from "@/lib/agent-config";
import { fmtTokens, type CtxUsage } from "@/lib/usage";

/** How full the current chat is, and how the assistant should behave. */
export function AgentSettings({
  usage,
  config,
  onChange,
}: {
  usage: CtxUsage;
  config: AgentConfig;
  onChange: (c: AgentConfig) => void;
}) {
  const toggle = (id: string) =>
    onChange({
      ...config,
      presets: config.presets.includes(id)
        ? config.presets.filter((p) => p !== id)
        : [...config.presets, id],
    });

  const { pct, used, budget, window: win } = usage;
  const tier = pct >= 88 ? "hot" : pct >= 65 ? "warm" : "cool";

  const pills = (presets: AgentPreset[]) => (
    <div className="agent-pills">
      {presets.map((p) => {
        const on = config.presets.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            className={`agent-pill ${on ? "on" : ""}`}
            onClick={() => toggle(p.id)}
            title={p.hint}
            aria-pressed={on}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <section className={`agent-ctx ctx-${tier}`}>
        <div className="agent-ctx-bar">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="agent-ctx-row">
          <strong>{pct}%</strong>
          <span className="muted">
            of this chat&apos;s space used · ~{fmtTokens(used)} / {fmtTokens(budget)} tokens
          </span>
        </div>
        <p className="agent-ctx-note muted">
          The model can hold {fmtTokens(win)} tokens. When the space fills up, the
          oldest messages are left out of what it sees. Your chat on screen stays whole.
        </p>
      </section>

      <section className="agent-section">
        <h3>Answers</h3>
        {pills(UTILITY_PRESETS)}
      </section>

      <section className="agent-section">
        <h3>Personality</h3>
        {pills(BEHAVIOR_PRESETS)}
      </section>

      <section className="agent-section">
        <h3>Extra instructions</h3>
        <textarea
          className="agent-custom"
          aria-label="Extra instructions"
          value={config.custom}
          onChange={(e) => onChange({ ...config, custom: e.target.value })}
          placeholder="e.g. Answer in the same voice as my notes. Group results by month."
          spellCheck={false}
          rows={4}
        />
        <p className="muted agent-foot">Applies to every chat, from your next message.</p>
      </section>
    </>
  );
}
