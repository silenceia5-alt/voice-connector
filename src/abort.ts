/** Error de cancelación (barge-in o turno reemplazado). */
export function abortError(reason = 'cancelado'): Error {
  const error = new Error(reason);
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
