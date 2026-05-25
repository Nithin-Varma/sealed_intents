import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

interface DepositStatusRequest {
  chain: "ethereum" | "bitcoin";
  depositAddress: string;
  expectedAmount?: string;
}

function ethToWei(amount: string): bigint {
  const [whole = "0", frac = ""] = amount.trim().split(".");
  const padded = `${frac}000000000000000000`.slice(0, 18);
  return BigInt(whole || "0") * 10n ** 18n + BigInt(padded || "0");
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = await req.json().catch(() => ({})) as Partial<DepositStatusRequest>;
  const { chain, depositAddress, expectedAmount } = body;

  if (!chain || !depositAddress) {
    return NextResponse.json({ error: "Missing chain or depositAddress" }, { status: 400 });
  }

  if (chain !== "ethereum") {
    return NextResponse.json({
      confirmed: false,
      status: "unsupported_chain",
      message: "Bitcoin deposit monitoring is not wired yet.",
    });
  }

  const rpcUrl = process.env.ETH_RPC_URL || process.env.NEXT_PUBLIC_ETH_RPC_URL;
  if (!rpcUrl) {
    return NextResponse.json({
      confirmed: false,
      status: "missing_rpc",
      message: "Set ETH_RPC_URL to enable live Ethereum deposit monitoring.",
    });
  }

  const rpcRes = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getBalance",
      params: [depositAddress, "latest"],
    }),
    cache: "no-store",
  });

  if (!rpcRes.ok) {
    return NextResponse.json(
      { confirmed: false, status: "rpc_error", message: `Ethereum RPC returned ${rpcRes.status}` },
      { status: 502 },
    );
  }

  const payload = await rpcRes.json() as { result?: string; error?: { message?: string } };
  if (payload.error || !payload.result) {
    return NextResponse.json(
      { confirmed: false, status: "rpc_error", message: payload.error?.message ?? "Missing RPC result" },
      { status: 502 },
    );
  }

  const balanceWei = BigInt(payload.result);
  const expectedWei = expectedAmount ? ethToWei(expectedAmount) : 1n;

  return NextResponse.json({
    confirmed: balanceWei >= expectedWei,
    status: balanceWei >= expectedWei ? "confirmed" : "waiting",
    balanceWei: balanceWei.toString(),
    expectedWei: expectedWei.toString(),
  });
}
