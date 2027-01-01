/** What the client does when public servers are having a bad day. Nothing here goes online. */
import { Account } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Handpenny } from "../src/client.ts";
import { TESTNET } from "../src/network.ts";

const ADA = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Run something to its end without living through its waits. */
async function hurry<T>(work: Promise<T>): Promise<T> {
  work.catch(() => undefined);
  await vi.runAllTimersAsync();
  return work;
}

describe("Friendbot", () => {
  it("counts as done when the account is there, whatever it said", async () => {
    const handpenny = new Handpenny(TESTNET);
    const fund = vi.spyOn(handpenny.rpc, "fundAddress");
    fund.mockRejectedValue(new Error("account already funded to starting balance"));
    vi.spyOn(handpenny.rpc, "getAccount")
      .mockRejectedValueOnce(new Error(`Account not found: ${ADA}`))
      .mockResolvedValue(new Account(ADA, "1"));
    await hurry(handpenny.fund(ADA));
    expect(fund).toHaveBeenCalledTimes(2);
  });

  it("fails when the account never turns up", async () => {
    const handpenny = new Handpenny(TESTNET);
    vi.spyOn(handpenny.rpc, "fundAddress").mockRejectedValue(new Error("502"));
    vi.spyOn(handpenny.rpc, "getAccount").mockRejectedValue(new Error("Account not found"));
    await expect(hurry(handpenny.fund(ADA))).rejects.toThrow("did not answer");
  });
});
