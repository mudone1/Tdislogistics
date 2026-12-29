import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { firstGoodAnswer } from "./ai";
import { ago, buildPrompt, readReplies, type DraftRequest } from "./drafter";
import { ChatHelper, isSendWord, label } from "./helper";
import { Store, isSecret } from "./store";
import { readHeadlines } from "./trends";

const PAUL = "2340000000001@s.whatsapp.net";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(draft?: (r: DraftRequest) => Promise<string[]>) {
  const store = new Store(null);
  const out: { text: string; label?: string }[] = [];
  const asked: DraftRequest[] = [];
  const sentTo: { chat: string; text: string }[] = [];
  const fail = { on: false };
  const helper = new ChatHelper(
    store,
    {
      toOwner: async (text, l) => `d${out.push({ text, label: l })}`,
      toPerson: async (chat, text) => {
        if (fail.on) throw new Error("bad-request");
        return `p${sentTo.push({ chat, text })}`;
      },
      headlines: async () => [],
      draft: draft ?? (async (r) => (asked.push(r), r.fresh.map((t) => `re ${t}`))),
    },
    20
  );
  store.name(PAUL, "Paul");
  let n = 0;
  const says = (text: string, at = Date.now(), chat = PAUL) => helper.received({ chat, id: `m${n++}`, text, at });
  return { store, out, asked, helper, says, sentTo, fail };
}

test("each message gets its own labelled draft, from one request", async () => {
  const t = setup();
  t.says("hello");
  t.says("are you around?");
  await wait(80);
  assert.equal(t.asked.length, 1);
  assert.deepEqual(t.out, [
    { text: "re hello", label: "Paul: hello" },
    { text: "re are you around?", label: "Paul: are you around?" },
  ]);
});

test("ten messages are all drafted, and later ones are not shown as earlier lines", async () => {
  const t = setup();
  for (let i = 0; i < 10; i++) t.says(`msg ${i}`);
  await wait(80);
  assert.equal(t.out.length, 10);
  assert.deepEqual(t.asked[0].earlier, []);
  assert.equal(t.asked[1].earlier.length, 8);
});

test("no draft once the owner has answered", async () => {
  const t = setup();
  t.says("hello", Date.now() - 1000);
  t.helper.ownerWrote({ chat: PAUL, id: "o1", text: "hey", at: Date.now() });
  await wait(80);
  assert.equal(t.out.length, 0);
});

test("an answer given while the AI is writing stops the draft", async () => {
  const t = setup(async (r) => (await wait(60), r.fresh));
  t.says("hello", Date.now() - 1000);
  await wait(40);
  t.helper.ownerWrote({ chat: PAUL, id: "o1", text: "hey", at: Date.now() });
  await wait(100);
  assert.equal(t.out.length, 0);
});

test("repeats, old messages, paused and skipped chats get no draft", async () => {
  const t = setup();
  t.says("old", Date.now() - 7 * 3600_000);
  t.helper.command("helper pause");
  t.says("while paused");
  await wait(50);
  t.helper.command("Helper resume");
  t.helper.command("helper skip paul");
  t.says("while skipped");
  await wait(50);
  assert.equal(t.out.length, 0);
  t.helper.command("helper unskip paul");
  const m = { chat: PAUL, id: "same", text: "hi", at: Date.now() };
  t.helper.received(m);
  await wait(50);
  t.helper.received(m);
  await wait(50);
  assert.equal(t.out.length, 1);
});

