import { xdr } from "@stellar/stellar-sdk";
import { Spec } from "@stellar/stellar-sdk/contract";
import { describe, expect, it, vi } from "vitest";
import { BOARD_SPEC_ENTRIES } from "../src/board.generated.ts";
import { boardFunctions, boardKey, isLive, type Notice, readReach } from "../src/board.ts";
import { Handpenny } from "../src/client.ts";
import type { Mandate } from "../src/contract.ts";
import { Authority } from "../src/limits.ts";
import { TESTNET } from "../src/network.ts";
import { encodeOffer, signOffer } from "../src/offer.ts";
import { SPEC_ENTRIES } from "../src/spec.generated.ts";
import { buyer, context, LEDGER, NOW, seller, table } from "./table.ts";

const DAY = 86_400;
const WORDS = "40 stacking chairs, black, delivered to Yaba";
const URL = "https://agent.example/seller";

describe("the board's interface", () => {
  it("has the functions this SDK calls", () => {
    expect(boardFunctions().sort()).toEqual([
      "__constructor",
      "answer",
      "answered",
      "notice",
      "post",
      "posted",
      "take_down",
    ]);
  });
});

describe("what somebody wrote as a way to reach them", () => {
  it("can be the address of an agent", () => {
    for (const [text, url] of [
      [URL, URL],
      ["https://agent.example", "https://agent.example"],
      ["https://agent.example:8443/a/", "https://agent.example:8443/a"],
      ["HTTPS://Agent.Example/?x=1#y", "https://agent.example"],
      ["https://localhost.example.com", "https://localhost.example.com"],
    ]) {
      expect(readReach(text ?? "")).toEqual({ kind: "agent", url });
    }
  });

  it("can be an offer", async () => {
    const { contract, passphrase } = context;
    const offer = await signOffer({
      contract,
      passphrase,
      terms: { buy: 1, sell: 2, price: 1400, deposit: 30, days: 14 },
      authority: Authority.grant(seller.secret, seller.secret.limits),
      agent: seller.agent.publicKey(),
      sign: seller.agent,
      expiresLedger: LEDGER + 100,
    });
    const code = encodeOffer(offer);
    expect(code.length).toBeLessThan(1000);
    expect(readReach(code)).toMatchObject({ kind: "offer", offer: { terms: offer.terms } });
  });

  it("is never a place inside somebody's own network", () => {
    for (const text of [
      "https://localhost",
      "https://localhost.:8787",
      "https://api.localhost/x",
      "https://127.0.0.1",
      // Other ways to write 127.0.0.1 that browsers and Node both understand.
      "https://2130706433",
      "https://0x7f.1",
      "https://127.1.",
      "https://192.168.1.1/setup",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]:8787",
      "https://[::ffff:192.168.1.1]",
      "https://router",
      "https://printer.local",
      "https://vault.internal",
      "https://nas.home.arpa",
    ]) {
      expect(readReach(text), text).toBeUndefined();
    }
  });

  it("is nothing we can use in any other case", () => {
    for (const text of [
      "",
      "call me",
      "http://agent.example",
      "ftp://agent.example",
      "javascript:alert(1)",
      "https://",
      "https://user:secret@agent.example",
    ]) {
      expect(readReach(text), text).toBeUndefined();
    }
  });
});

const notice = (mandate: number, change: Partial<Notice> = {}): Notice => ({
  mandate,
  words: WORDS,
  reach: "",
  place: mandate,
  postedAt: NOW,
  ...change,
});

describe("a notice that is worth showing", () => {
  const live = (mandate: Partial<Mandate>, change?: Partial<Notice>) =>
    isLive({ notice: notice(1, change), mandate: { ...buyer.mandate, ...mandate } }, NOW);

  it("belongs to a mandate that is open", () => {
    expect(live({})).toBe(true);
    expect(live({ state: { kind: "struck", bargain: 3 } })).toBe(false);
    expect(live({ state: { kind: "revoked" } })).toBe(false);
    expect(live({ expiresAt: NOW + 1 })).toBe(true);
    expect(live({ expiresAt: NOW })).toBe(false);
  });

  it("has words that others can sit down with", () => {
    // The contract takes these bytes. Nobody who copies them gets the same hash.
    const words = `${WORDS} `;
    const brief = new Uint8Array(32).fill(1);
    expect(live({ table: { ...table, brief } }, { words })).toBe(false);
    expect(live({}, { words: "", answers: 7 })).toBe(true);
  });
});

