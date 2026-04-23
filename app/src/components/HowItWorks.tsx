"use client";

const steps = [
  {
    n: "01",
    title: "Seal Your Swap",
    desc: "Set your sell amount and minimum fill. It's encrypted before leaving your browser. No one sees your limit — not even us.",
  },
  {
    n: "02",
    title: "Solvers Compete Blind",
    desc: "Professional solvers bid during your window. Every bid is sealed. No solver can see what others are offering. Pure competition.",
  },
  {
    n: "03",
    title: "MPC Picks the Winner",
    desc: "Arcium MPC evaluates all bids privately. Best price above your minimum wins. Atomic on-chain swap. Zero MEV.",
  },
];

const topGradients = [
  "linear-gradient(90deg,rgba(124,58,237,.6),transparent)",
  "linear-gradient(90deg,transparent,rgba(129,140,248,.5),transparent)",
  "linear-gradient(90deg,transparent,rgba(6,182,212,.5))",
];

export default function HowItWorks() {
  return (
    <section style={{ padding: "40px 28px 100px", background: "rgba(6,9,18,.6)", borderTop: "1px solid rgba(255,255,255,.04)" }}>
      <div style={{ maxWidth: 960, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#475569", letterSpacing: ".12em", textTransform: "uppercase", marginBottom: 12 }}>
            Protocol
          </div>
          <h2 style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-.04em", color: "#f1f5f9" }}>How it works</h2>
        </div>

        <div style={{ display: "flex", gap: 1 }}>
          {steps.map((s, i) => (
            <div
              key={i}
              className="fu"
              style={{
                flex: 1,
                borderRadius: i === 0 ? "16px 0 0 16px" : i === 2 ? "0 16px 16px 0" : "0",
                padding: "26px 24px",
                animationDelay: `${i * 0.1}s`,
                border: "1px solid rgba(255,255,255,.06)",
                background: "rgba(10,14,26,.8)",
                position: "relative",
                overflow: "hidden",
                borderRight: i < 2 ? "none" : undefined,
              }}
            >
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: topGradients[i] }} />
              <div style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11, color: "#1e293b", fontWeight: 600, marginBottom: 12, letterSpacing: ".06em" }}>
                {s.n}
              </div>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, color: "#f1f5f9", marginBottom: 9, letterSpacing: "-.02em" }}>{s.title}</h3>
              <p style={{ fontSize: 13, color: "#64748b", lineHeight: 1.7 }}>{s.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
