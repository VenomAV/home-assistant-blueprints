import { execFileSync } from "node:child_process";
import { inject } from "vitest";

export const BASE_URL = "http://localhost:18123";

export type State = {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
  last_changed: string;
  last_updated: string;
  context: { id: string; parent_id: string | null; user_id: string | null };
};

export type Notification = { notification_id: string; title: string | null; message: string };

export type LogbookEntry = { when: string; name: string; message?: string; entity_id?: string; state?: string };

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function compose(...args: string[]) {
  execFileSync("docker", ["compose", ...args], { cwd: import.meta.dirname + "/..", stdio: "ignore" });
}

export async function waitFor(check: () => Promise<boolean>, timeoutMs: number, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch {}
    await sleep(intervalMs);
  }
  throw new Error(`condition not met within ${timeoutMs} ms`);
}

export async function waitRunning(token: string) {
  await waitFor(async () => {
    const response = await fetch(`${BASE_URL}/api/config`, { headers: { Authorization: `Bearer ${token}` } });
    return response.ok && ((await response.json()) as { state: string }).state === "RUNNING";
  }, 180_000);
}

export async function wsCommand(token: string, command: Record<string, unknown>): Promise<unknown> {
  const socket = new WebSocket(`${BASE_URL.replace("http", "ws")}/api/websocket`);
  try {
    return await new Promise((resolve, reject) => {
      socket.onerror = () => reject(new Error("websocket error"));
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        if (message.type === "auth_required") socket.send(JSON.stringify({ type: "auth", access_token: token }));
        else if (message.type === "auth_invalid") reject(new Error(message.message));
        else if (message.type === "auth_ok") socket.send(JSON.stringify({ id: 1, ...command }));
        else if (message.type === "result")
          message.success ? resolve(message.result) : reject(new Error(JSON.stringify(message.error)));
      };
    });
  } finally {
    socket.close();
  }
}

const token = () => inject("token");

async function request(method: string, path: string, body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

export const getConfig = () => request("GET", "/api/config") as Promise<{ version: string; state: string }>;

export const getState = (entityId: string) => request("GET", `/api/states/${entityId}`) as Promise<State>;

export const setState = (entityId: string, state: string, attributes: Record<string, unknown> = {}) =>
  request("POST", `/api/states/${entityId}`, { state, attributes }) as Promise<State>;

export const callService = (domain: string, service: string, data: Record<string, unknown> = {}) =>
  request("POST", `/api/services/${domain}/${service}`, data);

export async function waitForState(entityId: string, predicate: (state: State) => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  let last: State | undefined;
  while (Date.now() < deadline) {
    last = await getState(entityId);
    if (predicate(last)) return last;
    await sleep(100);
  }
  throw new Error(`${entityId} did not reach expected state within ${timeoutMs} ms, last: ${last?.state}`);
}

export async function expectStateFor(entityId: string, predicate: (state: State) => boolean, durationMs: number) {
  const deadline = Date.now() + durationMs;
  while (Date.now() < deadline) {
    const state = await getState(entityId);
    if (!predicate(state)) throw new Error(`${entityId} changed unexpectedly to ${state.state}`);
    await sleep(100);
  }
}

export const waitIdle = (automation: string, timeoutMs = 30_000) =>
  waitForState(automation, (state) => !state.attributes.current, timeoutMs);

export const logbookEntries = (entityId: string, since: Date) =>
  request("GET", `/api/logbook/${since.toISOString()}?entity=${entityId}`) as Promise<LogbookEntry[]>;

export async function stateChangesAfter(before: State, timeoutMs = 5_000) {
  const after = Date.parse(before.last_changed);
  const start = new Date(after - 1_000).toISOString();
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const current = Date.parse((await getState(before.entity_id)).last_changed);
    const [states = []] = (await request(
      "GET",
      `/api/history/period/${start}?filter_entity_id=${before.entity_id}&minimal_response&no_attributes`,
    )) as { state: string; last_changed: string }[][];
    const changes = states
      .map((s) => ({ state: s.state, at: Date.parse(s.last_changed) }))
      .filter((s) => s.at > after);
    if ((changes.at(-1)?.at ?? after) === current) return changes;
    if (Date.now() > deadline) throw new Error(`history of ${before.entity_id} did not catch up within ${timeoutMs} ms`);
    await sleep(100);
  }
}

export const notifications = () => wsCommand(token(), { type: "persistent_notification/get" }) as Promise<Notification[]>;

export const dismissNotifications = () => callService("persistent_notification", "dismiss_all");

export async function restartHomeAssistant() {
  compose("restart", "homeassistant");
  await waitRunning(token());
}
