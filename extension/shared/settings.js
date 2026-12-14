export const delays = [0, 500, 1000, 2000, 3000, 5000, 10000];

export const defaults = Object.freeze({
  enabled: true, mode: 'smart', youtube: true, spotify: true, soundcloud: true,
  autoResume: true, delay: 1000
});

export function validSetting(key, value) {
  if (!Object.hasOwn(defaults, key)) return false;
  if (key === 'mode') return ['smart', 'exclusive'].includes(value);
  if (key === 'delay') return delays.includes(value);
  return typeof value === 'boolean';
}

export function readSettings(input) {
  const settings = { ...defaults };
  for (const key of Object.keys(settings)) {
    if (validSetting(key, input?.[key])) settings[key] = input[key];
  }
  return settings;
}
