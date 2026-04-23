"use client";

const W = 1100, H = 400;

const nodes: Record<string, { x: number; y: number; label: string; sub: string; c: string; gc: string }> = {
  user:   { x: 80,  y: 200, label: "Your Wallet",  sub: "Encrypted Intent",  c: "#7c3aed", gc: "rgba(124,58,237,.25)" },
  mpc:    { x: 430, y: 160, label: "Arcium MPC",   sub: "Private Compute",   c: "#818cf8", gc: "rgba(129,140,248,.22)" },
  s1:     { x: 250, y: 310, label: "Solver A",     sub: "",                  c: "#06b6d4", gc: "rgba(6,182,212,.18)" },
  s2:     { x: 335, y: 342, label: "Solver B",     sub: "",                  c: "#06b6d4", gc: "rgba(6,182,212,.18)" },
  s3:     { x: 420, y: 352, label: "Solver C",     sub: "",                  c: "#06b6d4", gc: "rgba(6,182,212,.18)" },
  s4:     { x: 505, y: 342, label: "Solver D",     sub: "",                  c: "#06b6d4", gc: "rgba(6,182,212,.18)" },
  s5:     { x: 590, y: 310, label: "Solver E",     sub: "",                  c: "#06b6d4", gc: "rgba(6,182,212,.18)" },
  winner: { x: 700, y: 160, label: "Best Price",   sub: "Winner Selected",   c: "#10b981", gc: "rgba(16,185,129,.2)" },
  chain:  { x: 990, y: 200, label: "Solana",       sub: "Atomic Swap",       c: "#34d399", gc: "rgba(52,211,153,.2)" },
};

const solvers = ["s1", "s2", "s3", "s4", "s5"];

const pUserMpc = `M${nodes.user.x + 38},${nodes.user.y} C280,${nodes.user.y} 320,${nodes.mpc.y} ${nodes.mpc.x - 38},${nodes.mpc.y}`;

const solverPaths = solvers.map((s) => {
  const n = nodes[s];
  return `M${n.x},${n.y - 24} C${n.x},${n.y - 70} ${nodes.mpc.x},${nodes.mpc.y + 70} ${nodes.mpc.x},${nodes.mpc.y + 38}`;
});

const pMpcWin   = `M${nodes.mpc.x + 38},${nodes.mpc.y} C560,${nodes.mpc.y} 610,${nodes.winner.y} ${nodes.winner.x - 38},${nodes.winner.y}`;
const pWinChain = `M${nodes.winner.x + 38},${nodes.winner.y} C820,${nodes.winner.y} 880,${nodes.chain.y} ${nodes.chain.x - 38},${nodes.chain.y}`;

const STAGE_LABELS = [
  { c: "#7c3aed", l: "Intent Created" },
  { c: "#818cf8", l: "Sealed Bids Collected" },
  { c: "#10b981", l: "Winner Computed" },
  { c: "#34d399", l: "Atomic Settlement" },
];

function Node({ id }: { id: string }) {
  const n = nodes[id];
  const isSolver = solvers.includes(id);
  const r = isSolver ? 24 : 38;

  return (
    <g>
      <circle cx={n.x} cy={n.y} r={r + 12} fill={n.gc} />
      <circle cx={n.x} cy={n.y} r={r} fill="rgba(8,12,22,.9)" stroke={n.c} strokeWidth="1.5" className="dnode" />

      {id === "mpc" && (
        <>
          <polygon
            points={`${n.x},${n.y - 20} ${n.x + 17},${n.y - 10} ${n.x + 17},${n.y + 10} ${n.x},${n.y + 20} ${n.x - 17},${n.y + 10} ${n.x - 17},${n.y - 10}`}
            fill="none" stroke={n.c} strokeWidth=".8" strokeOpacity=".4"
          />
          <text x={n.x} y={n.y + 6} textAnchor="middle" fill={n.c} fontSize="18">⬡</text>
        </>
      )}
      {id === "user"   && <text x={n.x} y={n.y + 6} textAnchor="middle" fill={n.c} fontSize="20">◈</text>}
      {id === "winner" && <text x={n.x} y={n.y + 7} textAnchor="middle" fill={n.c} fontSize="22">◆</text>}
      {id === "chain"  && <text x={n.x} y={n.y + 7} textAnchor="middle" fill={n.c} fontSize="22">◎</text>}

      {isSolver && (
        <text x={n.x} y={n.y + 5} textAnchor="middle" fill={n.c} fontSize="12" fontFamily="JetBrains Mono">
          {id[1].toUpperCase()}
        </text>
      )}

      {!isSolver && (
        <>
          <text x={n.x} y={n.y + r + 28} textAnchor="middle" fill="#f1f5f9" fontSize="12" fontWeight="700" fontFamily="Inter">{n.label}</text>
          {n.sub && <text x={n.x} y={n.y + r + 44} textAnchor="middle" fill="#475569" fontSize="10" fontFamily="Inter">{n.sub}</text>}
        </>
      )}
      {isSolver && (
        <text x={n.x} y={n.y + r + 14} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="Inter">{n.label}</text>
      )}
    </g>
  );
}

