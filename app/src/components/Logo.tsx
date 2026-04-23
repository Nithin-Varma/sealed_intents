"use client";

interface LogoProps {
  onClick: (page: string) => void;
}

export default function Logo({ onClick }: LogoProps) {
  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: 9, cursor: "pointer" }}
      onClick={() => onClick("home")}
    >
      <svg width="28" height="28" viewBox="0 0 30 30" fill="none">
        <path
          d="M4 5h14a3 3 0 013 3v6a3 3 0 01-3 3H9l-4 4V5z"
          fill="#7C3AED"
          fillOpacity=".2"
          stroke="#9b72f5"
          strokeWidth="1.4"
        />
        <path
          d="M12 11h14a3 3 0 013 3v6a3 3 0 01-3 3h-9l-4 4V11z"
          fill="#06B6D4"
          fillOpacity=".17"
          stroke="#38d4ea"
          strokeWidth="1.4"
        />
      </svg>
      <span style={{ fontWeight: 800, fontSize: 15.5, letterSpacing: "-.035em" }}>
        <span className="gt">parley</span>
        <span style={{ color: "#f1f5f9" }}>Swap</span>
      </span>
    </div>
  );
}
