export const CUSTOM_TIME_CONTROLS = Object.freeze([
  Object.freeze({ id: 'none', label: 'Sans pendule', initialMs: null, incrementMs: 0 }),
  Object.freeze({ id: '5+0', label: '5 min', initialMs: 5 * 60 * 1000, incrementMs: 0 }),
  Object.freeze({ id: '10+0', label: '10 min', initialMs: 10 * 60 * 1000, incrementMs: 0 }),
  Object.freeze({ id: '15+10', label: '15 min + 10 s', initialMs: 15 * 60 * 1000, incrementMs: 10000 }),
  Object.freeze({ id: '30+0', label: '30 min', initialMs: 30 * 60 * 1000, incrementMs: 0 })
]);

const BY_ID = new Map(CUSTOM_TIME_CONTROLS.map((control) => [control.id, control]));

export function getTimeControl(id, fallbackId = '10+0') {
  return BY_ID.get(id) ?? BY_ID.get(fallbackId) ?? CUSTOM_TIME_CONTROLS[0];
}

export function timeControlLabel(control) {
  if (!control?.initialMs) return '-';
  return `${Math.round(control.initialMs / 60000)}+${Math.round((control.incrementMs ?? 0) / 1000)}`;
}

export function listTimeControls() {
  return CUSTOM_TIME_CONTROLS.map((control) => ({ ...control }));
}