import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
const db = new DatabaseSync("C:/Users/Administrator/.local/share/opencode/opencode.db", { readOnly: true });
const m = db.prepare("SELECT data FROM session_message WHERE id = ?").get("msg_273a98ce9001kR4NDG2VvJVdps");
const data = JSON.parse(m.data);
writeFileSync("C:/Users/Administrator/AppData/Local/Temp/user-attached.jpg", Buffer.from(data.files[0].data, "base64"));
console.log("wrote", data.files[0].data.length);
