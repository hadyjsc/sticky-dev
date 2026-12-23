import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const files = {
  packageJson: join(root, "package.json"),
  packageLock: join(root, "package-lock.json"),
  cargoToml: join(root, "src-tauri", "Cargo.toml"),
  cargoLock: join(root, "src-tauri", "Cargo.lock"),
  tauriConf: join(root, "src-tauri", "tauri.conf.json"),
};

function read(path) {
  return readFileSync(path, "utf8");
}

function fail(message) {
  console.error(`bump-version: ${message}`);
  process.exit(1);
}

function firstMatch(text, pattern, label) {
  const match = text.match(pattern);
  if (!match) {
    fail(`Could not find ${label}.`);
  }
  return match[2] ?? match[1];
}

function readCargoPackageVersion(text) {
  const section = text.match(/^\[package\][\s\S]*?(?=^\[)/m);
  if (!section) {
    fail("Could not find the [package] section in src-tauri/Cargo.toml.");
  }
  const match = section[0].match(/^version = "([^"]+)"/m);
  if (!match) {
    fail("Could not find the package version in src-tauri/Cargo.toml.");
  }
  return match[1];
}

function readCargoLockVersion(text) {
  const blocks = text.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    if (/^name = "stickydev"$/m.test(block)) {
      const match = block.match(/^version = "([^"]+)"/m);
      if (match) {
        return match[1];
      }
    }
  }
  fail("Could not find the stickydev package in src-tauri/Cargo.lock.");
}

function readPackageLockVersions(text) {
  const matches = [...text.matchAll(/^(\s*)"version": "([^"]+)"/gm)];
  if (matches.length < 2) {
    fail("Could not find the root versions in package-lock.json.");
  }
  return [matches[0][2], matches[1][2]];
}

function readVersions() {
  const packageJson = read(files.packageJson);
  const packageLock = read(files.packageLock);
  const lockVersions = readPackageLockVersions(packageLock);
  return {
    "package.json": [firstMatch(packageJson, /^\s*"version":\s*"([^"]+)"/m, "the version")],
    "package-lock.json": lockVersions,
    "src-tauri/Cargo.toml": [readCargoPackageVersion(read(files.cargoToml))],
    "src-tauri/Cargo.lock": [readCargoLockVersion(read(files.cargoLock))],
    "src-tauri/tauri.conf.json": [
      firstMatch(read(files.tauriConf), /^\s*"version":\s*"([^"]+)"/m, "the version"),
    ],
  };
}

function replaceOnce(text, pattern, replacement, label) {
  const next = text.replace(pattern, replacement);
  if (next === text) {
    fail(`Could not update ${label}.`);
  }
  return next;
}

function updatePackageJson(version) {
  const text = read(files.packageJson);
  const next = replaceOnce(text, /^(\s*"version":\s*")[^"]+(")/m, `$1${version}$2`, "package.json");
  writeFileSync(files.packageJson, next);
}

function updatePackageLock(version) {
  const text = read(files.packageLock);
  let seen = 0;
  const next = text.replace(/^(\s*"version":\s*")[^"]+(")/gm, (line, before, after) => {
    seen += 1;
    return seen <= 2 ? `${before}${version}${after}` : line;
  });
  if (seen < 2) {
    fail("Could not update the root versions in package-lock.json.");
  }
  writeFileSync(files.packageLock, next);
}

function updateCargoToml(version) {
  const text = read(files.cargoToml);
  const section = text.match(/^\[package\][\s\S]*?(?=^\[)/m);
  if (!section) {
    fail("Could not find the [package] section in src-tauri/Cargo.toml.");
  }
  const updated = replaceOnce(
    section[0],
    /^(version = ")[^"]+(")/m,
    `$1${version}$2`,
    "src-tauri/Cargo.toml",
  );
  writeFileSync(files.cargoToml, text.replace(section[0], updated));
}

function updateCargoLock(version) {
  const text = read(files.cargoLock);
  const blocks = text.split(/\r?\n\r?\n/);
  let changed = false;
  const nextBlocks = blocks.map((block) => {
    if (!changed && /^name = "stickydev"$/m.test(block)) {
      changed = true;
      return replaceOnce(
        block,
        /^(version = ")[^"]+(")/m,
        `$1${version}$2`,
        "src-tauri/Cargo.lock",
      );
    }
    return block;
  });
  if (!changed) {
    fail("Could not find the stickydev package in src-tauri/Cargo.lock.");
  }
  writeFileSync(files.cargoLock, nextBlocks.join("\n\n"));
}

function updateTauriConf(version) {
  const text = read(files.tauriConf);
  const next = replaceOnce(
    text,
    /^(\s*"version":\s*")[^"]+(")/m,
    `$1${version}$2`,
    "src-tauri/tauri.conf.json",
  );
  writeFileSync(files.tauriConf, next);
}

function check() {
  const versions = readVersions();
  const all = new Set(Object.values(versions).flat());
  if (all.size !== 1) {
    for (const [file, values] of Object.entries(versions)) {
      console.error(`  ${file}: ${values.join(", ")}`);
    }
    fail("Version files do not agree.");
  }
  const [version] = all;
  console.log(version);
  return version;
}

function bump(next) {
  if (!SEMVER.test(next)) {
    fail(`Expected a strict major.minor.patch version such as 0.2.0, got "${next}".`);
  }
  const before = check();
  if (before === next) {
    fail(`Version is already ${next}.`);
  }
  updatePackageJson(next);
  updatePackageLock(next);
  updateCargoToml(next);
  updateCargoLock(next);
  updateTauriConf(next);
  const after = check();
  if (after !== next) {
    fail("Version check failed after writing files.");
  }
  for (const file of Object.keys(files)) {
    console.log(`${file}: ${before} -> ${next}`);
  }
  console.log("");
  console.log("Next steps:");
  console.log(`  1. Add a "## [${next}] - YYYY-MM-DD" section to CHANGELOG.md.`);
  console.log("  2. Run the test and build gates.");
  console.log("  3. Commit, tag with v" + next + ", and push the tag to run the release workflow.");
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--check") {
  check();
} else if (args.length === 1 && !args[0].startsWith("--")) {
  bump(args[0]);
} else {
  console.error("Usage: node scripts/bump-version.mjs <version>");
  console.error("       node scripts/bump-version.mjs --check");
  process.exit(1);
}
