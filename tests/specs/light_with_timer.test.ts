import { beforeEach, expect, test } from "vitest";
import { fakeSwitch } from "../src/fake-switch.ts";
import {
  dismissNotifications,
  expectStateFor,
  getState,
  logbookEntries,
  notifications,
  restartHomeAssistant,
  sleep,
  waitForState,
  waitIdle,
} from "../src/ha.ts";

const AUTOMATION = "automation.test_light_with_timer";
const DELAY = 4_000;
const WINDOW = 2_000;
const light = fakeSwitch("test_luce");

const isOn = (s: { state: string }) => s.state === "on";
const isOff = (s: { state: string }) => s.state === "off";

const automationNotifications = async () =>
  (await notifications()).filter((n) => n.notification_id === AUTOMATION);

async function gesture() {
  await light.turnOff();
  await sleep(300);
  await light.turnOn();
}

beforeEach(async () => {
  await light.reset();
  await dismissNotifications();
  await waitIdle(AUTOMATION);
  const age = Date.now() - Date.parse((await getState(light.entity)).last_changed);
  await sleep(Math.max(0, WINDOW + 500 - age));
});

test("turns off after delay, not before", async () => {
  await light.turnOn();
  await expectStateFor(light.entity, isOn, DELAY - 500);
  await waitForState(light.entity, isOff, 2_000);
});

test("turned off before delay stays off with no further commands", async () => {
  await light.turnOn();
  await sleep(1_000);
  await light.turnOff();
  const { last_triggered } = (await getState(AUTOMATION)).attributes;
  await expectStateFor(light.entity, isOff, DELAY + 1_000);
  expect((await getState(AUTOMATION)).attributes.last_triggered).toBe(last_triggered);
});

test("off and on within the window keeps it on", async () => {
  await light.turnOn();
  await sleep(500);
  await gesture();
  await expectStateFor(light.entity, isOn, DELAY + 2_000);
});

test("off and on after the window restarts the timer", async () => {
  await light.turnOn();
  await sleep(500);
  await light.turnOff();
  await sleep(WINDOW + 500);
  await light.turnOn();
  await expectStateFor(light.entity, isOn, DELAY - 500);
  await waitForState(light.entity, isOff, 2_000);
});

test("permanently on stays on after another quick off and on", async () => {
  await light.turnOn();
  await sleep(500);
  await gesture();
  await sleep(DELAY + 500);
  await gesture();
  await expectStateFor(light.entity, isOn, DELAY + 2_000);
});

test("turned back on right after the automation turned it off restarts the timer", async () => {
  await light.turnOn();
  await waitForState(light.entity, isOff, DELAY + 2_000);
  await light.turnOn();
  await expectStateFor(light.entity, isOn, DELAY - 500);
  await waitForState(light.entity, isOff, 2_000);
});

test("restart with light on turns it off after delay from start", async () => {
  await light.turnOn();
  await restartHomeAssistant();
  await expectStateFor(light.entity, isOn, DELAY - 1_500);
  await waitForState(light.entity, isOff, 3_000);
});

test("restart with light on and gesture during the wait keeps it on", async () => {
  await light.turnOn();
  await restartHomeAssistant();
  await gesture();
  await expectStateFor(light.entity, isOn, DELAY + 2_000);
});

test("retries when the first attempt is ignored", async () => {
  await light.fault("ignore");
  await light.turnOn();
  await sleep(DELAY + 500);
  await light.fault("ok");
  await waitForState(light.entity, isOff, 2_000);
  await waitIdle(AUTOMATION);
  expect(await automationNotifications()).toEqual([]);
});

test("notifies and logs after max attempts when the command is ignored", async () => {
  const since = new Date();
  await light.fault("ignore");
  await light.turnOn();
  await sleep(DELAY + 500);
  await waitIdle(AUTOMATION, 10_000);
  const [notification] = await automationNotifications();
  expect(notification?.message).toContain(light.entity);
  expect(notification?.message).toContain("3");
  expect((await getState(light.entity)).state).toBe("on");
  const entries = await logbookEntries(light.entity, since);
  expect(entries.some((e) => e.name === "Test light with timer" && e.message?.includes("3"))).toBe(true);
});

test("notifies when the light becomes unavailable during the attempts", async () => {
  await light.fault("ignore");
  await light.turnOn();
  await sleep(DELAY + 300);
  await light.fault("unavailable");
  await waitIdle(AUTOMATION, 10_000);
  expect(await automationNotifications()).toHaveLength(1);
});

test("retries on error and then notifies", async () => {
  await light.fault("error");
  await light.turnOn();
  const start = Date.now();
  await sleep(DELAY + 500);
  await waitIdle(AUTOMATION, 10_000);
  expect(Date.now() - start).toBeGreaterThan(DELAY + 2_500);
  expect(await automationNotifications()).toHaveLength(1);
});
