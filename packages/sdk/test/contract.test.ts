import { Keypair, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { decode, encode, errorCases, functionNames, sameTable } from "../src/contract.ts";
import { errorTable } from "../src/errors.ts";
import { hashText } from "../src/text.ts";
import { buyer, table } from "./table.ts";

describe("the error table", () => {
  it("matches the errors compiled into the contract, code for code", () => {
    const ours = errorTable().map(({ code, name }) => ({ code, name }));
    const theirs = errorCases().sort((a, b) => a.code - b.code);
    expect(ours).toEqual(theirs);
  });

  it("explains every error in a full sentence", () => {
    for (const { sentence } of errorTable()) expect(sentence).toMatch(/^[A-Z].*\.$/);
  });
});

describe("the contract interface", () => {
  it("has the functions this SDK calls", () => {
    expect(functionNames().sort()).toEqual([
      "accept",
      "arbitrate",
      "bargain",
      "claim",
      "counts",
      "deliver",
      "mandate",
      "object",
      "open",
      "reclaim",
      "revoke",
      "settle",
      "strike",
    ]);
  });
});

describe("encoding", () => {
  it("reads back the terms it wrote", () => {
    const terms = { buy: 3, sell: 4, price: 1300, deposit: 20, days: 21 };
    expect(decode.terms(encode.terms(terms))).toEqual(terms);
  });

  it("leaves extra fields out of what an agent signs", () => {
    const terms = { buy: 3, sell: 4, price: 1300, deposit: 20, days: 21 };
    const extra = { ...terms, note: "hello" };
    expect(encode.terms(extra).toXdr("base64")).toBe(encode.terms(terms).toXdr("base64"));
  });

  it("puts a mandate's fields in the order `open` takes them", () => {
    const kinds = encode.open(buyer.mandate).map((arg) => arg.type);
    expect(kinds).toEqual([
      "scvAddress",
      "scvAddress",
      "scvVec",
      "scvMap",
      "scvMap",
      "scvVoid",
      "scvU64",
    ]);
  });

  it("keys storage the way the contract does", () => {
    const key = encode.storageKey("Mandate", 7);
    expect(key.toXdr("base64")).toBe(
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Mandate"), xdr.ScVal.scvU32(7)]).toXdr("base64"),
    );
  });
});

describe("sameTable", () => {
  it("compares every field", () => {
    expect(sameTable(table, { ...table, brief: new Uint8Array(table.brief) })).toBe(true);
    const changes = [
      { brief: hashText("other goods") },
      { token: "CCAY5FNG3NBENBFVAEVREPB5PFPHBANQFKIYLAZYQXIZALBBHPHTDV66" },
      { step: table.step + 1n },
      { inspectSecs: 60 },
      { arbiter: Keypair.random().publicKey() },
    ];
    for (const change of changes) expect(sameTable(table, { ...table, ...change })).toBe(false);
  });
});
