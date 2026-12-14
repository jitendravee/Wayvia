import webpush from "web-push";
import { readFile, writeFile, chmod } from "node:fs/promises";
const file = ".env.local";
let env = await readFile(file, "utf8").catch(() => "");
if (!/^VAPID_PRIVATE_KEY=/m.test(env)) {
  const keys = webpush.generateVAPIDKeys();
  env += `\nVAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}\nVAPID_SUBJECT=https://wayvia.xyz\n`;
  await writeFile(file, env, { mode: 0o600 });
  await chmod(file, 0o600);
  console.log(
    "Local notification keys saved to .env.local. Restart the app and worker to load them.",
  );
} else console.log("Notification keys already exist; no changes made.");
