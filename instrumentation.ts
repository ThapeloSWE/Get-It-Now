export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { EnvError, loadServerEnv } = await import("./lib/server/env.ts");
  try {
    loadServerEnv(process.env);
  } catch (error) {
    if (!(error instanceof EnvError) || process.env.NODE_ENV !== "development") throw error;
    console.warn(`Development server: checkout is unavailable. ${error.message}`);
  }
}
