import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

const existing = process.env.VOICEDESK_ENCRYPTION_KEY;
if (existing && !/^[a-f0-9]{64}$/i.test(existing)) {
  console.error("VOICEDESK_ENCRYPTION_KEY must contain 64 hexadecimal characters.");
  process.exitCode = 1;
} else if (existing) {
  console.log("The local encryption key is already configured.");
} else {
  try {
    await writeFile(new URL("../.env.local", import.meta.url),
      "# Local VoiceDesk encryption key. Keep this file private.\nVOICEDESK_ENCRYPTION_KEY=" +
      randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 });
    console.log("Created a local encryption key in .env.local.");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    console.error(".env.local already exists. Add VOICEDESK_ENCRYPTION_KEY there without replacing your other settings.");
    process.exitCode = 1;
  }
}
