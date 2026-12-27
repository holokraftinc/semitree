/**
 * Writes the licence texts of every library in the website's pages to <out>/chip-lab/licences/libraries.txt, which
 * the Third-Party Notices page links. MIT and its like ask for their notice to go along with every copy of the
 * program, and a page that contains a library is a copy. The list is what webpack put into the pages
 * (list-packages.mjs), so a new library is included without anyone having to remember it.
 *
 *   node scripts/legal/write-notices.mjs [out]      (after next build)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const out = process.argv[2] ?? "out";
const list = ".next/packages.json";
if (!existsSync(list)) {
  console.error(`No ${list}. Run the build first.`);
  process.exit(2);
}
const MIT = readFileSync("node_modules/react/LICENSE", "utf8").split(/(?=Permission is hereby granted)/)[1].trim();
const LICENCE_FILE = /^(licen[cs]e|copying|notice|copyright|unlicense)/i;

const json = (folder) => (existsSync(join(folder, "package.json")) ? JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) : {});
const libraries = new Map();
for (const folder of JSON.parse(readFileSync(list, "utf8"))) {
  const p = json(folder);
  const inNext = /[\\/]next[\\/]dist[\\/]compiled[\\/](.+)$/.exec(folder)?.[1];
  const version = p.version ?? (inNext ? `(as included in Next.js ${json("node_modules/next").version})` : "");
  // Next.js renames its copies ("react-builtin") and leaves their licence out of package.json; the text is there.
  const name = inNext?.replace(/\\/g, "/") ?? p.name;
  const files = readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile() && LICENCE_FILE.test(e.name));
  const repository = (typeof p.repository === "string" ? p.repository : p.repository?.url)?.replace(/^(git\+)?(ssh:\/\/git@|git:\/\/|https?:\/\/)/, "https://").replace(/\.git$/, "");
  libraries.set(`${name} ${version}`.trim(), {
    licence: typeof p.license === "string" ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type).join(" OR ")),
    author: typeof p.author === "string" ? p.author.replace(/\s*[<(].*/, "") : p.author?.name,
    source: (repository && !repository.includes(":") ? `https://github.com/${repository}` : repository) ?? p.homepage ?? `https://www.npmjs.com/package/${name}`,
    texts: files.map((f) => readFileSync(join(folder, f.name), "utf8").trim()),
  });
}

const line = "=".repeat(100);
const texts = new Map();
const without = [];
for (const [name, l] of libraries) {
  if (!l.texts.length) without.push([name, l]);
  for (const text of l.texts) {
    const key = text.replace(/\s+/g, " ");
    if (!texts.has(key)) texts.set(key, { text, of: [] });
    texts.get(key).of.push(name);
  }
}
const unknown = without.filter(([, l]) => !l.licence).map(([name]) => name);
if (unknown.length) {
  console.error(`No licence found for: ${unknown.join(", ")}. Find it out before publishing.`);
  process.exit(1);
}
const file = join(out, "chip-lab/licences/libraries.txt");
mkdirSync(dirname(file), { recursive: true });
writeFileSync(
  file,
  [
    "Libraries in the pages of the Semitree website, with their licences. The engines of Chip Lab are listed at /chip-lab/licences/.\n",
    ...[...libraries].map(([name, l]) => `${name} · ${l.licence ?? "see its text"} · ${l.source}`),
    ...[...texts.values()].flatMap(({ text, of }) => [`\n${line}\n${of.join(", ")}\n${line}\n`, text]),
    `\n${line}\nLibraries that come without a licence file. Each is under the licence its own description names.\n${line}\n`,
    ...without.map(([name, l]) => `${name}, © ${l.author ?? "its authors"} · ${l.licence} · ${l.source}`),
    `\nThe MIT licence, for those of them that name it:\n\n${MIT}\n`,
  ].join("\n"),
);
console.log(`Third-party notices: ${libraries.size} libraries, ${without.length} without a licence file (${without.map(([n, l]) => `${n}: ${l.licence}`).join("; ")}).`);
