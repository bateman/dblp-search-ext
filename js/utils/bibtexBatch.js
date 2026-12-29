/**
 * @file bibtexBatch.js
 * @description Prepare a page selection for clipboard or file export.
 */
import { buildBibtexFilename } from "./bibtex.js";

// Keep the first occurrence. BibTeX keys (and some file systems) can be
// case-insensitive. A later entry may already own the first suggested suffix.
function uniqueName(base, used, reserved) {
  let name = base;
  let suffix = 2;
  if (used.has(base.toLowerCase())) {
    do {
      name = base + "-" + suffix++;
    } while (used.has(name.toLowerCase()) || reserved.has(name.toLowerCase()));
  }
  used.add(name.toLowerCase());
  return name;
}

function uniqueEntries(entries) {
  const reserved = new Set(entries.map(({ citationKey }) => citationKey.toLowerCase()));
  const used = new Set();
  return entries.map(({ data, citationKey }) => {
    const key = uniqueName(citationKey, used, reserved);
    if (key === citationKey) return { data, citationKey };
    // Only the key in the entry header changes, never a matching field value.
    const start = data.indexOf(citationKey, data.indexOf("{") + 1);
    const renamed = data.slice(0, start) + key + data.slice(start + citationKey.length);
    return { data: renamed, citationKey: key };
  });
}

/**
 * Fetch through the popup's normal background request and formatting path.
 * Request one entry at a time, so a failure (or closing the popup) does not
 * leave the rest of the selection queued on the shared dblp rate limiter.
 * Finish preparation before touching the clipboard or starting any downloads.
 */
export async function prepareBibtexBatch(urls, fetchEntry, onProgress, signal) {
  const entries = [];
  for (const url of urls) {
    signal?.throwIfAborted();
    onProgress(entries.length + 1, urls.length);
    const { data } = await fetchEntry(url);
    signal?.throwIfAborted();
    const text = typeof data === "string" ? data.trim() : "";
    // With key renaming off a valid entry may have a non-DBLP key.
    const match = /^@\w+\s*\{\s*([^,\s{}]+)\s*,/.exec(text);
    if (!match) {
      throw new Error("Invalid BibTeX entry in the selection.");
    }
    entries.push({ data: text, citationKey: match[1] });
  }
  return uniqueEntries(entries);
}

export function joinBibtexEntries(entries) {
  return entries.map(({ data }) => data + "\n").join("\n");
}

/** Produce the same content as Copy selected, in one file or one per row. */
export function buildBibtexFiles(entries, separate) {
  if (!entries.length) {
    return [];
  }
  if (!separate && entries.length > 1) {
    return [{ filename: "dblp.bib", data: joinBibtexEntries(entries) }];
  }
  const names = entries.map(({ citationKey }) => buildBibtexFilename(citationKey).slice(0, -4));
  const reserved = new Set(names.map((name) => name.toLowerCase()));
  const used = new Set();
  return entries.map(({ data }, i) => ({
    filename: uniqueName(names.at(i), used, reserved) + ".bib",
    data: data + "\n",
  }));
}
