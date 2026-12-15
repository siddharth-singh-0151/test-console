-- Per-component change coverage for the build "gaps" view (optional in POST /v1/builds). Kept as a
-- separate additive migration so databases already migrated under 0001/0002 pick it up without a reset.
ALTER TABLE tc_build_components ADD COLUMN changed_lines INTEGER;   -- total changed lines in the component
ALTER TABLE tc_build_components ADD COLUMN covered_lines INTEGER;   -- changed lines the tests exercised
ALTER TABLE tc_build_components ADD COLUMN changed_files TEXT;      -- JSON array of changed file paths
