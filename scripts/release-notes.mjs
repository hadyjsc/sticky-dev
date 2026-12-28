import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function fail(message) {
  console.error(`release-notes: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = {
    bundleDir: join(root, "src-tauri", "target", "release", "bundle"),
    changelog: join(root, "CHANGELOG.md"),
    template: join(root, "docs", "RELEASE_NOTES_TEMPLATE.md"),
    outDir: null,
    repository: process.env.GITHUB_REPOSITORY ?? "",
    tag: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg === "--bundle-dir" && value) {
      options.bundleDir = value;
      index += 1;
    } else if (arg === "--changelog" && value) {
      options.changelog = value;
      index += 1;
    } else if (arg === "--template" && value) {
      options.template = value;
      index += 1;
    } else if (arg === "--out-dir" && value) {
      options.outDir = value;
      index += 1;
    } else if (arg === "--repository" && value) {
      options.repository = value;
      index += 1;
    } else if (arg === "--tag" && value) {
      options.tag = value;
      index += 1;
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  options.outDir ??= options.bundleDir;
  return options;
}

function readVersion() {
  const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const tauriConf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  if (packageJson.version !== tauriConf.version) {
    fail(
      `package.json (${packageJson.version}) and tauri.conf.json (${tauriConf.version}) do not match.`,
    );
  }
  return { version: packageJson.version, tauriConf };
}

function repositoryFromEndpoint(tauriConf) {
  const endpoints = tauriConf.plugins?.updater?.endpoints;
  if (!Array.isArray(endpoints)) {
    return "";
  }
  for (const endpoint of endpoints) {
    if (typeof endpoint !== "string") {
      continue;
    }
    const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\//.exec(endpoint);
    if (match) {
      return `${match[1]}/${match[2]}`;
    }
  }
  return "";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function changelogSection(changelog, version) {
  const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\][^\\n]*$`, "m");
  const match = heading.exec(changelog);
  if (!match) {
    fail(`CHANGELOG.md has no "## [${version}]" section. Add release notes before building.`);
  }
  const dateMatch = match[0].match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (!dateMatch) {
    fail(
      `The "## [${version}]" heading in CHANGELOG.md needs a date such as [${version}] - 2026-12-21.`,
    );
  }
  const rest = changelog.slice(match.index + match[0].length);
  const nextHeading = rest.search(/^## /m);
  const body = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
  if (!body) {
    fail(`The "## [${version}]" section in CHANGELOG.md is empty.`);
  }
  return { date: dateMatch[1], body };
}

function findOne(directory, predicate, label) {
  if (!existsSync(directory)) {
    fail(`Missing directory: ${directory}`);
  }
  const names = readdirSync(directory).filter(predicate);
  if (names.length !== 1) {
    fail(`Expected exactly one ${label} in ${directory}, found ${names.length}.`);
  }
  return join(directory, names[0]);
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB (${bytes.toLocaleString("en-US")} bytes)`;
}

const options = parseArgs(process.argv.slice(2));
const { version, tauriConf } = readVersion();
const repository = (options.repository.trim() || repositoryFromEndpoint(tauriConf)).trim();
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
  fail(
    "Set GITHUB_REPOSITORY, pass --repository owner/repo, or configure a GitHub releases updater endpoint in tauri.conf.json.",
  );
}
const tag = options.tag.trim() || `v${version}`;

const changelog = readFileSync(options.changelog, "utf8");
const { date, body } = changelogSection(changelog, version);

const msiDir = join(options.bundleDir, "msi");
const nsisDir = join(options.bundleDir, "nsis");
const msi = findOne(
  msiDir,
  (name) => name.endsWith(".msi") && name.includes(version),
  `.msi installer for ${version}`,
);
const nsis = findOne(
  nsisDir,
  (name) => /-setup\.exe$/i.test(name) && name.includes(version),
  `NSIS setup installer for ${version}`,
);

const msiName = msi.split(/[\\/]/).pop();
const nsisName = nsis.split(/[\\/]/).pop();
for (const name of [msiName, nsisName]) {
  if (!name.includes(version)) {
    fail(`${name} does not contain the app version ${version}.`);
  }
}

function readSignature(installerPath, label) {
  const sigPath = `${installerPath}.sig`;
  if (!existsSync(sigPath)) {
    fail(
      `Missing updater signature for the ${label}: ${sigPath}. Build with createUpdaterArtifacts enabled and TAURI_SIGNING_PRIVATE_KEY set.`,
    );
  }
  const signature = readFileSync(sigPath, "utf8").trim();
  if (!signature) {
    fail(`Updater signature is empty: ${sigPath}`);
  }
  return signature;
}

const msiSignature = readSignature(msi, "MSI installer");
const nsisSignature = readSignature(nsis, "NSIS setup installer");
const msiHash = sha256(msi);
const nsisHash = sha256(nsis);
const values = {
  VERSION: version,
  DATE: date,
  NOTES: body,
  MSI_NAME: msiName,
  MSI_SIZE: formatSize(statSync(msi).size),
  MSI_SHA256: msiHash,
  NSIS_NAME: nsisName,
  NSIS_SIZE: formatSize(statSync(nsis).size),
  NSIS_SHA256: nsisHash,
};

const template = readFileSync(options.template, "utf8");
const rendered = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (whole, key) => {
  if (!(key in values)) {
    fail(`Unknown template placeholder: ${whole}`);
  }
  return values[key];
});

const releaseBaseUrl = `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}`;
const assetUrl = (name) => `${releaseBaseUrl}/${encodeURIComponent(name)}`;
const manifest = {
  version,
  notes: body,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: nsisSignature,
      url: assetUrl(nsisName),
    },
    "windows-x86_64-nsis": {
      signature: nsisSignature,
      url: assetUrl(nsisName),
    },
    "windows-x86_64-msi": {
      signature: msiSignature,
      url: assetUrl(msiName),
    },
  },
};

const checksums = `${msiHash}  ${msiName}\n${nsisHash}  ${nsisName}\n`;
const notesPath = join(options.outDir, "release-notes.md");
const sumsPath = join(options.outDir, "SHA256SUMS.txt");
const manifestPath = join(options.outDir, "latest.json");
writeFileSync(notesPath, rendered);
writeFileSync(sumsPath, checksums);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Wrote ${notesPath}`);
console.log(`Wrote ${sumsPath}`);
console.log(`Wrote ${manifestPath}`);
console.log(`  ${msiName}  ${msiHash}`);
console.log(`  ${nsisName}  ${nsisHash}`);
console.log(`  Update manifest: ${manifest.version} (${releaseBaseUrl})`);
console.log("");
console.log(`For a manual GitHub release (tag ${tag}, marked Latest), upload these assets:`);
console.log(`  ${manifestPath}`);
console.log(`  ${nsis}`);
console.log(`  ${msi}`);
console.log(`Paste ${notesPath} into the release description.`);
