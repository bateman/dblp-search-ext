import { describe, it, expect, vi } from "vitest";
import { processBibtexData } from "../../js/utils/bibtex.js";
import {
  prepareBibtexBatch,
  buildBibtexFiles,
  joinBibtexEntries,
} from "../../js/utils/bibtexBatch.js";

function entry(key) {
  return { data: "@article{" + key + ",\n  title = {" + key + "}\n}", citationKey: key };
}

describe("prepareBibtexBatch", () => {
  it("fetches in selection order with at most one request in flight", async () => {
    const progress = vi.fn();
    const started = [];
    let active = 0;
    const entries = await prepareBibtexBatch(["b", "a"], async (key) => {
      started.push(key);
      active++;
      await Promise.resolve();
      expect(active).toBe(1);
      active--;
      return entry(key);
    }, progress);
    expect(entries).toEqual([entry("b"), entry("a")]);
    expect(started).toEqual(["b", "a"]);
    expect(progress.mock.calls).toEqual([[1, 2], [2, 2]]);
  });

  it("stops at the first failure without preparing a partial export", async () => {
    const fetchEntry = vi.fn().mockResolvedValueOnce(entry("one"))
      .mockRejectedValueOnce(new Error("offline"));
    await expect(prepareBibtexBatch(["one", "two", "three"], fetchEntry, vi.fn()))
      .rejects.toThrow("offline");
    expect(fetchEntry).toHaveBeenCalledTimes(2);
  });

  it("discards a pending result after cancellation and skips the rest of the queue", async () => {
    const controller = new AbortController();
    const fetchEntry = vi.fn(async () => {
      controller.abort();
      return entry("one");
    });
    await expect(prepareBibtexBatch(["one", "two"], fetchEntry, vi.fn(), controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(fetchEntry).toHaveBeenCalledTimes(1);
  });

  it.each(["", "not BibTeX", "@article{, title = {No key}}"])(
    "rejects an invalid entry even with renaming off (%s)",
    async (data) => {
      await expect(prepareBibtexBatch(["bad"], () => ({ data }), vi.fn()))
        .rejects.toThrow("Invalid BibTeX");
    }
  );

  it("distinguishes matching custom keys without changing fields or reserved suffixes", async () => {
    const keys = ["Smith", "smith", "smith-2", "Smith"];
    const entries = await prepareBibtexBatch(keys, entry, vi.fn());
    expect(entries.map((e) => e.citationKey)).toEqual(["Smith", "smith-3", "smith-2", "Smith-4"]);
    expect(entries[1].data).toBe("@article{smith-3,\n  title = {smith}\n}");
    expect(entries[2]).toEqual(entry("smith-2"));
  });

  it("combines the same key and field preferences as single-row exports", async () => {
    const options = { keyRenaming: true, citationKeyFields: ["author", "year"], removeUrl: true };
    const entries = await prepareBibtexBatch(["A", "B"], (suffix) => processBibtexData(
      "@article{DBLP:journals/tse/Smith" + suffix + "21,\n  year = {2021},\n  url = {https://dblp.org/}\n}",
      options
    ), vi.fn());
    expect(entries.map((e) => e.citationKey)).toEqual(["smith2021", "smith2021-2"]);
    expect(joinBibtexEntries(entries)).not.toContain("url =");
  });
});

describe("BibTeX batch output", () => {
  it("uses one blank line between entries and a final newline for clipboard and file", async () => {
    const entries = await prepareBibtexBatch(["a", "b"], (key) => ({
      data: "\n" + entry(key).data + " \r\n",
    }), vi.fn());
    const block = entry("a").data + "\n\n" + entry("b").data + "\n";
    expect(joinBibtexEntries(entries)).toBe(block);
    expect(buildBibtexFiles(entries, false)).toEqual([{ filename: "dblp.bib", data: block }]);
  });

  it("keeps per-paper filenames safe and distinct after sanitizing the keys", () => {
    const entries = [entry("DBLP:x/y"), entry("DBLP:x:y"), entry("DBLP_x_y-2")];
    const files = buildBibtexFiles(entries, true);
    expect(files.map((file) => file.filename))
      .toEqual(["DBLP_x_y.bib", "DBLP_x_y-3.bib", "DBLP_x_y-2.bib"]);
    expect(files.map((file) => file.data)).toEqual(entries.map((e) => e.data + "\n"));
  });

  it("uses the usual filename for a single selection and creates no empty files", () => {
    for (const separate of [true, false]) {
      expect(buildBibtexFiles([entry("paper")], separate)[0].filename).toBe("paper.bib");
      expect(buildBibtexFiles([], separate)).toEqual([]);
    }
  });
});
