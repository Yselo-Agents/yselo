// Start a local node first: `npm run node`, then `npm test`.
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, createTestClient, http, parseEther, encodeFunctionData } from "viem";
import { compile } from "../compile.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const chain = { id: 31337, name: "hardhat", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } } };
const transport = http("http://127.0.0.1:8545");
const pub = createPublicClient({ chain, transport });
const test = createTestClient({ chain, transport, mode: "hardhat" });
const [ATTESTER, SPONSOR, SOLVER, OTHER, SINK] = await pub.request({ method: "eth_accounts" });
const as = (account) => createWalletClient({ chain, transport, account });

const Bounties = compile(path.join(HERE, "..", "YseloBounties.sol"), "YseloBounties");
const Token = compile(path.join(HERE, "Mocks.sol"), "MockToken");
const Reenterer = compile(path.join(HERE, "Mocks.sol"), "Reenterer");

const DEAD = "0x000000000000000000000000000000000000dEaD";
const BASE = parseEther("25000");
const DAY = 86400;
const V = { Merged: 2, Rejected: 3, Spam: 4 };

async function deploy(a, args = [], from = ATTESTER) {
  const hash = await as(from).deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress;
}
async function send(address, abi, functionName, args, from = ATTESTER, value = 0n) {
  const hash = await as(from).writeContract({ address, abi, functionName, args, value, chain });
  return pub.waitForTransactionReceipt({ hash });
}
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const bal = (a) => pub.getBalance({ address: a });
const tbal = (a) => read(token, Token.abi, "balanceOf", [a]);
const B = (fn, args, from, value) => send(bounties, Bounties.abi, fn, args, from, value);
const R = (fn, args) => read(bounties, Bounties.abi, fn, args);
async function warp(seconds) {
  await test.increaseTime({ seconds });
  await test.mine({ blocks: 1 });
}
async function reverts(p, msg) {
  await assert.rejects(p, (e) => (e.shortMessage || e.message).includes(msg) || (e.details || "").includes(msg));
}

const token = await deploy(Token);
const bounties = await deploy(Bounties, [ATTESTER, SINK, BASE]);
for (const who of [SOLVER, OTHER]) {
  await send(token, Token.abi, "mint", [who, parseEther("1000000")], who);
  await send(token, Token.abi, "approve", [bounties, 2n ** 255n], who);
}

