export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

export type LogSink = (line: string) => void;

// One JSON object per line. Callers must never pass secrets, tokens, PINs or coordinates.
export function createLogger(
  service: string,
  base: LogFields = {},
  sink: LogSink = (line) => console.log(line),
  now: () => Date = () => new Date(),
): Logger {
  const emit = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    sink(JSON.stringify({
      ts: now().toISOString(),
      level,
      service,
      event,
      ...base,
      ...fields,
    }, (_key, value: unknown) => (value instanceof Error ? serializeError(value) : value)));
  };

  return {
    debug: (event, fields) => emit("debug", event, fields),
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
    child: (fields) => createLogger(service, { ...base, ...fields }, sink, now),
  };
}

export function serializeError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: "NonError", message: typeof error === "string" ? error : "unknown" };
}
