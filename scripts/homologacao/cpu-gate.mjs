const knownExceptions = {
  'POST /entrar': 'PBKDF2 no login por senha (editor/src/auth.ts:31-35) enquanto o Access estiver desligado',
};

export function cpuGate(route, maximum, vars = {}) {
  if (!(maximum > 10)) return true;
  const message = `${route}: máximo de ${maximum} ms (limite: 10 ms)`;
  const exception = !vars.ACCESS_ISSUER && !vars.ACCESS_AUD && knownExceptions[route];
  console.error(exception ? `Aviso · ${message} · ${exception}` : message);
  return Boolean(exception);
}