test("the owner is told when no AI answers", async () => {
  const t = setup(async () => { throw new Error("down"); });
  t.says("hello");
  await wait(80);
  assert.equal(t.out.length, 1);
  assert.match(t.out[0].text, /couldn't draft/);
});

test("ordinary notes to self are not commands", () => {
  const t = setup();
  assert.equal(t.helper.command("buy milk"), null);
  assert.equal(t.helper.command("helpers are coming"), null);
  assert.match(t.helper.command("helper")!, /Drafts are on/);
  t.helper.command("helper slang gbas gbos = a back and forth");
  assert.deepEqual(t.store.slang, ["gbas gbos = a back and forth"]);
});

test("codes and passwords are never kept or drafted; work talk is", async () => {
  for (const s of ["Your OTP is 482913", "482-913 is your verification code", "password: abc", "code 5521"]) assert.ok(isSecret(s), s);
  for (const s of ["the booking code please, I paid 45000", "I forgot my password", "flight is 7am"]) assert.ok(!isSecret(s), s);
  const t = setup();
  t.says("Your OTP is 482913");
  await wait(60);
  assert.equal(t.out.length, 0);
  assert.equal(t.store.lines(PAUL).length, 0);
});

test("a chat known by both of its ids is one chat", () => {
  const s = new Store(null);
  s.add("9@lid", { id: "a", me: false, text: "one", at: Date.now() - 5 });
  s.link("9@lid", PAUL);
  s.add("9@lid", { id: "b", me: true, text: "two", at: Date.now() });
  assert.deepEqual(s.lines(PAUL).map((l) => l.text), ["one", "two"]);
});

test("saved chats come back after a restart", () => {
  const file = join(mkdtempSync(join(tmpdir(), "helper-")), "d", "chats.json");
  const s = new Store(file);
  s.add(PAUL, { id: "a", me: false, text: "one", at: Date.now() });
  s.flush();
  assert.equal(new Store(file).lines(PAUL).length, 1);
  assert.ok(readFileSync(file, "utf8").includes("one"));
});

test("an unusable AI answer goes to the next AI", async () => {
  const list = [
    { name: "a", ask: async () => '{"replies":[]}' },
    { name: "b", ask: async () => '```json\n{"replies":[{"n":1,"reply":" hey "}]}\n```' },
  ];
  assert.deepEqual(await firstGoodAnswer(list, { system: "", user: "" }, (r) => readReplies(r, 1)), ["hey"]);
});

test("labels, headlines and the prompt", () => {
  assert.equal(label("Paul", "hello\nthere"), "Paul: hello there");
  assert.ok(label("Paul", "x".repeat(200)).length < 70);
  assert.deepEqual(readHeadlines("<title>Feed</title><item><title>A &amp; B</title></item>"), ["A & B"]);
  const p = buildPrompt({ name: "Paul", earlier: [{ id: "1", me: true, text: "yo", at: 1 }], fresh: ["hi"], slang: [], headlines: [] });
  assert.match(p.user, /ME \(\d+ days ago\): yo/);
});

test('"send" on a draft sends that draft, once, to the person it is for', async () => {
  const t = setup();
  const ANN = "55@lid";
  t.store.name(ANN, "Ann");
  t.says("hello");
  t.says("hi", Date.now(), ANN);
  await wait(80);
  const id = `d${t.out.findIndex((o) => o.label === "Ann: hi") + 1}`;
  const both = await Promise.all([t.helper.sendDraft(id), t.helper.sendDraft(id)]);
  assert.deepEqual(both, ["Sent to Ann.", "That one was already sent to Ann."]);
  assert.deepEqual(t.sentTo, [{ chat: ANN, text: "re hi" }]);
  assert.ok(t.store.lines(ANN).some((l) => l.me && l.text === "re hi"));
});

test('"send" on nothing, on another message, or on a draft with a gap sends nothing', async () => {
  const t = setup(async () => ["See you at [time]!"]);
  t.says("when?");
  await wait(80);
  assert.match(await t.helper.sendDraft(null), /Reply to the draft/);
  assert.match(await t.helper.sendDraft("other"), /isn't a draft/);
  assert.match(await t.helper.sendDraft("d1"), /still has \[time\]/);
  assert.equal(t.sentTo.length, 0);
});

test("a draft that failed to go can be tried again", async () => {
  const t = setup();
  t.says("hello");
  await wait(80);
  t.fail.on = true;
  assert.match(await t.helper.sendDraft("d1"), /couldn't send/);
  t.fail.on = false;
  assert.equal(await t.helper.sendDraft("d1"), "Sent to Paul.");
});

test("only the word send counts", () => {
  for (const s of ["send", "Send", "send it", "SEND!"]) assert.ok(isSendWord(s), s);
  for (const s of ["send money to Paul", "don't send", "sender", "resend"]) assert.ok(!isSendWord(s), s);
});

test("a greeting is drafted without news or slang beside it; a real message has them", () => {
  const ask = (fresh: string[]) => buildPrompt({ name: "Paul", earlier: [], fresh, slang: ["sapa = being broke"], headlines: ["Big match tonight"] }).user;
  assert.doesNotMatch(ask(["how far"]), /sapa|Big match/);
  assert.match(ask(["did you watch that big match yesterday night?"]), /sapa[\s\S]*Big match/);
});

test("the AI is told how old each line is", () => {
  const now = Date.now();
  assert.equal(ago(now - 5 * 60_000, now), "5 min ago");
  assert.equal(ago(now - 3 * 3600_000, now), "3 h ago");
  assert.equal(ago(now - 5 * 86400_000, now), "5 days ago");
});
