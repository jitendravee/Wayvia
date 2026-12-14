import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const local = path.resolve("data/station-rag/runtime/bin/ollama");
const runners = path.resolve("data/station-rag/runtime/runners");
const child = spawn(existsSync(local) ? local : "ollama", ["serve"], {
  stdio: "inherit",
  env: { ...process.env, ...(existsSync(runners) ? { OLLAMA_RUNNERS_DIR: runners } : {}), OLLAMA_HOST: "127.0.0.1:11434", OLLAMA_NO_CLOUD: "1", OLLAMA_MAX_LOADED_MODELS: "2", OLLAMA_MODELS: path.resolve("data/station-rag/models") },
});
child.on("error", () => { console.error("Install Ollama first (https://ollama.com/download), then run npm run rag:serve."); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
