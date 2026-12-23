import { afterEach, expect, it, jest } from "@jest/globals";
import webpush from "web-push";

/* eslint-disable @typescript-eslint/no-explicit-any */
const mockSubs: any = { findMany: jest.fn(), delete: jest.fn() };
jest.mock("../../airline-connectors/storage/prismaClient", () => ({ prisma: { pushSubscription: mockSubs } }));
import { sendPushAlert } from "../pushAlerts";

afterEach(() => jest.restoreAllMocks());

// web-push 4 has no default export: on the website every alert failed.
it("signs and sends to every device, and forgets one the browser dropped", async () => {
  const keys = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  mockSubs.findMany.mockResolvedValue([
    { id: "1", endpoint: "https://push.example/1", p256dh: "p", auth: "a" },
    { id: "2", endpoint: "https://push.example/2", p256dh: "p", auth: "a" },
  ]);
  mockSubs.delete.mockResolvedValue({});
  const send = jest.spyOn(webpush, "sendNotification").mockImplementation(async (s: any) => {
    if (s.endpoint.endsWith("2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
    return {} as any;
  });
  expect(await sendPushAlert({ title: "T", body: "B" })).toBe(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(mockSubs.delete).toHaveBeenCalledWith({ where: { id: "2" } });
});