function Particles({ pathId, color, count = 3, dur = "2s", delays }: {
  pathId: string; color: string; count?: number; dur?: string; delays?: number[];
}) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <circle key={i} r="4.5" fill={color} opacity=".9">
          <animateMotion
            dur={dur}
            repeatCount="indefinite"
            begin={delays ? `${delays[i]}s` : `${i * (parseFloat(dur) / count)}s`}
          >
            <mpath href={`#${pathId}`} />
          </animateMotion>
        </circle>
      ))}
    </>
  );
}

export default function ArchDiagram() {
  return (
    <div style={{ position: "relative", width: "100%", overflowX: "auto", padding: "8px 0" }}>
      {/* Stage labels */}
      <div style={{ display: "flex", justifyContent: "space-between", maxWidth: W, margin: "0 auto 10px", padding: "0 40px" }}>
        {STAGE_LABELS.map((s, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div style={{ width: 6, height: 6, borderRadius: "50%", background: s.c }} />
            <span style={{ fontSize: 10.5, color: "#475569", fontWeight: 500, letterSpacing: ".04em" }}>{s.l}</span>
          </div>
        ))}
      </div>

      <svg
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ maxWidth: W, display: "block", margin: "0 auto", overflow: "visible" }}
      >
        <defs>
          <filter id="glow">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <linearGradient id="pathPurple" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%"   stopColor="#7c3aed" stopOpacity=".7" />
            <stop offset="100%" stopColor="#818cf8" stopOpacity=".7" />
          </linearGradient>
          <linearGradient id="pathCyan" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%"   stopColor="#06b6d4" stopOpacity=".5" />
            <stop offset="100%" stopColor="#818cf8" stopOpacity=".5" />
          </linearGradient>
          <linearGradient id="pathGreen" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%"   stopColor="#10b981" stopOpacity=".7" />
            <stop offset="100%" stopColor="#34d399" stopOpacity=".7" />
          </linearGradient>
          <path id="p-user-mpc" d={pUserMpc} />
          {solverPaths.map((d, i) => <path key={i} id={`p-s${i + 1}-mpc`} d={d} />)}
          <path id="p-mpc-win"   d={pMpcWin} />
          <path id="p-win-chain" d={pWinChain} />
        </defs>

        {/* Stage background zones */}
        <rect x="10"   y="60" width="210" height={H - 80} fill="rgba(124,58,237,.03)" />
        <rect x="220" y="60" width="440" height={H - 80} fill="rgba(129,140,248,.025)" />
        <rect x="660" y="60" width="200" height={H - 80} fill="rgba(16,185,129,.03)" />
        <rect x="860" y="60" width="220" height={H - 80} fill="rgba(52,211,153,.025)" />

        {/* Stage dividers
        <line x1="215" y1="40" x2="215" y2={H - 20} stroke="rgba(124,58,237,.1)" strokeWidth="1" strokeDasharray="4,4" />
        <line x1="655" y1="40" x2="655" y2={H - 20} stroke="rgba(10,185,129,.1)" strokeWidth="1" strokeDasharray="4,4" />
        <line x1="855" y1="40" x2="855" y2={H - 20} stroke="rgba(52,211,153,.1)" strokeWidth="1" strokeDasharray="4,4" /> */}

        {/* Static paths */}
        <path d={pUserMpc} fill="none" stroke="url(#pathPurple)" strokeWidth="1.5" strokeDasharray="5,4" opacity=".6" />
        {solverPaths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="url(#pathCyan)" strokeWidth="1.2" strokeDasharray="4,4" opacity=".5" />
        ))}
        <path d={pMpcWin}   fill="none" stroke="url(#pathGreen)" strokeWidth="1.5" strokeDasharray="5,4" opacity=".6" />
        <path d={pWinChain} fill="none" stroke="url(#pathGreen)" strokeWidth="1.5" strokeDasharray="5,4" opacity=".6" />

        {/* Animated particles */}
        <g filter="url(#glow)">
          <Particles pathId="p-user-mpc" color="#a78bfa" count={3} dur="2.2s" />
          {solvers.map((_, i) => (
            <Particles
              key={i}
              pathId={`p-s${i + 1}-mpc`}
              color="#22d3ee"
              count={2}
              dur={`${2.4 + i * 0.15}s`}
              delays={[i * 0.35, i * 0.35 + 1.2]}
            />
          ))}
          <Particles pathId="p-mpc-win"   color="#34d399" count={3} dur="1.8s" />
          <Particles pathId="p-win-chain" color="#34d399" count={3} dur="1.6s" />
        </g>

        {/* Sealed label */}
        <text x="290" y="285" fill="#0e7490" fontSize="8.5" fontFamily="JetBrains Mono" opacity=".7">🔒 sealed bid</text>

        {/* Nodes */}
        <Node id="user" />
        <Node id="mpc" />
        {solvers.map((s) => <Node key={s} id={s} />)}
        <Node id="winner" />
        <Node id="chain" />

        {/* Encrypted label on user→mpc path */}
        <text x="250" y="158" fill="#7c3aed" fontSize="9.5" fontFamily="JetBrains Mono" opacity=".8">encrypted</text>
      </svg>
    </div>
  );
}
