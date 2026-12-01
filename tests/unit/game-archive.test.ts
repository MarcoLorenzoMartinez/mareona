import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveInitialArchiveMonth } from "../../src/components/games/game-archive-utils.ts";

describe("Game Archive Calendar Month Resolution", () => {
  it("opens on the current month when selectedDate matches todayDate (Dec / Jan rollover)", () => {
    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "2026-12-01",
        todayDate: "2026-12-01",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2026, viewMonth: 11 }
    );

    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "2027-01-01",
        todayDate: "2027-01-01",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2027, viewMonth: 0 }
    );
  });

  it("opens on the selected historical challenge month when within [epochDate, todayDate]", () => {
    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "2026-11-18",
        todayDate: "2027-01-01",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2026, viewMonth: 10 }
    );
  });

  it("falls back to todayDate month (never hardcoded November 2026) when selectedDate is invalid or out of range", () => {
    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "invalid",
        todayDate: "2027-01-05",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2027, viewMonth: 0 }
    );

    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "2026-10-01",
        todayDate: "2026-12-01",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2026, viewMonth: 11 }
    );

    assert.deepEqual(
      resolveInitialArchiveMonth({
        selectedDate: "2027-03-01",
        todayDate: "2026-12-01",
        epochDate: "2026-11-13",
      }),
      { viewYear: 2026, viewMonth: 11 }
    );
  });

  it("mounts dialog state freshly when opened so stale SSR dates cannot pin an old month", () => {
    const modalSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/games/game-archive-modal.tsx"),
      "utf8"
    );
    assert.doesNotMatch(modalSource, /\?\s*10\s*:/);
    assert.doesNotMatch(modalSource, /\|\|\s*2026/);
    assert.match(modalSource, /resolveInitialArchiveMonth/);
    assert.match(modalSource, /if\s*\(!props\.isOpen\)\s*return null/);
  });

  it("re-evaluates todayDate when archive wrappers open", () => {
    for (const rel of [
      "src/app/(main)/juegos/wordle/wordle-archive-modal.tsx",
      "src/app/(main)/juegos/pregunta-del-dia/trivia-archive-modal.tsx",
      "src/app/(main)/juegos/quien-es/who-are-ya-archive-modal.tsx",
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      assert.doesNotMatch(source, /useMemo\([^)]+,\s*\[\s*\]\s*\)/, `${rel} must not freeze todayDate on mount`);
    }
  });
});
