import { callService, getState } from "./ha.ts";

export type Fault = "ok" | "ignore" | "unavailable" | "error";

export function fakeSwitch(name: string) {
  const entity = `switch.${name}`;
  const backing = `input_boolean.${name}_backing`;
  const faultEntity = `input_select.${name}_fault`;

  const setBacking = (on: boolean) => callService("input_boolean", on ? "turn_on" : "turn_off", { entity_id: backing });

  return {
    entity,
    fault: (option: Fault) => callService("input_select", "select_option", { entity_id: faultEntity, option }),
    async userSet(on: boolean) {
      if ((await getState(faultEntity)).state === "ok")
        await callService("homeassistant", on ? "turn_on" : "turn_off", { entity_id: entity });
      else await setBacking(on);
    },
    turnOn() {
      return this.userSet(true);
    },
    turnOff() {
      return this.userSet(false);
    },
    async reset() {
      await this.fault("ok");
      await setBacking(false);
    },
  };
}
