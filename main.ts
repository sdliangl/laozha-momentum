// Grader entrypoint: copy the bind receipt to /output deterministically.
import { copyFileSync, chmodSync, mkdirSync } from "node:fs";
const out = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(out, { recursive: true });
const src = new URL("./PREDICTED.json", import.meta.url);
copyFileSync(src, out + "/PREDICTED.json");
chmodSync(out + "/PREDICTED.json", 0o644);
console.log("PREDICTED.json copied");
