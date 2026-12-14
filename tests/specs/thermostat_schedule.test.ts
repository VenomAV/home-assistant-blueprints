import { beforeEach, expect, test } from "vitest";
import {
  callService,
  dismissNotifications,
  expectStateFor,
  getState,
  notifications,
  restartHomeAssistant,
  setState,
  sleep,
  waitForState,
  waitIdle,
  type State,
} from "../src/ha.ts";

const instance = (suffix: string, automation: string) => ({
  automation,
  thermostat: `climate.test_thermostat${suffix}`,
  manual: `input_boolean.test_manual${suffix}`,
  schedule: `schedule.test_schedule${suffix}`,
});

const main = instance("", "automation.test_thermostat_schedule");
const unsupported = instance("_2", "automation.test_thermostat_schedule_unsupported");

const preset = (value: string) => (s: State) => s.attributes.preset_mode === value;
const isOn = (s: State) => s.state === "on";
const isOff = (s: State) => s.state === "off";

const setPreset = (thermostat: string, preset_mode: string) =>
  callService("climate", "set_preset_mode", { entity_id: thermostat, preset_mode });
const setManual = (manual: string, on: boolean) =>
  callService("input_boolean", on ? "turn_on" : "turn_off", { entity_id: manual });
const setSchedule = (schedule: string, on: boolean) => setState(schedule, on ? "on" : "off");
const automationNotifications = async (automation: string) =>
  (await notifications()).filter((n) => n.notification_id === automation);

async function withAutomationDisabled(automation: string, action: () => Promise<unknown>) {
  await callService("automation", "turn_off", { entity_id: automation });
  await action();
  await callService("automation", "turn_on", { entity_id: automation });
}

beforeEach(async () => {
  for (const i of [main, unsupported]) {
    await callService("homeassistant", "update_entity", { entity_id: i.thermostat });
    await setSchedule(i.schedule, false);
    await setManual(i.manual, false);
    await waitForState(i.thermostat, preset("sleep"), 5_000);
    await waitIdle(i.automation);
  }
  await dismissNotifications();
});

test("schedule on sets on_mode, schedule off sets off_mode", async () => {
  await setSchedule(main.schedule, true);
  await waitForState(main.thermostat, preset("home"), 3_000);
  await setSchedule(main.schedule, false);
  await waitForState(main.thermostat, preset("sleep"), 3_000);
  await waitIdle(main.automation);
  expect((await getState(main.manual)).state).toBe("off");
});

test("schedule changes do not touch the preset in manual mode", async () => {
  await setManual(main.manual, true);
  await setSchedule(main.schedule, true);
  await expectStateFor(main.thermostat, preset("sleep"), 2_000);
});

test("turning manual off applies the schedule", async () => {
  await setManual(main.manual, true);
  await setSchedule(main.schedule, true);
  await sleep(500);
  await setManual(main.manual, false);
  await waitForState(main.thermostat, preset("home"), 3_000);
});

test("changing the preset by hand activates manual mode", async () => {
  await setPreset(main.thermostat, "eco");
  await waitForState(main.manual, isOn, 3_000);
  await expectStateFor(main.thermostat, preset("eco"), 2_000);
});

test("choosing the none preset by hand activates manual mode", async () => {
  await setPreset(main.thermostat, "none");
  await waitForState(main.manual, isOn, 3_000);
  await expectStateFor(main.thermostat, preset("none"), 2_000);
});

test("setting the temperature by hand activates manual mode", async () => {
  await callService("climate", "set_temperature", { entity_id: main.thermostat, temperature: 23 });
  await waitForState(main.manual, isOn, 3_000);
  await expectStateFor(main.thermostat, (s) => preset("none")(s) && s.attributes.temperature === 23, 2_000);
});

test("setting the preset by hand to the expected value keeps automatic mode", async () => {
  await withAutomationDisabled(main.automation, () => setPreset(main.thermostat, "none"));
  await setPreset(main.thermostat, "sleep");
  await expectStateFor(main.manual, isOff, 2_000);
});

test("setting the preset by hand back to the expected value deactivates manual mode", async () => {
  await setPreset(main.thermostat, "eco");
  await waitForState(main.manual, isOn, 3_000);
  await setPreset(main.thermostat, "sleep");
  await waitForState(main.manual, isOff, 3_000);
  await expectStateFor(main.thermostat, preset("sleep"), 1_000);
});

test("thermostat coming back from unavailable keeps automatic mode", async () => {
  const before = await getState(main.thermostat);
  await setState(main.thermostat, "unavailable");
  await sleep(500);
  await setState(main.thermostat, before.state, { ...before.attributes, preset_mode: "eco" });
  await expectStateFor(main.manual, isOff, 2_000);
});

test("restart in automatic mode applies the expected preset", async () => {
  await withAutomationDisabled(main.automation, () => setPreset(main.thermostat, "eco"));
  await restartHomeAssistant();
  await waitForState(main.thermostat, preset("sleep"), 5_000);
  expect((await getState(main.manual)).state).toBe("off");
});

test("restart in manual mode keeps the preset", async () => {
  await setManual(main.manual, true);
  await setPreset(main.thermostat, "eco");
  await restartHomeAssistant();
  await sleep(2_000);
  expect((await getState(main.thermostat)).attributes.preset_mode).toBe("eco");
  expect((await getState(main.manual)).state).toBe("on");
});

test("notifies when the preset cannot be set", async () => {
  await setSchedule(unsupported.schedule, true);
  await sleep(500);
  await waitIdle(unsupported.automation, 10_000);
  const [notification] = await automationNotifications(unsupported.automation);
  expect(notification?.message).toContain(unsupported.thermostat);
  expect(notification?.message).toContain("boost");
  expect((await getState(unsupported.manual)).state).toBe("off");
});

test("a preset chosen by hand during the attempts stops them and activates manual mode", async () => {
  await setSchedule(unsupported.schedule, true);
  await sleep(1_500);
  await setPreset(unsupported.thermostat, "eco");
  await waitForState(unsupported.manual, isOn, 3_000);
  await sleep(3_000);
  await waitIdle(unsupported.automation);
  expect(await automationNotifications(unsupported.automation)).toEqual([]);
  expect((await getState(unsupported.thermostat)).attributes.preset_mode).toBe("eco");
});
