import "./env.ts";
import { sendDueReminders } from "../lib/reminders.ts";

sendDueReminders().then((result) => {
  console.log(JSON.stringify(result));
  if (result.failed) process.exitCode = 1;
}).catch((error: Error) => {
  console.error(`Traitement des rappels impossible : ${error.message}`);
  process.exitCode = 1;
});
