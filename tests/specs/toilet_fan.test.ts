import { beforeEach, expect, test } from "vitest";
import { fakeSwitch } from "../src/fake-switch.ts";
import {
  dismissNotifications,
  expectStateFor,
  getState,
  notifications,
  restartHomeAssistant,
  sleep,
  waitForState,
  waitIdle,
} from "../src/ha.ts";

const AUTOMATION = "automation.test_toilet_fan";
const LIGHT_TIME = 3_000;
const FAN_TIME = 4_000;
const light = fakeSwitch("test_luce_bagno");
const fan = fakeSwitch("test_ventola");

const isOn = (s: { state: string }) => s.state === "on";
const isOff = (s: { state: string }) => s.state === "off";

const automationNotifications = async () =>
  (await notifications()).filter((n) => n.notification_id === AUTOMATION);

const age = async (entity: string) => Date.now() - Date.parse((await getState(entity)).last_changed);

beforeEach(async () => {
  await light.reset();
  await fan.reset();
  await dismissNotifications();
  await waitIdle(AUTOMATION);
  await sleep(Math.max(0, FAN_TIME + 500 - Math.min(await age(light.entity), await age(fan.entity))));
});

test("light on for light_time turns the fan on", async () => {
  await light.turnOn();
  await expectStateFor(fan.entity, isOff, LIGHT_TIME - 500);
  await waitForState(fan.entity, isOn, 2_000);
});

test("light turned off before light_time leaves the fan off", async () => {
  await light.turnOn();
  await sleep(1_000);
  await light.turnOff();
  await expectStateFor(fan.entity, isOff, LIGHT_TIME + 2_000);
});

test("fan turns off fan_time after the light is turned off", async () => {
  await light.turnOn();
  await waitForState(fan.entity, isOn, LIGHT_TIME + 2_000);
  await sleep(2_000);
  await light.turnOff();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 500);
  await waitForState(fan.entity, isOff, 2_000);
});

test("fan turned on with the light off turns off after fan_time", async () => {
  await fan.turnOn();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 500);
  await waitForState(fan.entity, isOff, 2_000);
});

test("fan turned on shortly after the light is turned off counts from the fan", async () => {
  await light.turnOn();
  await sleep(1_000);
  await light.turnOff();
  await sleep(2_000);
  await fan.turnOn();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 500);
  await waitForState(fan.entity, isOff, 2_000);
});

test("fan on with the light off stays on while the light is turned on", async () => {
  await fan.turnOn();
  await sleep(500);
  await light.turnOn();
  await expectStateFor(fan.entity, isOn, FAN_TIME + 2_000);
});

test("fan turned on while the light is on stays on until fan_time after the light is off", async () => {
  await light.turnOn();
  await sleep(1_000);
  await fan.turnOn();
  await expectStateFor(fan.entity, isOn, LIGHT_TIME + FAN_TIME);
  await light.turnOff();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 500);
  await waitForState(fan.entity, isOff, 2_000);
});

test("light turned on briefly while the fan waits restarts the countdown", async () => {
  await light.turnOn();
  await waitForState(fan.entity, isOn, LIGHT_TIME + 2_000);
  await light.turnOff();
  await sleep(2_000);
  await light.turnOn();
  await sleep(500);
  await light.turnOff();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 500);
  await waitForState(fan.entity, isOff, 2_000);
});

test("restart with the light on and the fan off turns the fan on after light_time", async () => {
  await light.turnOn();
  await restartHomeAssistant();
  await expectStateFor(fan.entity, isOff, LIGHT_TIME - 1_500);
  await waitForState(fan.entity, isOn, 3_000);
});

test("restart with the light off and the fan on turns the fan off after fan_time", async () => {
  await fan.turnOn();
  await restartHomeAssistant();
  await expectStateFor(fan.entity, isOn, FAN_TIME - 1_500);
  await waitForState(fan.entity, isOff, 3_000);
});

test("turning on retries when the first attempt is ignored", async () => {
  await fan.fault("ignore");
  await light.turnOn();
  await sleep(LIGHT_TIME + 500);
  await fan.fault("ok");
  await waitForState(fan.entity, isOn, 2_000);
  await waitIdle(AUTOMATION);
  expect(await automationNotifications()).toEqual([]);
});

test("turning on notifies after max attempts", async () => {
  await fan.fault("ignore");
  await light.turnOn();
  await sleep(LIGHT_TIME + 500);
  await waitIdle(AUTOMATION, 10_000);
  const [notification] = await automationNotifications();
  expect(notification?.message).toContain(fan.entity);
  expect((await getState(fan.entity)).state).toBe("off");
});

test("light turned off during the turn on attempts stops them", async () => {
  await fan.fault("ignore");
  await light.turnOn();
  await sleep(LIGHT_TIME + 500);
  await light.turnOff();
  await sleep(3_000);
  await waitIdle(AUTOMATION);
  expect(await automationNotifications()).toEqual([]);
});

test("turning off notifies after max attempts", async () => {
  await fan.turnOn();
  await fan.fault("ignore");
  await sleep(FAN_TIME + 500);
  await waitIdle(AUTOMATION, 10_000);
  const [notification] = await automationNotifications();
  expect(notification?.message).toContain(fan.entity);
  expect((await getState(fan.entity)).state).toBe("on");
});

test("light turned on during the turn off attempts stops them", async () => {
  await fan.turnOn();
  await fan.fault("ignore");
  await sleep(FAN_TIME + 500);
  await light.turnOn();
  await sleep(3_000);
  await waitIdle(AUTOMATION);
  expect(await automationNotifications()).toEqual([]);
  expect((await getState(fan.entity)).state).toBe("on");
});
