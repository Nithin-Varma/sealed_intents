"use client";

/**
 * useUmbra — thin re-export from UmbraContext.
 * The actual implementation lives in UmbraContext.tsx (shared Provider).
 * All components import from here as before; nothing else needs to change.
 */
export { useUmbra, UmbraProvider } from "./UmbraContext";
export type { UmbraStatus, ShieldedBalance, UmbraContextValue as UseUmbraReturn } from "./UmbraContext";