/** A server that has a list with these mandates on it, oldest first. */
function serverWith(list: { change?: Partial<Mandate>; notice?: Partial<Notice> | null }[]) {
  const handpenny = new Handpenny(TESTNET);
  const [ours, theirs] = [new Spec(SPEC_ENTRIES), new Spec(BOARD_SPEC_ENTRIES)];
  const udt = (name: string) => xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
  const stored = new Map<string, xdr.ScVal>();
  const store = (key: xdr.ScVal, value: xdr.ScVal) => stored.set(key.toXdr("base64"), value);
  list.forEach(({ change, notice: said }, i) => {
    const id = i + 1;
    const m: Mandate = { ...buyer.mandate, ...change };
    const state = { open: "Open", revoked: "Revoked", struck: "Struck" }[m.state.kind];
    store(
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Mandate"), xdr.ScVal.scvU32(id)]),
      ours.nativeToScVal(
        {
          owner: m.owner,
          agent: m.agent,
          side: { tag: "Buy" },
          table: { ...m.table, step: m.table.step, inspect_secs: BigInt(m.table.inspectSecs) },
          seals: m.seals,
          expires_at: BigInt(m.expiresAt),
          state: { tag: state },
        },
        udt("Mandate"),
      ),
    );
    // Taken down: the place is empty too.
    if (said === null) return;
    const { postedAt, ...rest } = notice(id, said);
    store(boardKey("Place", id), xdr.ScVal.scvU32(id));
    store(
      boardKey("Notice", id),
      theirs.nativeToScVal({ ...rest, posted_at: BigInt(postedAt) }, udt("Notice")),
    );
  });
  vi.spyOn(handpenny.rpc, "getLatestLedger").mockResolvedValue({
    sequence: 9,
    closeTime: String(NOW),
  } as never);
  vi.spyOn(handpenny.rpc, "simulateTransaction").mockResolvedValue({
    latestLedger: 9,
    transactionData: {},
    result: { retval: xdr.ScVal.scvU32(list.length) },
  } as never);
  const ask = vi.spyOn(handpenny.rpc, "getLedgerEntries").mockImplementation(async (...keys) => ({
    latestLedger: 9,
    entries: keys.flatMap((key) => {
      if (key.type !== "contractData") return [];
      const val = stored.get(key.value.key.toXdr("base64"));
      return val ? [{ key, val: { type: "contractData", value: { val } } } as never] : [];
    }),
  }));
  return { handpenny, ask };
}

describe("reading the board", () => {
  const ids = async (from: Promise<{ listings: { mandate: Mandate }[] }>) =>
    (await from).listings.map(({ mandate }) => mandate.id);

  it("gives what is open, newest first", async () => {
    const { handpenny } = serverWith([
      {},
      { change: { state: { kind: "revoked" } } },
      { notice: null },
      { change: { expiresAt: NOW } },
      { notice: { reach: URL } },
    ]);
    const { listings, before } = await handpenny.notices();
    expect(listings.map(({ notice }) => notice)).toEqual([notice(5, { reach: URL }), notice(1)]);
    expect(listings[1]?.mandate).toMatchObject({ id: 1, side: "buy", owner: buyer.mandate.owner });
    expect(before).toBeUndefined();
  });

  it("goes on where it stopped", async () => {
    const { handpenny } = serverWith(Array.from({ length: 130 }, () => ({})));
    const first = await handpenny.notices();
    expect(first.listings).toHaveLength(100);
    expect(first.before).toBe(31);
    const rest = await handpenny.notices(first.before);
    expect(rest.listings.map(({ notice }) => notice.place)).toEqual(
      Array.from({ length: 30 }, (_, i) => 30 - i),
    );
    expect(rest.before).toBeUndefined();
  });

  it("reads past the ones that are over to find some that are not", async () => {
    const over = { change: { state: { kind: "revoked" } } } as const;
    const { handpenny } = serverWith([{}, ...Array.from({ length: 150 }, () => over)]);
    expect(await ids(handpenny.notices())).toEqual([1]);
  });

  it("stops at the ones that are too old to be open", async () => {
    const old = { change: { expiresAt: NOW - 1 }, notice: { postedAt: NOW - 90 * DAY - 1 } };
    const { handpenny, ask } = serverWith(Array.from({ length: 1000 }, () => old));
    expect(await handpenny.notices()).toEqual({ listings: [] });
    // The places, and then the notices and the mandates.
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("says so if the network has no board", async () => {
    const { board: _, ...without } = TESTNET;
    await expect(new Handpenny(without).notices()).rejects.toThrow("there is no board on testnet");
  });
});
