import { beforeEach, expect, test } from "vitest";
import { fakeSwitch } from "../src/fake-switch.ts";
import {
  callService,
  dismissNotifications,
  getState,
  notifications,
  sleep,
  stateChangesAfter,
  waitIdle,
  type State,
} from "../src/ha.ts";

const SCRIPT = "script.test_blink_lights";
const TOLERANCE = 400;
const lights = { a: fakeSwitch("test_blink_a"), b: fakeSwitch("test_blink_b") };

type Event = [label: string, at: number];

type Run = { since: number; before: State[] };

async function run(): Promise<Run> {
  const before = await Promise.all(Object.values(lights).map((light) => getState(light.entity)));
  const since = Date.now();
  await callService("script", "turn_on", { entity_id: SCRIPT });
  return { since, before };
}

async function timeline({ since, before }: Run): Promise<Event[]> {
  const names = Object.keys(lights);
  const events: Event[] = [];
  for (const [i, state] of before.entries())
    for (const change of await stateChangesAfter(state)) events.push([`${names[i]} ${change.state}`, change.at - since]);
  return events.sort((x, y) => x[1] - y[1]);
}

function expectTimeline(actual: Event[], expected: Event[]) {
  expect(actual.map(([label]) => label).sort()).toEqual(expected.map(([label]) => label).sort());
  const offset = actual.find(([label]) => label === expected[0]![0])![1] - expected[0]![1];
  expect(Math.abs(offset), `blinking started ${offset} ms late`).toBeLessThan(TOLERANCE);
  for (const [label, at] of expected) {
    const actualAt = actual.filter(([l]) => l === label).map(([, t]) => t - offset);
    expect(
      actualAt.some((t) => Math.abs(t - at) < TOLERANCE),
      `${label} at ${actualAt.join(", ")} ms, expected ${at} ms`,
    ).toBe(true);
  }
}

const only = (name: string, events: Event[]) => events.filter(([label]) => label.startsWith(`${name} `));

const scriptNotifications = async () => (await notifications()).filter((n) => n.notification_id === SCRIPT);

beforeEach(async () => {
  await waitIdle(SCRIPT);
  for (const light of Object.values(lights)) await light.reset();
  await dismissNotifications();
});

test("each light blinks from its own state and returns to it", async () => {
  await lights.b.turnOn();
  const since = await run();
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["a on", 0],
    ["b off", 0],
    ["a off", 1_000],
    ["b on", 1_000],
    ["a on", 2_000],
    ["b off", 2_000],
    ["a off", 3_000],
    ["b on", 3_000],
  ]);
  expect((await getState(lights.a.entity)).state).toBe("off");
  expect((await getState(lights.b.entity)).state).toBe("on");
});

test("a light that misses commands while blinking is still restored", async () => {
  const since = await run();
  await sleep(500);
  await lights.a.fault("ignore");
  await sleep(3_000);
  await lights.a.fault("ok");
  await waitIdle(SCRIPT);
  expectTimeline(only("a", await timeline(since)), [
    ["a on", 0],
    ["a off", 4_000],
  ]);
  expect(await scriptNotifications()).toEqual([]);
});

test("a light that cannot be restored is notified", async () => {
  await run();
  await sleep(500);
  await lights.a.fault("ignore");
  await waitIdle(SCRIPT);
  expect((await getState(lights.a.entity)).state).toBe("on");
  const [notification] = await scriptNotifications();
  expect(notification?.message).toContain(lights.a.entity);
});

test("a light unavailable at the start is left out", async () => {
  await lights.b.fault("unavailable");
  const since = await run();
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["a on", 0],
    ["a off", 1_000],
    ["a on", 2_000],
    ["a off", 3_000],
  ]);
  expect(await scriptNotifications()).toEqual([]);
});

test("calling it again while blinking changes nothing", async () => {
  const since = await run();
  await sleep(1_500);
  await callService("script", "turn_on", { entity_id: SCRIPT });
  await waitIdle(SCRIPT);
  expectTimeline(only("a", await timeline(since)), [
    ["a on", 0],
    ["a off", 1_000],
    ["a on", 2_000],
    ["a off", 3_000],
  ]);
});
