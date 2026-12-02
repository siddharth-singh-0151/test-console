/** The rule for screenshot-comparison cases, shared by results, late uploads and approvals. */
import type { TestStatus } from "./runs";

export interface ShotRow {
  case_id: string;
  name: string;
  test_project: string;
  compare_status: string | null;
  diff_ratio: number | null;
  width: number | null;
  height: number | null;
}

interface ShotCase {
  id: string;
  screenshot_name: string | null;
  diff_threshold: number | null;
}

const pct = (r: number) => `${(r * 100).toFixed(2).replace(/\.?0+$/, "")}%`;

/** Screenshot-comparison case: the test must pass and its screenshot must match the baseline. */
export function screenshotOutcome(
  c: ShotCase,
  e: { status: TestStatus; project: string },
  shots: ShotRow[],
): { status: TestStatus; reason: string | null } {
  if (e.status !== "passed") return { status: e.status, reason: null };
  const name = c.screenshot_name ?? "screenshot.png";
  const shot =
    shots.find((s) => s.case_id === c.id && s.name === name && s.test_project === e.project) ??
    shots.find((s) => s.case_id === c.id && s.name === name);
  if (!shot) return { status: "failed", reason: `screenshot ${name} was not uploaded` };
  const threshold = c.diff_threshold ?? 0;
  switch (shot.compare_status) {
    case "match":
      return { status: "passed", reason: `screenshot differs by ${pct(shot.diff_ratio ?? 0)} (threshold ${pct(threshold)})` };
    case "differs":
      return { status: "failed", reason: `screenshot differs by ${pct(shot.diff_ratio ?? 0)} (threshold ${pct(threshold)})` };
    case "no_baseline":
      return { status: "failed", reason: "no approved baseline yet; approve this screenshot to set one" };
    case "size_mismatch":
      return { status: "failed", reason: `screenshot is ${shot.width}×${shot.height}, which differs from the baseline size` };
    case "too_large":
      return { status: "failed", reason: "screenshot is too large to compare (over 10 MB or 4 megapixels)" };
    default:
      return { status: "failed", reason: "screenshot is not a valid PNG" };
  }
}

