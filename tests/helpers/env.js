export function baseEnv(overrides = {}) {
  return {
    NODE_ENV: 'test',
    JWT_SECRET: 'a'.repeat(48),
    PORT: '4100',
    ...overrides
  };
}

export function silentLogger() {
  return {
    info() {},
    alert() {},
    error() {},
    fatal() {}
  };
}
