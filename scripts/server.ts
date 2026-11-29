import "./env.ts";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { startAutomaticJobs } from "../lib/automatic-jobs.ts";

const [mode, ...args] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const next = spawn(process.execPath, [require.resolve("next/dist/bin/next"), mode, ...args], { stdio: "inherit" });
const stopJobs = process.env.SILLON_AUTO_JOBS === "0" ? () => {} : startAutomaticJobs();

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
  stopJobs();
  next.kill(signal);
});

next.once("error", (error) => {
  stopJobs();
  console.error(error.message);
  process.exit(1);
});
next.once("exit", (code) => {
  stopJobs();
  process.exit(code ?? 0);
});
