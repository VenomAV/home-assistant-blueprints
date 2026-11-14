import type { TestProject } from "vitest/node";
import { BASE_URL, compose, waitFor, waitRunning, wsCommand } from "./ha.ts";

declare module "vitest" {
  export interface ProvidedContext {
    token: string;
  }
}

const CLIENT_ID = `${BASE_URL}/`;

async function onboard(): Promise<string> {
  await waitFor(async () => (await fetch(`${BASE_URL}/api/onboarding`)).ok, 180_000);
  const user = await fetch(`${BASE_URL}/api/onboarding/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, name: "Test", username: "test", password: "test-password", language: "en" }),
  });
  if (!user.ok) throw new Error(`onboarding failed: ${user.status} ${await user.text()}`);
  const { auth_code } = (await user.json()) as { auth_code: string };
  const tokenResponse = await fetch(`${BASE_URL}/auth/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code: auth_code, client_id: CLIENT_ID }),
  });
  if (!tokenResponse.ok) throw new Error(`token exchange failed: ${tokenResponse.status}`);
  const { access_token } = (await tokenResponse.json()) as { access_token: string };
  return (await wsCommand(access_token, { type: "auth/long_lived_access_token", client_name: "tests", lifespan: 1 })) as string;
}

export default async function setup(project: TestProject) {
  compose("down", "-v");
  compose("up", "-d");
  const token = await onboard();
  await waitRunning(token);
  project.provide("token", token);
  return () => {
    if (process.env.KEEP_HA !== "1") compose("down", "-v");
  };
}
