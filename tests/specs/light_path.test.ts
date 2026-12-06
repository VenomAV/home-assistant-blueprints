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

const SCRIPT = "script.test_light_path";
const SHORT_TRAVEL_SCRIPT = "script.test_light_path_short_travel";
const TOLERANCE = 400;
const lights = { a: fakeSwitch("test_path_a"), b: fakeSwitch("test_path_b"), c: fakeSwitch("test_path_c") };

type Event = [label: string, at: number];

type Run = { since: number; before: State[] };

async function run(script: string): Promise<Run> {
  const before = await Promise.all(Object.values(lights).map((light) => getState(light.entity)));
  const since = Date.now();
  await callService("script", "turn_on", { entity_id: script });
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
  expect(Math.abs(offset), `path started ${offset} ms late`).toBeLessThan(TOLERANCE);
  for (const [label, at] of expected) {
    const actualAt = actual.find(([l]) => l === label)![1] - offset;
    expect(Math.abs(actualAt - at), `${label} at ${actualAt} ms, expected ${at} ms`).toBeLessThan(TOLERANCE);
  }
}

const scriptNotifications = async (script: string) =>
  (await notifications()).filter((n) => n.notification_id === script);

beforeEach(async () => {
  await waitIdle(SCRIPT);
  await waitIdle(SHORT_TRAVEL_SCRIPT);
  for (const light of Object.values(lights)) await light.reset();
  await dismissNotifications();
});

test("lights follow the path, each overlapping the previous one", async () => {
  const since = await run(SCRIPT);
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["a on", 0],
    ["b on", 2_000],
    ["a off", 3_000],
    ["c on", 5_000],
    ["b off", 6_000],
    ["c off", 7_000],
  ]);
});

test("a starting light already on stays on until the overlap ends", async () => {
  await lights.a.turnOn();
  const since = await run(SCRIPT);
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["b on", 2_000],
    ["a off", 3_000],
    ["c on", 5_000],
    ["b off", 6_000],
    ["c off", 7_000],
  ]);
});

test("travel times shorter than the overlap keep their pace while previous lights turn off later", async () => {
  const since = await run(SHORT_TRAVEL_SCRIPT);
  await waitIdle(SHORT_TRAVEL_SCRIPT);
  expectTimeline(await timeline(since), [
    ["a on", 0],
    ["b on", 0],
    ["c on", 1_000],
    ["a off", 2_000],
    ["b off", 3_000],
    ["c off", 4_000],
  ]);
});

test("an ignored command is retried without shifting the rest of the path", async () => {
  await lights.b.fault("ignore");
  const since = await run(SCRIPT);
  await sleep(2_500);
  await lights.b.fault("ok");
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["a on", 0],
    ["b on", 3_000],
    ["a off", 3_000],
    ["c on", 5_000],
    ["b off", 6_000],
    ["c off", 7_000],
  ]);
  expect(await scriptNotifications(SCRIPT)).toEqual([]);
});

test("a light that never responds is notified and the path goes on", async () => {
  await lights.c.fault("ignore");
  const since = await run(SCRIPT);
  await waitIdle(SCRIPT);
  const labels = (await timeline(since)).map(([label]) => label);
  expect(labels).toEqual(["a on", "b on", "a off", "b off"]);
  const [notification] = await scriptNotifications(SCRIPT);
  expect(notification?.message).toContain(lights.c.entity);
});

test("running the path again restarts it", async () => {
  await run(SCRIPT);
  await sleep(2_500);
  const since = await run(SCRIPT);
  await waitIdle(SCRIPT);
  expectTimeline(await timeline(since), [
    ["a off", 3_000],
    ["c on", 5_000],
    ["b off", 6_000],
    ["c off", 7_000],
  ]);
});
