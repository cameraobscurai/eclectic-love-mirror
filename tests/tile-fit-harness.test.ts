import { describe, expect, it } from "vitest";
import { groupIntoRows, scoreRow } from "../scripts/audit/tile-fit-harness.mjs";

describe("tile fit regression scoring", () => {
  it("does not hide a floating tile by grouping on its faulty silhouette bottom", () => {
    const tiles = [
      { title: "aligned", rowTop: 10, bottom: 255, w: 120, h: 100 },
      { title: "floating", rowTop: 10.5, bottom: 85, w: 120, h: 100 },
      { title: "next a", rowTop: 330, bottom: 575, w: 120, h: 100 },
      { title: "next b", rowTop: 331, bottom: 575, w: 120, h: 100 },
    ];
    const rows = groupIntoRows(tiles).map(scoreRow);
    expect(rows).toHaveLength(2);
    expect(rows[0].floorSpread).toBe(170);
    expect(rows[0].pass).toBe(false);
    expect(rows[1].pass).toBe(true);
  });

  it("still fails a mass mismatch on an aligned row", () => {
    const [row] = groupIntoRows([
      { title: "small", rowTop: 0, bottom: 250, w: 50, h: 100 },
      { title: "large", rowTop: 0, bottom: 250, w: 200, h: 100 },
    ]);
    expect(scoreRow(row)).toMatchObject({ massRatio: 0.5, floorSpread: 0, pass: false });
  });
});
