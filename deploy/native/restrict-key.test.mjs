import { createHash } from "node:crypto"
import { test } from "node:test"
import assert from "node:assert/strict"
import { restrictKey } from "./restrict-key.mjs"
test("only change the uniquely identified forced command", () => {
  const encoded = Buffer.from("fixture").toString("base64")
  const fp =
    "SHA256:" +
    createHash("sha256").update("fixture").digest("base64").replace(/=+$/, "")
  const row =
    'restrict,from="127.0.0.1",command="/usr/local/libexec/ssh-deploy" ssh-ed25519 ' +
    encoded +
    " test"
  const text = "# comment\n" + row + "\nssh-ed25519 YWJj other\n"
  assert.equal(
    restrictKey(text, fp),
    text.replace("ssh-deploy", "azerothcms-prepare")
  )
  for (const invalid of [
    row + "\n" + row,
    row.replace("restrict,", ""),
    "# " + row,
    "",
  ])
    assert.throws(() => restrictKey(invalid, fp))
})
