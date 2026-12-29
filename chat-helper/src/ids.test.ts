import assert from "node:assert/strict";
import { test } from "node:test";
import { idPair, isOwnChat, ownChatId } from "./ids";

const me = { id: "2340000000000:12@s.whatsapp.net", lid: "99:12@lid" };

test("the own chat is written to by its private id, or the number when there is none", () => {
  assert.equal(ownChatId(me), "99@lid");
  assert.equal(ownChatId({ id: me.id }), "2340000000000@s.whatsapp.net");
});

test("the own chat is known by either id, and nobody else's is", () => {
  assert.ok(isOwnChat(me, "2340000000000", "99@lid"));
  assert.ok(isOwnChat(me, "2340000000000", "2340000000000@s.whatsapp.net"));
  assert.ok(isOwnChat({ id: null }, "2340000000000", "77@lid", "2340000000000@s.whatsapp.net"));
  assert.ok(!isOwnChat(me, "2340000000000", "2340000000001@s.whatsapp.net", "55@lid"));
});

test("two ids are paired only when they are one of each", () => {
  assert.deepEqual(idPair("2340000000001@s.whatsapp.net", "55:3@lid"), { lid: "55@lid", phone: "2340000000001@s.whatsapp.net" });
  assert.equal(idPair("55@lid", undefined), null);
});
