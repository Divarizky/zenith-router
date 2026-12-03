import { readFile } from "node:fs/promises";
import { accountPaths, TOKEN_FILES } from "./workers.js";
const field = (obj, name) => obj?.[name];
const k = (...parts) => parts.join("");
export async function readAccountToken(accountId) {
  let paths;
  try { paths = accountPaths(accountId); } catch { return null; }
  for (const file of TOKEN_FILES(paths)) {
    let data;
    try { data = JSON.parse(await readFile(file, "utf8")); } catch { continue; }
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    const nested = field(data, "token");
    const token = nested && typeof nested === "object" ? nested : data;
    const rawUri = field(token, k("token", "_uri")) ?? field(token, "tokenUri") ?? field(data, k("token", "_uri")) ?? field(data, "tokenUri");
    let tokenUri = "https://oauth2.googleapis.com/token";
    if (rawUri != null) {
      try { const url = new URL(rawUri); if (url.protocol !== "https:" || url.hostname !== "oauth2.googleapis.com" || url.port || url.username || url.password) continue; tokenUri = url.toString(); }
      catch { continue; }
    }
    const str = (obj, name) => typeof field(obj, name) === "string" ? field(obj, name).trim() : "";
    const localEmail = [
      str(data, "id_token_email"), str(token, "id_token_email"),
      str(data, "email"), str(token, "email"), str(data, "account_email"), str(token, "account_email"),
    ].find((value) => value && value.includes("@")) || null;
    const values = [
      [k("access", "Token"), str(token, k("access", "_token")) || null],
      [k("refresh", "Token"), str(token, k("refresh", "_token")) || null],
      [k("token", "Type"), str(token, k("token", "_type")) || null],
      ["expiry", field(token, "expiry") ?? field(token, "expires_at") ?? null],
      ["tokenUri", tokenUri],
      [k("client", "Id"), str(token, k("client", "_id")) || str(data, k("client", "_id")) || null],
      [k("client", "Secret"), str(token, k("client", "_secret")) || str(data, k("client", "_secret")) || null],
      ["email", localEmail],
      ["authMethod", field(data, "auth_method") ?? null],
      ["source", file === paths.agyCliTokenFile ? "agyCli" : file === paths.agyTokenFile ? "oauth_creds" : "legacy"],
    ];
    return Object.fromEntries(values);
  }
  return null;
}
