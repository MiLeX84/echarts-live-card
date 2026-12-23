import type { HomeAssistant } from "../ha-types";
import { isDataGenerator, isTokenObject } from "../tokens/guards";
import { normalizeEntitySpec } from "../tokens/entity";

/** Entities whose current value is drawn ($entity and $data), as opposed to fetched history. */
export function collectLiveEntities(option: unknown): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    if (isTokenObject(v)) out.add(v.$entity);
    else if (isDataGenerator(v)) {
      for (const e of v.$data.entities ?? []) out.add(normalizeEntitySpec(e).id);
    } else Object.values(v).forEach(walk);
  };
  walk(option);
  return out;
}

export function shouldUpdateForHassChange(
  hass: HomeAssistant | undefined,
  watchedEntities: Set<string>,
  lastFingerprints: Map<string, string>,
): boolean {
  if (watchedEntities.size === 0) return false;
  if (!hass?.states) return false;

  for (const entityId of watchedEntities) {
    const st = hass.states[entityId];
    const fp = st ? `${st.state}|${st.last_updated}` : "missing";
    const prev = lastFingerprints.get(entityId);
    if (prev !== fp) return true;
  }

  return false;
}

export function snapshotFingerprints(
  hass: HomeAssistant | undefined,
  watchedEntities: Set<string>,
  lastFingerprints: Map<string, string>,
): void {
  if (!hass?.states) return;

  for (const entityId of watchedEntities) {
    const st = hass.states[entityId];
    const fp = st ? `${st.state}|${st.last_updated}` : "missing";
    lastFingerprints.set(entityId, fp);
  }
}
