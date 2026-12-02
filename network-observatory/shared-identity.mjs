/** The same service identity is used on every startup for a given Monitor node. */
export function observationIdentity(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const hex = id.toString(16).padStart(16, "0");
  return `00000000-${hex.slice(0, 4)}-4000-8000-${hex.slice(4)}`;
}

export function monitorNodeId(value) {
  if (typeof value !== "string") return null;
  if (/^[1-9]\d*$/.test(value)) {
    const id = Number(value);
    return observationIdentity(id) ? id : null;
  }
  const wire = /^00000000-([a-f0-9]{4})-4000-8000-([a-f0-9]{12})$/.exec(value);
  if (!wire) return null;
  const id = Number.parseInt(wire[1] + wire[2], 16);
  return observationIdentity(id) === value ? id : null;
}
