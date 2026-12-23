// Packs plugins/<name>, copies the zip and icon into the repo, upserts its entry in index.json,
// and deletes the plugin's older zips (index.json only references the latest; git history keeps them).
// Usage: node scripts/release.mjs <plugin-dir-name> [owner/repo]   (repo defaults to $GITHUB_REPO)
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { extname, join } from "node:path"

const [name, repoArg] = process.argv.slice(2)
const repo = repoArg ?? process.env.GITHUB_REPO
if (!name || !repo) {
  console.error("Usage: node scripts/release.mjs <plugin-dir-name> <owner/repo>")
  process.exit(1)
}

const rawBase = `https://raw.githubusercontent.com/${repo}/main`
const caye = existsSync("caye.exe") ? "./caye.exe" : "caye"
const dir = join("plugins", name)
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"))

// Capability is not in the manifest; infer it from the provider suffix.
const capabilityBySuffix = { catalog: "metadata", source: "source" }
const capabilities = [
  ...new Set(manifest.providers.map((p) => capabilityBySuffix[p.id.split(":")[1]]).filter(Boolean)),
]

mkdirSync("zips", { recursive: true })
mkdirSync("icons", { recursive: true })

const zipName = `${manifest.id}-${manifest.version}.zip`
execFileSync(caye, ["package", "pack", "--dir", dir, "--out", join("zips", zipName)], { stdio: "inherit" })
const digest = createHash("sha256").update(readFileSync(join("zips", zipName))).digest("hex")

let icon
if (manifest.icon) {
  const iconName = `${manifest.id}${extname(manifest.icon)}`
  copyFileSync(join(dir, manifest.icon), join("icons", iconName))
  icon = `${rawBase}/icons/${iconName}`
}

const release = {
  pluginId: manifest.id,
  name: manifest.name,
  version: manifest.version,
  url: `${rawBase}/zips/${zipName}`,
  digest,
  publisher: manifest.publisher,
  sdk: manifest.sdk,
  notes: manifest.releaseNotes ?? "",
  description: manifest.description ?? "",
  languages: manifest.languages,
  tags: manifest.tags,
  capabilities,
  icon,
}

const index = existsSync("index.json")
  ? JSON.parse(readFileSync("index.json", "utf8"))
  : { publisher: manifest.publisher, releases: [] }
index.releases = [...index.releases.filter((r) => r.pluginId !== manifest.id), release]
writeFileSync("index.json", JSON.stringify(index, null, 2) + "\n")
console.log(`Released ${manifest.id}@${manifest.version} (${digest})`)

const escapedId = manifest.id.replace(/\./g, "\\.")
const olderZip = new RegExp(`^${escapedId}-\\d+\\.\\d+\\.\\d+.*\\.zip$`)
for (const file of readdirSync("zips")) {
  if (olderZip.test(file) && file !== zipName) rmSync(join("zips", file))
}
