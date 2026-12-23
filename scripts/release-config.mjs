import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function fail(message) {
  console.error(`release-config: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = {
    out: join(root, "src-tauri", "tauri.release.conf.json"),
    repository: process.env.GITHUB_REPOSITORY ?? "",
    endpoint: "",
    requireCert: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg === "--out" && value) {
      options.out = value;
      index += 1;
    } else if (arg === "--repository" && value) {
      options.repository = value;
      index += 1;
    } else if (arg === "--endpoint" && value) {
      options.endpoint = value;
      index += 1;
    } else if (arg === "--require-cert") {
      options.requireCert = true;
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const pubkey = (process.env.STICKYDEV_UPDATER_PUBKEY ?? "").trim();
if (!pubkey) {
  fail(
    "STICKYDEV_UPDATER_PUBKEY is required. Set it to the public key from `tauri signer generate`.",
  );
}

const thumbprint = (process.env.STICKYDEV_CERT_THUMBPRINT ?? "").trim().toUpperCase();
if (options.requireCert && !thumbprint) {
  fail("STICKYDEV_CERT_THUMBPRINT is required for signed release builds.");
}
if (thumbprint && !/^[0-9A-F]{40}$/.test(thumbprint)) {
  fail("STICKYDEV_CERT_THUMBPRINT must be a 40-character SHA-1 certificate thumbprint.");
}

let endpoint = options.endpoint.trim();
if (!endpoint) {
  const repository = options.repository.trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    fail(
      "Set GITHUB_REPOSITORY or pass --repository owner/repo, or pass --endpoint with the update manifest URL.",
    );
  }
  endpoint = `https://github.com/${repository}/releases/latest/download/latest.json`;
}

let parsedEndpoint;
try {
  parsedEndpoint = new URL(endpoint);
} catch {
  fail(`Invalid updater endpoint URL: ${endpoint}`);
}
if (parsedEndpoint.protocol !== "https:") {
  fail(`Updater endpoint must use HTTPS: ${endpoint}`);
}

const config = {
  plugins: {
    updater: {
      pubkey,
      endpoints: [endpoint],
    },
  },
  ...(thumbprint
    ? {
        bundle: {
          windows: {
            certificateThumbprint: thumbprint,
            digestAlgorithm: "sha256",
            timestampUrl: "http://timestamp.digicert.com",
          },
        },
      }
    : {}),
};

const outPath = resolve(options.out);
writeFileSync(outPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Wrote ${outPath}`);
console.log(`  Updater endpoint: ${endpoint}`);
console.log(
  thumbprint
    ? `  Signing certificate: ${thumbprint}`
    : "  Signing certificate: not set (unsigned build)",
);
