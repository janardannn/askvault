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

/** How full the current chat is, and how the assistant should behave. */
export function AssistantSection({ usage }: { usage: CtxUsage }) {
  const config = useAgentConfig();

  const { space } = useSettings().chat;
  const { pct, used, budget, window: win } = usage;

  const pills = (presets: AgentPreset[]) => (
    <div className="agent-pills">
      {presets.map((p) => {
        const on = config.presets.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            className="pill"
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
        {pills(UTILITY_PRESETS)}
      </section>

      <section className="agent-section">
        <h4>Personality</h4>
        {pills(BEHAVIOR_PRESETS)}
      </section>

      <section className="agent-section">
        <h4>Extra instructions</h4>
        <textarea
          className="field"
          aria-label="Extra instructions"
          value={config.custom}
          onChange={(e) => change(() => ({ custom: e.target.value }))}
          placeholder="For example: answer in the same voice as my notes, and group results by month."
          spellCheck={false}
          rows={4}
        />
        <p className="muted agent-foot">Applies to every chat, from your next message.</p>
      </section>
    </>
  );
}
