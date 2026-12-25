import { createHash } from "node:crypto"
import {
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
  realpathSync,
} from "node:fs"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"

// Preserve all unrelated lines and all existing options, including source restrictions.
export function restrictKey(text, fingerprint) {
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint))
    throw Error("Expected SHA256 public fingerprint")
  let matches = 0
  const result = text
    .split("\n")
    .map((line) => {
      if (/^\s*#/.test(line)) return line
      const match = line.match(
        /(?:^|\s)(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))\s+([A-Za-z0-9+/=]+)(?:\s|$)/
      )
      if (!match) return line
      const digest = createHash("sha256")
        .update(Buffer.from(match[1], "base64"))
        .digest("base64")
        .replace(/=+$/, "")
      if ("SHA256:" + digest !== fingerprint) return line
      matches++
      const options = line.slice(0, match.index).trim()
      if (
        !/(^|,)restrict(,|$)/.test(options) ||
        !/(^|,)command="\/usr\/local\/libexec\/[a-zA-Z0-9._-]+"(,|$)/.test(
          options
        )
      )
        throw Error("Review existing forced command and restrict option")
      return line.replace(
        /command="\/usr\/local\/libexec\/[a-zA-Z0-9._-]+"/,
        'command="/usr/local/libexec/azerothcms-prepare"'
      )
    })
    .join("\n")
  if (matches !== 1) throw Error("Expected exactly one matching key")
  return result
}
if (import.meta.main) {
  if (userInfo().username !== "azdeploy" || process.argv.length !== 3)
    throw Error("Run as azdeploy with old CI public fingerprint")
  const path = join(homedir(), ".ssh", "authorized_keys")
  const stat = lstatSync(path)
  if (
    realpathSync(path) !== path ||
    !stat.isFile() ||
    stat.uid !== process.getuid() ||
    stat.nlink !== 1 ||
    stat.mode & 0o022
  )
    throw Error("Review key file permissions")
  const original = readFileSync(path, "utf8")
  const updated = restrictKey(original, process.argv[2])
  if (updated !== original) {
    const tmp = path + ".prepare"
    writeFileSync(tmp, updated, { flag: "wx", mode: 0o600 })
    if (original !== readFileSync(path, "utf8"))
      throw Error("Concurrent key update")
    renameSync(tmp, path)
  }
}
