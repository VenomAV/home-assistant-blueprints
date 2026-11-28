import { expect, test } from "vitest";
import { callService, getConfig, getState, notifications, waitForState } from "../src/ha.ts";

test("home assistant responds with the pinned version", async () => {
  const config = await getConfig();
  expect(config.version).toBe("2026.11.3");
  expect(config.state).toBe("RUNNING");
});

test("a service call changes a state", async () => {
  await callService("input_boolean", "turn_off", { entity_id: "input_boolean.smoke" });
  await waitForState("input_boolean.smoke", (s) => s.state === "off", 2_000);
  await callService("input_boolean", "turn_on", { entity_id: "input_boolean.smoke" });
  expect((await getState("input_boolean.smoke")).state).toBe("on");
});

test("persistent notifications are readable via websocket", async () => {
  await callService("persistent_notification", "create", { notification_id: "smoke", title: "T", message: "M" });
  expect(await notifications()).toContainEqual(expect.objectContaining({ notification_id: "smoke", message: "M" }));
});
