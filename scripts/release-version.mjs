import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const check = args[0] === '--check';
if (check) args.shift();
const [version] = args;
const date = /^(\d{4})(0[1-9]|1[0-2])\.(0[1-9]|[12]\d|3[01])\.([1-9]\d?)$/.exec(version);
if (args.length !== 1 || !date) {
  console.error('Usage: scripts/release-version.sh [--check] YYYYMM.DD.N (daily release 1–99)');
  process.exit(2);
}

const [, year, month, day, sequence] = date;
const daysInMonth = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
const appleMonth = (Number(year) - 2000) * 12 + Number(month);
if (Number(day) > daysInMonth || appleMonth < 1 || appleMonth > 9999) {
  console.error('Invalid calendar date or date outside the supported macOS build-number range: ' + version);
  process.exit(2);
}

// npm, Cargo and Tauri require SemVer numeric components without leading zeroes.
const semver = year + month + '.' + Number(day) + '.' + sequence;
const appleBuild = appleMonth + '.' + Number(day) + '.' + sequence;

// Validate every input before touching any file. Keep unrelated manifest formatting.
function field(text, pattern, value, file) {
  if (!pattern.test(text)) throw new Error('Missing version field in ' + file);
  return text.replace(pattern, (_, prefix, oldValue) => {
    if (check && oldValue !== value) throw new Error(file + ' says ' + oldValue + ', expected ' + value);
    return prefix + value;
  });
}
const publicFile = readFileSync('VERSION', 'utf8').replace(/\r\n$/, '\n');
if (check && publicFile !== version + '\n') throw new Error('VERSION must contain ' + version + ' and a newline');

// Patterns stop before the closing delimiter so replacement preserves it.
const jsonVersion = /^(  "version": ")([^"]+)/m;
const fields = {
  'package.json': [[jsonVersion, semver]],
  'package-lock.json': [[jsonVersion, semver], [/^(    "": \{\r?\n      "name": "agent-mcr",\r?\n      "version": ")([^"]+)/m, semver]],
  'src-tauri/tauri.conf.json': [[jsonVersion, semver]],
  'src-tauri/Cargo.toml': [[/^(\[package\]\r?\nname = "agent-mcr"\r?\nversion = ")([^"]+)/m, semver]],
  'src-tauri/Cargo.lock': [[/^(name = "agent-mcr"\r?\nversion = ")([^"]+)/m, semver]],
  'src-tauri/Info.plist': [
    [/(<key>CFBundleShortVersionString<\/key>\s*<string>)([^<]+)/, version],
    [/(<key>CFBundleVersion<\/key>\s*<string>)([^<]+)/, appleBuild],
  ],
};
const updates = [];
for (const [file, entries] of Object.entries(fields)) {
  const original = readFileSync(file, 'utf8');
  let updated = original;
  for (const [pattern, value] of entries) updated = field(updated, pattern, value, file);
  if (updated !== original) updates.push([file, updated]);
}
if (!check) {
  for (const [file, content] of updates) writeFileSync(file, content);
  if (publicFile !== version + '\n') writeFileSync('VERSION', version + '\n');
}
console.log((check ? 'Verified ' : 'Set ') + version + ' (package ' + semver + ', macOS build ' + appleBuild + ').');
