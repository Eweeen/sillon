import "./env.ts";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const [mode, ...args] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const next = spawn(process.execPath, [require.resolve("next/dist/bin/next"), mode, ...args], { stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => next.kill(signal));

next.once("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
next.once("exit", (code) => process.exit(code ?? 0));