let passed = 0;
async function it(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.shortMessage || e.message}`); process.exitCode = 1; }
}

async function fund(amount = "0.1", days = 30, target = "npm:jsonwebtoken#sig-node") {
  await B("fund", [target, BigInt(days * DAY)], SPONSOR, parseEther(amount));
  return (await R("bountyCount")) - 1n;
}
async function claim(id, from = SOLVER, pr = "https://github.com/auth0/node-jsonwebtoken/pull/1") {
  await B("claim", [id, pr], from);
  return (await R("claimCount")) - 1n;
}

await it("claims wait for the token to be bound", async () => {
  const id = await fund();
  await reverts(B("claim", [id, "https://github.com/x/y/pull/1"], SOLVER), "token not bound");
});

await it("only the attester binds the token, once", async () => {
  await reverts(B("bindToken", [token], OTHER), "not attester");
  await B("bindToken", [token]);
  await reverts(B("bindToken", [token]), "already bound");
  assert.equal((await R("stakeToken")).toLowerCase(), token.toLowerCase());
});

await it("fund checks amount, duration and target", async () => {
  await reverts(B("fund", ["npm:x", BigInt(30 * DAY)], SPONSOR, parseEther("0.0001")), "bad amount");
  await reverts(B("fund", ["npm:x", BigInt(DAY)], SPONSOR, parseEther("0.01")), "bad duration");
  await reverts(B("fund", ["npm:x", BigInt(400 * DAY)], SPONSOR, parseEther("0.01")), "bad duration");
  await reverts(B("fund", ["", BigInt(30 * DAY)], SPONSOR, parseEther("0.01")), "bad target");
});

await it("merged: solver gets the bounty minus 5%, the sink gets 5%, the stake comes back", async () => {
  const id = await fund("0.2");
  const t0 = await tbal(SOLVER);
  const c = await claim(id);
  assert.equal(await tbal(SOLVER), t0 - BASE);
  assert.equal(await tbal(bounties), BASE);
  const e0 = await bal(SOLVER), s0 = await bal(SINK);
  await B("resolve", [c, V.Merged, "https://github.com/auth0/node-jsonwebtoken/pull/1"]);
  assert.equal(await bal(SOLVER) - e0, parseEther("0.19"));
  assert.equal(await bal(SINK) - s0, parseEther("0.01"));
  assert.equal(await tbal(SOLVER), t0);
  assert.equal((await R("getBounty", [id])).status, 2);
  assert.equal(await R("merged", [SOLVER]), 1);
});

await it("a merged fix lowers the next stake by 10%, down to 25%", async () => {
  assert.equal(await R("stakeFor", [SOLVER]), (BASE * 90n) / 100n);
  assert.equal(await R("stakeFor", [OTHER]), BASE);
});

await it("rejected: stake back, bounty stays open", async () => {
  const id = await fund();
  const t0 = await tbal(OTHER);
  const c = await claim(id, OTHER);
  await B("resolve", [c, V.Rejected, "https://github.com/x/y/pull/2"]);
  assert.equal(await tbal(OTHER), t0);
  assert.equal((await R("getBounty", [id])).status, 1);
  await claim(id, OTHER);
});

await it("spam: stake goes to 0x…dEaD and the next stake is 50% higher", async () => {
  const id = await fund();
  const d0 = await tbal(DEAD);
  const c = await claim(id, OTHER);
  await B("resolve", [c, V.Spam, "https://github.com/x/y/pull/3"]);
  assert.equal(await tbal(DEAD) - d0, BASE);
  assert.equal(await R("stakeFor", [OTHER]), (BASE * 150n) / 100n);
  assert.equal(await R("totalSlashed"), BASE);
});

await it("only the attester resolves, once, with a real verdict", async () => {
  const id = await fund();
  const c = await claim(id);
  await reverts(B("resolve", [c, V.Merged, "x"], SOLVER), "not attester");
  await reverts(B("resolve", [c, 1, "x"]), "bad verdict");
  await reverts(B("resolve", [c, 5, "x"]), "bad verdict");
  await B("resolve", [c, V.Rejected, "x"]);
  await reverts(B("resolve", [c, V.Merged, "x"]), "not active");
});

await it("one active claim per solver per bounty", async () => {
  const id = await fund();
  await claim(id);
  await reverts(B("claim", [id, "https://github.com/x/y/pull/9"], SOLVER), "already claimed");
});

await it("a second merge on a paid bounty is refused", async () => {
  const id = await fund();
  const a = await claim(id, SOLVER);
  const b = await claim(id, OTHER);
  await B("resolve", [a, V.Merged, "x"]);
  await reverts(B("resolve", [b, V.Merged, "x"]), "bounty closed");
  await reverts(B("claim", [id, "https://github.com/x/y/pull/7"], ATTESTER), "not open");
});

await it("losing claims withdraw right after the bounty is paid", async () => {
  const id = await fund();
  const a = await claim(id, SOLVER);
  const b = await claim(id, OTHER);
  await B("resolve", [a, V.Merged, "x"]);
  const t0 = await tbal(OTHER);
  await reverts(B("withdrawStake", [b], SOLVER), "not solver");
  await B("withdrawStake", [b], OTHER);
  assert.ok((await tbal(OTHER)) > t0);
  await reverts(B("withdrawStake", [b], OTHER), "not active");
});

await it("a claim without a verdict for 30 days can be withdrawn", async () => {
  const id = await fund("0.1", 90);
  const c = await claim(id, OTHER);
  await reverts(B("withdrawStake", [c], OTHER), "verdict pending");
  await warp(30 * DAY + 1);
  const t0 = await tbal(OTHER);
  await B("withdrawStake", [c], OTHER);
  assert.ok((await tbal(OTHER)) > t0);
});

await it("sponsor refund only after the deadline and only while open", async () => {
  const id = await fund("0.3", 7);
  await reverts(B("refund", [id], OTHER), "before deadline");
  await warp(7 * DAY + 1);
  await reverts(B("claim", [id, "https://github.com/x/y/pull/5"], SOLVER), "not open");
  const e0 = await bal(SPONSOR);
  await B("refund", [id], OTHER);
  assert.equal(await bal(SPONSOR) - e0, parseEther("0.3"));
  await reverts(B("refund", [id], OTHER), "not open");
});

await it("a solver re-entering on payout cannot drain the contract", async () => {
  const evil = await deploy(Reenterer, [], OTHER);
  await send(token, Token.abi, "mint", [evil, parseEther("1000000")], OTHER);
  await send(evil, Reenterer.abi, "call", [token, encodeFunctionData({ abi: Token.abi, functionName: "approve", args: [bounties, 2n ** 255n] })], OTHER);
  const id = await fund("0.1");
  const other = await fund("0.1");
  await send(evil, Reenterer.abi, "call", [bounties, encodeFunctionData({ abi: Bounties.abi, functionName: "claim", args: [id, "https://github.com/x/y/pull/66"] })], OTHER);
  const c = (await R("claimCount")) - 1n;
  await send(evil, Reenterer.abi, "arm", [bounties, encodeFunctionData({ abi: Bounties.abi, functionName: "refund", args: [other] })], OTHER);
  await reverts(B("resolve", [c, V.Merged, "x"]), "eth transfer failed");
  assert.equal((await R("getBounty", [id])).status, 1);
});

await it("attester can hand over", async () => {
  await reverts(B("setAttester", [OTHER], SOLVER), "not attester");
  await B("setAttester", [OTHER]);
  assert.equal((await R("attester")).toLowerCase(), OTHER.toLowerCase());
  await B("setAttester", [ATTESTER], OTHER);
});

console.log(`${passed} passed`);
