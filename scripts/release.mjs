// Picks the next version from the commits since the last release, writes it everywhere it is needed, and writes the release notes.
//   node scripts/release.mjs [auto|patch|minor|major]
// auto: a "feat" commit makes a minor release, anything else a patch.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const edit = (file, ...swaps) => { let s = readFileSync(file, 'utf8'); for (const [from, to] of swaps) { if (!from.test(s)) throw new Error(`${file}: nothing matches ${from}`); s = s.replace(from, to); } writeFileSync(file, s); };
const put = (file, text) => { mkdirSync(file.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(file, text); };

const last = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*');
const log = git('log', '--no-merges', '--format=%h%x09%s', ...(last ? [`${last}..HEAD`] : [])).split('\n').filter(Boolean).map((l) => {
  const [sha, subject] = l.split('\t'), m = subject.match(/^(\w+)(?:\(([^)]*)\))?(!)?: (.+)$/);
  return { sha, type: m?.[1] || 'other', scope: m?.[2] || '', breaking: !!m?.[3], text: (m?.[4] || subject).replace(/^./, (c) => c.toUpperCase()) };
}).filter((c) => c.type !== 'release' && !(c.type === 'chore' && c.scope === 'release'));
if (last && !log.length) console.log(`Nothing has changed since ${last}. Releasing anyway, for a store that was just set up.`);

const old = JSON.parse(readFileSync('package.json')).version.split('.').map(Number), ask = process.argv[2] || 'auto';
if (!['auto', 'patch', 'minor', 'major'].includes(ask)) throw new Error(`Unknown kind of release: ${ask}`);
const kind = ask !== 'auto' ? ask : log.some((c) => c.type === 'feat' || c.breaking) ? 'minor' : 'patch';
const version = (kind === 'major' ? [old[0] + 1, 0, 0] : kind === 'minor' ? [old[0], old[1] + 1, 0] : [old[0], old[1], old[2] + 1]).join('.');
const manifest = 'android/AndroidManifest.xml', code = +readFileSync(manifest, 'utf8').match(/versionCode="(\d+)"/)[1] + 1;

edit('package.json', [/"version": "[^"]+"/, `"version": "${version}"`]);
edit('package-lock.json', [/"version": "[^"]+"/, `"version": "${version}"`], [/("packages": \{\s*"": \{\s*"name": "dingus",\s*"version": )"[^"]+"/, `$1"${version}"`]);
edit(manifest, [/versionCode="\d+"/, `versionCode="${code}"`], [/versionName="[^"]+"/, `versionName="${version}"`]);
edit('ios/Dingus.xcodeproj/project.pbxproj', [/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${code};`], [/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`]);

// GitHub gets everything. The app stores get what changes for someone using their edition.
const of = (...t) => log.filter((c) => t.includes(c.type)), list = (l) => l.map((c) => `- ${c.text} (${c.sha})`).join('\n');
const repo = process.env.GITHUB_REPOSITORY || 'doyled-it/dingus', known = ['feat', 'fix', 'perf'];
put('build/notes.md', [
  of('feat').length && `## New\n\n${list(of('feat'))}`, of('fix', 'perf').length && `## Fixed\n\n${list(of('fix', 'perf'))}`,
  log.some((c) => !known.includes(c.type)) && `## Behind the scenes\n\n${list(log.filter((c) => !known.includes(c.type)))}`,
  `## Which file\n\n- **Android:** \`Dingus-${version}.apk\`. Or add the [F-Droid repository](https://dingus.doyled-it.com) and get updates by themselves.\n- **iPhone:** \`Dingus-${version}-unsigned.ipa\`, which needs a sideloading app that signs it for you.`,
  last && `[Every change since ${last}](https://github.com/${repo}/compare/${last}...v${version})`
].filter(Boolean).join('\n\n') + '\n');
const short = (l, max) => { let s = ''; for (const c of l) { const line = `- ${c.text}\n`; if (s.length + line.length > max) break; s += line; } return s || '- Small fixes\n'; };
const people = [...of('feat'), ...of('fix', 'perf')].filter((c) => c.scope !== 'site'), stores = people.filter((c) => c.scope !== 'youtube' && !/youtube|f-?droid|github|website/i.test(c.text));
put(`fastlane/metadata/android/en-US/changelogs/${code}.txt`, short(people.filter((c) => c.scope !== 'store'), 480));
put('fastlane/play/en-US/changelogs/default.txt', short(stores, 480));
put('fastlane/appstore/en-US/release_notes.txt', short(stores, 3500));

console.log(`${last || 'first release'} -> v${version} (${code}), ${kind}, ${log.length} commits`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ncode=${code}\n`);
