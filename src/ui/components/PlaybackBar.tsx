import type { AgentEvent } from "@/domain/schemas"

interface PlaybackBarProps {
  events: AgentEvent[]
  currentSeq: number
  maxSeq: number
  isPlaying: boolean
  speed: 1 | 2 | 4
  onTogglePlay: () => void
  onStep: (delta: number) => void
  onReplay: () => void
  onScrub: (seq: number) => void
  onSpeedChange: (speed: 1 | 2 | 4) => void
}

export function PlaybackBar({
  events,
  currentSeq,
  maxSeq,
  isPlaying,
  speed,
  onTogglePlay,
  onStep,
  onReplay,
  onScrub,
  onSpeedChange,
}: PlaybackBarProps) {
  const activeEvent =
    events.find((e) => e.seq === currentSeq) ??
    events.filter((e) => e.seq <= currentSeq).at(-1)

  const summaryText = activeEvent
    ? `#${activeEvent.seq} · ${activeEvent.agent} · ${activeEvent.kind.replaceAll("_", " ")}`
    : "Ready"

  return (
    <section className="fw-playback" aria-label="Execution playback controls">
      <div className="fw-playback-buttons">
        <button
          type="button"
          className="fw-btn fw-btn-primary fw-btn-sm"
          onClick={onTogglePlay}
          aria-label={isPlaying ? "Pause playback" : "Play investigation trace"}
        >
          {isPlaying ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="fw-btn fw-btn-secondary fw-btn-sm"
          onClick={() => onStep(-1)}
          disabled={currentSeq <= 0}
          aria-label="Step backward one event"
        >
          Prev
        </button>
        <button
          type="button"
          className="fw-btn fw-btn-secondary fw-btn-sm"
          onClick={() => onStep(1)}
          disabled={currentSeq >= maxSeq}
          aria-label="Step forward one event"
        >
          Next
        </button>
        <button
          type="button"
          className="fw-btn fw-btn-secondary fw-btn-sm"
          onClick={onReplay}
          aria-label="Replay from start"
        >
          Replay
        </button>
      </div>

      <div className="fw-playback-slider">
        <label htmlFor="fw-trace-scrubber" className="sr-only">
          Scrub execution event sequence
        </label>
        <input
          id="fw-trace-scrubber"
          type="range"
          min={0}
          max={Math.max(1, maxSeq)}
          value={Math.min(currentSeq, Math.max(1, maxSeq))}
          onChange={(e) => onScrub(Number(e.target.value))}
        />
        <span className="mono" style={{ fontSize: "0.78rem", whiteSpace: "nowrap" }}>
          {currentSeq} / {maxSeq}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <label htmlFor="fw-speed" className="mono" style={{ fontSize: "0.75rem" }}>
          Speed
        </label>
        <select
          id="fw-speed"
          className="fw-select mono"
          style={{ width: "auto", padding: "4px 8px", fontSize: "0.78rem" }}
          value={speed}
          onChange={(e) => onSpeedChange(Number(e.target.value) as 1 | 2 | 4)}
        >
          <option value={1}>1x</option>
          <option value={2}>2x</option>
          <option value={4}>4x</option>
        </select>
      </div>

      <div
        className="mono"
        style={{
          fontSize: "0.76rem",
          color: "var(--fg-2)",
          maxWidth: 340,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={summaryText}
      >
        {summaryText}
      </div>
    </section>
  )
}
