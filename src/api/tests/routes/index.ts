import type { Route } from "../route";

// Reporting API (docs/reporting-api.md). Published contract: additive changes only.
import agentsHeartbeat from "./agents-heartbeat";
import agentsList from "./agents-list";
import agentsRegister from "./agents-register";
import agentsRevoke from "./agents-revoke";
import agentsRunsNext from "./agents-runs-next";
import buildsGet from "./builds-get";
import buildsReport from "./builds-report";
import profilesRunsStart from "./profiles-runs-start";
import runsArtifacts from "./runs-artifacts";
import runsLog from "./runs-log";
import runsResults from "./runs-results";

// Console API (/console/...). Internal to the console; free to change.
import consoleAppsCreate from "./console-apps-create";
import consoleAppsDelete from "./console-apps-delete";
import consoleAppsGet from "./console-apps-get";
import consoleAppsList from "./console-apps-list";
import consoleAppsUpdate from "./console-apps-update";
import consoleBuildsList from "./console-builds-list";
import consoleBuildtokensCreate from "./console-buildtokens-create";
import consoleBuildtokensList from "./console-buildtokens-list";
import consoleBuildtokensRevoke from "./console-buildtokens-revoke";
import consoleCasesBaseline from "./console-cases-baseline";
import consoleCasesBaselineClear from "./console-cases-baseline-clear";
import consoleCasesBaselineUpload from "./console-cases-baseline-upload";
import consoleCasesCreate from "./console-cases-create";
import consoleCasesDelete from "./console-cases-delete";
import consoleCasesGet from "./console-cases-get";
import consoleCasesList from "./console-cases-list";
import consoleCasesResults from "./console-cases-results";
import consoleCasesUpdate from "./console-cases-update";
import consoleFilesApprove from "./console-files-approve";
import consoleFilesDelete from "./console-files-delete";
import consoleFilesDiff from "./console-files-diff";
import consoleFilesGet from "./console-files-get";
import consoleImportCatalogue from "./console-import-catalogue";
import consoleImportCsv from "./console-import-csv";
import consoleImportPlaywright from "./console-import-playwright";
import consoleMe from "./console-me";
import consoleProfilesCreate from "./console-profiles-create";
import consoleProfilesDelete from "./console-profiles-delete";
import consoleProfilesList from "./console-profiles-list";
import consoleProfilesUpdate from "./console-profiles-update";
import consoleRegtokensCreate from "./console-regtokens-create";
import consoleRegtokensList from "./console-regtokens-list";
import consoleResultsFiles from "./console-results-files";
import consoleResultsLog from "./console-results-log";
import consoleResultsUpdate from "./console-results-update";
import consoleRunsCancel from "./console-runs-cancel";
import consoleRunsDelete from "./console-runs-delete";
import consoleRunsFinish from "./console-runs-finish";
import consoleRunsGet from "./console-runs-get";
import consoleRunsList from "./console-runs-list";
import consoleRunsLog from "./console-runs-log";
import consoleRunsStart from "./console-runs-start";
import consoleSchedulesCreate from "./console-schedules-create";
import consoleSchedulesDelete from "./console-schedules-delete";
import consoleSchedulesList from "./console-schedules-list";
import consoleSchedulesUpdate from "./console-schedules-update";

export const routes: Route[] = [
  agentsHeartbeat,
  agentsList,
  agentsRegister,
  agentsRevoke,
  agentsRunsNext,
  buildsGet,
  buildsReport,
  profilesRunsStart,
  runsArtifacts,
  runsLog,
  runsResults,
  consoleAppsCreate,
  consoleAppsDelete,
  consoleAppsGet,
  consoleAppsList,
  consoleAppsUpdate,
  consoleBuildsList,
  consoleBuildtokensCreate,
  consoleBuildtokensList,
  consoleBuildtokensRevoke,
  consoleCasesBaseline,
  consoleCasesBaselineClear,
  consoleCasesBaselineUpload,
  consoleCasesCreate,
  consoleCasesDelete,
  consoleCasesGet,
  consoleCasesList,
  consoleCasesResults,
  consoleCasesUpdate,
  consoleFilesApprove,
  consoleFilesDelete,
  consoleFilesDiff,
  consoleFilesGet,
  consoleImportCatalogue,
  consoleImportCsv,
  consoleImportPlaywright,
  consoleMe,
  consoleProfilesCreate,
  consoleProfilesDelete,
  consoleProfilesList,
  consoleProfilesUpdate,
  consoleRegtokensCreate,
  consoleRegtokensList,
  consoleResultsFiles,
  consoleResultsLog,
  consoleResultsUpdate,
  consoleRunsCancel,
  consoleRunsDelete,
  consoleRunsFinish,
  consoleRunsGet,
  consoleRunsList,
  consoleRunsLog,
  consoleRunsStart,
  consoleSchedulesCreate,
  consoleSchedulesDelete,
  consoleSchedulesList,
  consoleSchedulesUpdate,
] as Route[];
