import React from "react";
import cubeSolver from "cube-solver";
import { Alg, Move } from "cubing/alg";
import { countMoves } from "cubing/notation";
import { KPuzzle } from "cubing/kpuzzle";
import { experimentalCube3x3x3KPuzzle } from "cubing/puzzles";
import { connectGanCube } from "gan-web-bluetooth";
import { subscribeGanCube } from "./utils/ganConnection";
import Setting from "./component/Settings";
import "bootstrap/dist/css/bootstrap.css";
import Timer from "./component/Timer";
import RecordingSummary from "./component/RecordingSummary";
import LastSolve from "./component/LastSolve";
import Dialog from "./component/Dialog";
import SessionDirectory, { MoveSolveDialog } from "./component/SessionDirectory";
import CommLookup from "./component/CommLookup";
import CubeAction from "./component/CubeAction";
import SolveReplayAction from "./component/SolveReplay";
import DnfReview from "./component/DnfReview";
import { matchWideMoves } from "./utils/wideMoveMatching";
import DrillTargets from "./component/DrillTargets";
import TracePractice from "./component/TracePractice";
import MemoPractice from "./component/MemoPractice";
import HomeBackupPanel from "./component/HomeBackupPanel";
import { HomeBackup, parsePairing, phoneLibrary, readPairing, savePairing } from "./utils/homeBackup";
import { AttemptWindow, CaseHistory, PracticeScope, PractiseNext } from "./component/PracticeInsights";
import { commHistory, focusedQueue, libraryKey, observeSolve } from "./utils/practiceInsights";
import { getDrillTargetGroups, filterDrillTargets } from "./utils/drillTargets";
import { DEFAULT_LETTER_PAIRS } from "./utils/letterScheme";
import { getAppUpdate } from "./serviceWorkerRegistration";
import { createBackupBlob, waitForBackupStorage } from "./utils/backupExport";
import { createRecoveryArchive } from "./utils/recoveryArchive";
import "./menu.css";
import { MEMO_REVIEW_KEY, normalizeMemoReviews, readMemoReviews, writeMemoReviews } from "./utils/memoDrill";
import { LIBRARY_PREFERENCES_KEY, normalizeLibraryPreferences, normalizeLibraryFilters, readLibraryPreferences, writeLibraryPreferences, sameLibraryFilters } from "./utils/libraryPreferences";
import { applySolveResult, getSolveResult, parseDnfReason, formatDnfReason } from "./utils/solveResult";
import { Helmet } from "react-helmet";
import { buildSolveAnalysis } from "./utils/bldParser";
import { buildLocalCommAnalysis, getOrientationData, orientationRotationSequences, normalizeForOrientation } from "./utils/localCommParser";
import { buildLocalSolveResult } from "./utils/localSolveParser";
import { drillBackup, readSolveBackup } from "./utils/solveBackup";
import { buildRecommendedSolve } from "./utils/solveRecommender";
import {
  calculateMeanOfThree,
  calculateTrimmedAverage,
  computeSessionAggregateStats,
  computeSessionBestStats,
  isDnfValue,
  readMeasurement,
} from "./utils/solveAverages";
import { historyView, rankInHistory, sessionCsv } from "./utils/historyView";
import { captureMove, finishRecording } from "./utils/recording";
import { expandCommNotation, expandLibraryNotation, hasCommNotation } from "./utils/commNotation";
import { repairStoredLibraryCase } from "./utils/algLibraryNotation";
import {
  formatAlgLibrarySpecialCaseLabel,
  getAlgLibrarySearchAliases,
  getAlgLibrarySearchNeedles,
  getAlgLibrarySpecialType,
  getDefaultAlgLibraryMemoWord,
  normalizeAlgLibraryCaseCode,
  normalizeAlgLibrarySpecialLabel,
} from "./utils/algLibrarySpecialCases";
import {
  fetchSupabaseDataset,
  fetchSupabaseSolveById,
  isSupabaseConfigured,
  syncSupabaseDataset,
} from "./utils/supabaseSync";
import {
  bootstrapLegacyStorageIntoDatabase,
  bootstrapFallbackAlgLibrary,
  bootstrapPracticeStorageIntoDatabase,
  DEFAULT_ALG_LAST_SEEN_AT,
  getAlgLibraryEntries,
  getAlgLibraryEntriesForCases,
  getBackupAlgLibraryEntries,
  getPersonalLibraryStatus,
  pinPersonalLibrary,
  getAlgLibrarySummary,
  importAlgLibraryEntries,
  getLocalAppMetaValue,
  getLocalDatabaseSummary,
  loadDatasetFromDatabase,
  markAlgLibraryEntriesSeen,
  persistSessionChangesToDatabase,
  restoreBackupToDatabase,
  persistPracticeSolvesToDatabase,
  queryLocalDatabase,
  replaceBundledAlgLibraryEntries,
  setLocalAppMetaValue,
  updateAlgLibraryEntry,
  updateAlgLibraryMemo,
} from "./utils/localDatabase";
import { getBundledAlgLibraryEntries, getPreviousBundledAlgLibraryEntries } from "./data/bundledAlgLibrary";
import { applySessionChanges, getSessionChanges } from "./utils/sessionChanges";
import { historyFailure, loadHistory } from "./utils/historyStartup";
import { applyPracticeRecovery, getPracticeRecovery } from "./utils/practiceRecovery";
import { mergeRemoteSessions, mergeRemoteSolve, withServerRecording } from "./utils/remoteSessions";
import { APP_LAST_COMMIT_DATE_ISO } from "./buildMeta";
import { formatSydneyDateKey, formatSydneyDateTime } from "./utils/sydneyTime";

import LZString from "lz-string";
import "react-base-table/styles.css";
import "./secondary.css";

const APP_LAST_UPDATED_LABEL = APP_LAST_COMMIT_DATE_ISO
  ? formatSydneyDateTime(APP_LAST_COMMIT_DATE_ISO, { includeYear: true }) : "Unknown";
const BUNDLED_ALG_LIBRARY_VERSION = "2026-12-15-v6";
const FULL_SESSION_LOCAL_STORAGE_SOLVE_LIMIT = 250;
// These are disposable startup previews. Leave room for edits, recordings,
// preferences and drafts even when individual solves contain hundreds of turns.
const HISTORY_PREVIEW_CHARS = 256 * 1024;
const PRACTICE_LOCAL_STORAGE_SOLVE_LIMIT = 300;
const PAUSED_CASES_MISSING = "Some paused cases are missing. Check your library and resume again.";
const DRILL_TYPES = [
  ["alg-review", "Alg Review"],
  ["memo-flow", "Flow"],
  ["trace", "Trace"],
  ["memo", "Memo"],
];
const isAlgorithmDrill = (mode) => mode === "alg-review" || mode === "memo-flow";

function serverTimestamp(value) {
  if (value == null || value === "") return Date.now();
  // Older Flask responses serialize UTC database timestamps without their offset.
  const offsetless = typeof value === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value);
  return new Date(offsetless ? value.replace(" ", "T") + "Z" : value).getTime();
}

const ALG_REVIEW_CUBE_DEFINITION = experimentalCube3x3x3KPuzzle;

class App extends React.Component {
  constructor() {
    super();
    this.GiikerCube = this.GiikerCube.bind(this);
    this.recordingEvents = [];
    this.connectGanCubeDirect = this.connectGanCubeDirect.bind(this);
    this.newMovesNotation = this.newMovesNotation.bind(this);
    this.deferredInstallPrompt = null;
    this.localDatabaseWritePromise = Promise.resolve();
    this.sessionStorageCache = null;
    this.pendingSessionWrites = [];
    this.homeGeneration = 0;
    this.saveTimers = {};
    this.retryDelays = {};
    this.draftsAwaitingSave = { session: new Map(), practice: new Map() };
    this.remoteParses = new Set();
    this.liveParseKeys = new Set();
    this.practiceStorageHydrated = false;
    this.practiceRecovery = this.parseJsonStorage("practiceSolvesPending", null);
    if (!this.practiceRecovery || !Array.isArray(this.practiceRecovery.solves)) {
      this.practiceRecovery = null;
    }
    const preview = this.parseJsonStorage("practiceSolves", []);
    this.practiceSolvesCache = applyPracticeRecovery(Array.isArray(preview) ? preview : [], this.practiceRecovery);
    this.algReviewTargetSignatureCache = new Map();
    this.algReviewAttemptCube = null;
    this.algReviewAttemptMoves = [];
    this.drillProcessedMoveCount = 0;
    this.solveRecommendationRequestId = 0;
    this.algLibraryEntriesRequestId = 0;
    const libraryPreferences = readLibraryPreferences();
    const storedSettings = this.parseJsonStorage("setting", null);
    this.state = {
      activeView: "solve",
      showMenu: false,
      showCommLookup: false,
      appUpdateBusy: false,
      appUpdateMessage: "",
      showSettings: false,
      showBackupMenu: false,
      backupBusy: false,
      backupMessage: "",
      showLastSolveDetails: false,
      solveResultEditor: null,
      solveResultSaving: false,
      showSolveScramble: false,
      solveScrambleCopied: false,
      loadingSolveDetails: false,
      loadingSolveDetailsCommLibrary: false,
      gan: false,
      sessions: [],
      activeSessionId: null,
      historySessionMenuOpen: false,
      sessionMove: null,
      undoSessionMove: null,
      averages: {
        best: { time: 10000, solve: {} },
        current: "",
        mo3: "",
        ao5: "",
        ao12: "",
        ao50: "",
        bmo3: { time: 10000, solves: {}, num: 0 },
        bao5: { time: 10000, solves: {}, num: 0 },
        bao12: { time: 10000, solves: {}, num: 0 },
        aoAll: "",
        memo: "",
        exe: "",
        fluid: "",
        success: "",
      },
      local_storage_setting: null,
      algLibrarySummary: { counts: [], recentEntries: [] },
      algLibraryAllEntries: [],
      algLibraryEntries: [],
      algLibraryEntryTotal: 0,
      algLibrarySelectedEntryId: null,
      algLibraryDraft: null,
      algLibrarySearch: libraryPreferences.lastUsed.search,
      algLibraryPieceType: libraryPreferences.lastUsed.pieceType,
      algLibraryGroup: libraryPreferences.lastUsed.group,
      algLibrarySavedFilters: libraryPreferences.saved,
      libraryFilterDialog: null,
      libraryFilterName: "",
      libraryFilterError: "",
      algLibraryTab: "search",
      algLibraryEditing: false,
      algLibraryLoadingEntries: false,
      algLibrarySavingEntry: false,
      algLibraryRecentMatches: [],
      algLibraryImporting: false,
      algLibraryNotice: null,
      memoDrillRevision: 0,
      memoAuditOpen: false,
      memoAuditLoading: false,
      memoAuditEntries: [],
      memoAuditSearch: "",
      memoAuditMismatchesOnly: false,
      memoAuditEditingCell: null,
      memoAuditDraftMemo: "",
      memoAuditSaving: false,
      memoAuditNotice: null,
      drillTab: "setup",
      drillMode: "alg-review",
      drillPieceTypes: ["corner"],
      drillFlowGroup: "all",
      drillFlowGroups: [],
      drillFlowEntries: null,
      drillStatsEntries: [],
      drillStatsLoading: false,
      drillStatsPieceType: "all",
      drillLastSeenMinimumDays: 0,
      drillTargetsByType: {},
      drillDisplayMode: "next",
      drillLoading: false,
      drillSessionActive: false,
      drillQueue: [],
      drillCurrentIndex: 0,
      drillCurrentEntry: null,
      drillNextEntry: null,
      drillExecutingEntry: null,
      drillExecutionStartIndex: null,
      drillProcessedMoveCount: 0,
      drillStatusMessage: "",
      drillCompletedCount: 0,
      drillSkippedCount: 0,
      drillReviewEntries: [],
      drillCurrentMoves: [],
      drillLastCommEntry: null,
      drillLastCommMoves: [],
      drillPromptStartedAt: null,
      drillFlowPromptStartedAt: null,
      drillAttemptStartedAt: null,
      drillCurrentRetryCount: 0,
      algReviewPieceType: "edge",
      algReviewGroup: "all",
      algReviewGroups: [],
      algReviewEntries: null,
      algReviewPeekVisible: false,
      algReviewPeeked: false,
      focusedReview: false,
      focusedMemo: null,
      focusedTrace: null,
      algReviewAttemptRecords: this.parseJsonStorage("algReviewAttemptRecords", []),
      algReviewProgress: this.parseJsonStorage("algReviewProgress", null),
      algReviewEditorEntry: null,
      algReviewEditorDraft: null,
      algReviewEditorSaving: false,
      algReviewPromotingAlg: false,
      practiceSolves: this.practiceSolvesCache,
      practiceScrambleType: "edges",
      practiceTab: "solve",
      practiceScope: "all",
      renderTable: null,
      solves_stats: [],
      timer_focus: null,
      moves_to_show: null,
      giiker_prev_moves: [],
      solve_status: "Connect Cube",
      last_scramble: null,
      scramble: null,
      solveScramble: null,
      practiceScramble: null,
      lastSolveScramble: null,
      lastPracticeScramble: null,
      parse_solve_bool: false,
      cube_moves: [],
      cube_moves_time: [],
      cube: null,
      cubeConnecting: false,
      cubeScanAvailable: false,
      ganAddressDevice: null,
      connectionNotice: null,
      sessionStorageNotice: null,
      practiceStorageNotice: null,
      libraryStorageNotice: null,
      remoteParserAvailable: null,
      installPromptAvailable: false,
      installStatusMessage: null,
      isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
      isInstalled:
        typeof window !== "undefined" &&
        (window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true),
      generated_setting: "",
      timerActive: false,
      timeStart: null,
      timeFinish: null,
      parsed_solve: null,
      parsed_solve_txt: null,
      parsed_solve_cubedb: null,
      selectedSolveDetails: null,
      solveDetailsDnfCategory: "",
      solveDetailsDnfStage: "",
      solveDetailsLibraryByCase: {},
      selectedSolveCommCard: null,
      solveCommEditorDraft: null,
      solveCommEditorSaving: false,
      solveRecommendationLoading: false,
      solveRecommendation: null,
      solveRecommendationError: null,
      solveRecommendationCycleBreakOverrides: { edges: [], corners: [] },
      parse_settings:
        !storedSettings || typeof storedSettings !== "object" || Array.isArray(storedSettings)
          ? {
              ID: this.makeid(10),
              DATE_SOLVE: "9/18/2021, 12:22 AM",
              DIFF_BETWEEN_ALGS: "0.87",
              MEMO: "1.39",
              TIME_SOLVE: "30.48",
              NAME_OF_SOLVE: "example_smart_cube",
              GEN_PARSED_TO_CUBEDB: true,
              GEN_PARSED_TO_TXT: true,
              SMART_CUBE: false,
              COMMS_UNPARSED: false,
              EDGES_BUFFER: "UF",
              PARITY_EDGE_PARTNER: "UR",
              CORNER_BUFFER: "UFR",
              CUBE_OREINTATION: "yellow-green",
              SCRAMBLE_TYPE: "3x3",
              PARSE_TO_LETTER_PAIR: true,
              GEN_WITH_MOVE_COUNT: true,
              LETTER_PAIRS_DICT: JSON.stringify(DEFAULT_LETTER_PAIRS),
              SCRAMBLE:
                "F' R' B' D L' B' B' D' D' L' U B' R R F' R R B D' D' B U U L L U U L L B' R' U'",
              SOLVE:
                "R F' L' F R' L D' L D L' U' U' L' R B R B' R' L U R' U R' R' U D' F U' F' U' D R U R R' F' L F L' R U' L' U L R' R' U' R U' D B' B' U D' R U R R F' R' U D' F F D U' R' F R' D D U R U' R' D D R U R' U' R R U R' D' R' D R U U R' D' R U D U R U U' U' R' D R R U R' R' U' R R D' R' R' U R R U' R' R' R D' R' D R U R' D' R U' D R'",
              SOLVE_TIME_MOVES: [],
            }
          : storedSettings,
    };
  }

  componentDidMount = () => {
    this.storageActive = true;
    window.addEventListener("online", this.handleNetworkChange);
    window.addEventListener("offline", this.handleNetworkChange);
    window.addEventListener("beforeinstallprompt", this.handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", this.handleAppInstalled);
    document.addEventListener("visibilitychange", this.onHistoryVisible);
    this.startLocalPersistence();
    this.sanitizeStoredSolveScrambleType();
    this.handle_scramble("solve");
  };

  startLocalPersistence = () => {
    if (this.openingHistory) return this.localPersistenceReady;
    clearTimeout(this.saveTimers.reopen);
    this.openingHistory = true;
    const retry = Boolean(this.localPersistenceReady);
    this.localPersistenceReady = retry
      ? this.localDatabaseWritePromise.catch(() => null).then(this.bootstrapLocalPersistence)
      : this.bootstrapLocalPersistence();
    this.localDatabaseWritePromise = this.localPersistenceReady.catch(() => null);
    this.localPersistenceReady
      .catch((error) => {
        console.warn("Local database startup interrupted", error);
        if (!this.storageActive || !this.historyOpenFailed || this.historyOpenFailed.missing) return;
        const delay = this.retryDelays.reopen || 5000;
        this.retryDelays.reopen = Math.min(delay * 2, 60000);
        this.saveTimers.reopen = setTimeout(this.retryHistory, delay);
      })
      .finally(() => {
        this.openingHistory = false;
        if (!this.storageActive) return;
        this.initialStatsFromLocalstorage();
        if (this.sessionStorageHydrated && this.practiceStorageHydrated && !this.recoveredDrafts) {
          this.recoveredDrafts = true;
          this.recoverUnfinishedResults();
        }
        if (!retry || !this.historyOpenFailed) this.probeRemoteParserAvailability();
        this.syncSessionsWithCloud().catch((error) => {
          console.warn("Cloud sync bootstrapping failed, using local cache", error);
        });
      });
    return this.localPersistenceReady;
  };

  retryHistory = () => {
    if (this.storageActive && this.historyOpenFailed && !this.historyOpenFailed.missing &&
        !this.restoringLocalBackup && !this.openingHistory) this.startLocalPersistence();
  };

  onHistoryVisible = () => {
    if (document.visibilityState === "visible") {
      this.retryHistory();
      this.homeBackup?.resume();
    }
  };

  componentWillUnmount = () => {
    this.storageActive = false;
    this.homeBackup?.stop();
    document.removeEventListener("visibilitychange", this.onHistoryVisible);
    Object.values(this.saveTimers).forEach(clearTimeout);
    clearTimeout(this.finishTimer);
    const session = this.ganSession;
    this.ganSession = null;
    session?.answerAddress?.(null);
    session?.stream?.unsubscribe();
    session?.cube?.disconnect().catch(() => {});
    window.removeEventListener("online", this.handleNetworkChange);
    window.removeEventListener("offline", this.handleNetworkChange);
    window.removeEventListener("beforeinstallprompt", this.handleBeforeInstallPrompt);
    window.removeEventListener("appinstalled", this.handleAppInstalled);
  };
  handleNetworkChange = () => {
    const isOffline = !navigator.onLine;
    this.setState({ isOffline });
    if (!isOffline) {
      this.retryHistory();
      this.homeBackup?.resume();
      this.syncSessionsWithCloud().catch((error) => {
        console.warn("Cloud sync after reconnect failed", error);
      });
    }
  };
  handleBeforeInstallPrompt = (event) => {
    event.preventDefault();
    this.deferredInstallPrompt = event;
    this.setState({
      installPromptAvailable: true,
      installStatusMessage: "Install JBLD to keep it on your phone for offline practice.",
    });
  };
  handleAppInstalled = () => {
    this.deferredInstallPrompt = null;
    this.setState({
      installPromptAvailable: false,
      isInstalled: true,
      installStatusMessage: "JBLD is installed. Open it from your home screen for local use.",
    });
  };
  promptInstall = async () => {
    if (!this.deferredInstallPrompt) {
      this.setState({
        installStatusMessage:
          "Use your browser menu and choose Add to Home Screen if the install button is unavailable.",
      });
      return;
    }

    this.deferredInstallPrompt.prompt();
    const choiceResult = await this.deferredInstallPrompt.userChoice;
    this.deferredInstallPrompt = null;
    this.setState({
      installPromptAvailable: false,
      installStatusMessage:
        choiceResult && choiceResult.outcome === "accepted"
          ? "Install accepted. JBLD should appear on your home screen shortly."
          : "Install was dismissed. You can trigger it again later from the browser menu.",
    });
  };
  handleMenuInstall = () => {
    this.setState({ showMenu: false }, () => {
      this.promptInstall();
    });
  };
  downloadBlobFile = (blob, fileName) => {
    const objectUrl = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    const dialog = document.activeElement?.closest("dialog[open]") || document.querySelector("dialog[open]");
    (dialog || document.body).appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Mobile download managers can claim the Blob after the click handler returns.
    setTimeout(() => window.URL.revokeObjectURL(objectUrl), 60000);
  };

  requireFullHistory = async () => {
    this.retryHistory();
    try {
      await waitForBackupStorage(this.localPersistenceReady);
    } catch (error) {
      if (this.historyOpenFailed) throw new Error(this.historyOpenFailed.message);
      throw error;
    }
  };

  buildSolveBackup = async (onProgress = () => {}, timestamp) => {
    onProgress("Reading solve history…");
    await this.requireFullHistory();
    await waitForBackupStorage(Promise.all([...this.remoteParses]));
    await waitForBackupStorage(this.localDatabaseWritePromise);
    const { sessions, activeSessionId } = this.sessionStorageCache || this.ensureSessionStorage();
    const practiceSolves = this.practiceSolvesCache;
    onProgress("Reading algorithm library…");
    const libraryEntries = await waitForBackupStorage(getBackupAlgLibraryEntries());
    onProgress("Preparing backup file…");
    const exportedAt = timestamp || new Date().toISOString();
    let memoReviews = readMemoReviews();
    if (timestamp) {
      // Never silently drop unreadable review data from an unattended copy.
      const stored = JSON.parse(localStorage.getItem(MEMO_REVIEW_KEY) || "{}");
      if (!stored || Array.isArray(stored) || typeof stored !== "object" ||
          Object.keys(stored).length !== Object.keys(memoReviews).length) {
        throw new Error("Could not verify memo reviews.");
      }
      memoReviews = stored;
    }
    const blob = await createBackupBlob({
      version: 4,
      drill: drillBackup(this.state.algReviewAttemptRecords, this.state.algReviewProgress),
      exportedAt,
      appLastUpdated: APP_LAST_UPDATED_LABEL,
      activeSessionId,
      sessions,
      practiceSolves,
      parseSettings: this.state.parse_settings || null,
      libraryPreferences: this.getLibraryPreferences(),
      memoReviews,
      libraryEntries,
    });
    return { blob, exportedAt, sessions, libraryEntries, practiceSolves };
  };

  exportSolveBackup = async (options = {}) => {
    const { closeMenu = true, showNotice = true, fileLabel = "", onProgress = () => {} } = options;
    const { blob, exportedAt, sessions, libraryEntries, practiceSolves } = await this.buildSolveBackup(onProgress);
    const label = fileLabel ? `-${fileLabel}` : "";
    this.downloadBlobFile(blob, `jbld-backup${label}-${formatSydneyDateKey(exportedAt)}.json`);

    const solveCount = this.countSessionSolves(sessions);
    const algLibraryCount = libraryEntries.length;
    if (showNotice || closeMenu) {
      this.setState({
        ...(closeMenu && { showMenu: false, showBackupMenu: false }),
        ...(showNotice && { connectionNotice: `Backup exported with ${solveCount} solves, ${practiceSolves.length} practice attempts and ${algLibraryCount} algorithms.` }),
      });
    }
    return { solveCount, algLibraryCount, practiceSolveCount: practiceSolves.length };
  };
  readyForHomeBackup = () => this.storageActive && navigator.onLine !== false &&
    this.sessionStorageHydrated && this.practiceStorageHydrated && !this.historyOpenFailed &&
    !this.openingHistory && !this.restoringLocalBackup && !this.pendingSessionWrites.length &&
    !this.practiceRecovery && !this.remoteParses.size && !this.attempt && !this.state.finishingAttempt &&
    !this.state.solveResultEditor && !this.state.timerActive && !this.appUpdateInProgress &&
    !this.backupOperationInProgress && !this.state.drillSessionActive;

  homeDataChanged = () => this.homeBackup?.changed();

  startHomeBackup = (config) => {
    this.homeBackup?.stop();
    this.homeBackup = new HomeBackup({
      config, ready: this.readyForHomeBackup,
      build: async (timestamp) => (await this.buildSolveBackup(undefined, timestamp)).blob,
      notify: (homeMessage, savedAt) => this.setState({ homeMessage, ...(savedAt && { homeSavedAt: savedAt }) }),
    });
    this.setState({ homePaired: true, homeSavedAt: config.savedAt, homeMessage: "" });
    this.homeBackup.changed();
  };

  loadHomeBackup = async () => {
    const generation = this.homeGeneration;
    try {
      const status = await getPersonalLibraryStatus();
      if (!this.storageActive || generation !== this.homeGeneration) return;
      this.setState({ homePinned: status.pinned });
      const config = status.pinned && await readPairing();
      if (!this.storageActive || generation !== this.homeGeneration) return;
      if (config && !this.homeBackup) this.startHomeBackup(config);
    } catch {
      if (this.storageActive && generation === this.homeGeneration) {
        this.setState({ homeMessage: "Could not check homelab pairing." });
      }
    }
  };

  pairHomeBackup = (line, phone) => this.runBackupOperation("Checking phone library…", async () => {
    this.checkAttemptFinished();
    await this.requireFullHistory();
    const config = parsePairing(line);
    const { id, entries, counts } = await phoneLibrary(config);
    this.checkAttemptFinished();
    if (this.pendingSessionWrites.length || this.practiceRecovery || this.historyOpenFailed) {
      throw new Error("Wait for local saves to finish before pairing.");
    }
    if (phone && (this.countSessionSolves(this.sessionStorageCache.sessions) < counts.solves ||
        this.practiceSolvesCache.length < counts.practice)) {
      throw new Error("This device has less history than your phone backup. Pair the original phone.");
    }
    const action = phone
      ? "Send full backups automatically from this phone to " + config.origin + "?"
      : "Use the verified phone library on this device? Your solves stay here. No uploads will be enabled.";
    if (!window.confirm(action + "\n" + counts.algorithms + " entries · " + counts.memoWords + " memo words")) {
      return "Cancelled.";
    }
    await this.disconnectHomeBackup();
    await pinPersonalLibrary(entries, { requireMatch: phone });
    this.setState((state) => ({ homePinned: true, memoDrillRevision: state.memoDrillRevision + 1 }));
    await this.refreshAlgLibrarySummary();
    if (this.state.activeView === "alg-library") await this.refreshAlgLibraryEntries();
    if (!phone) return "Phone library installed.";
    const device = { ...config, baseline: id };
    await savePairing(device);
    this.startHomeBackup(device);
    return "Paired. First backup queued.";
  });

  disconnectHomeBackup = async () => {
    this.homeGeneration++;
    this.homeBackup?.stop();
    this.homeBackup = null;
    await savePairing(null);
    this.setState({ homePaired: false, homeMessage: "", homeSavedAt: null });
    return "Automatic backups stopped. Saved copies and your library are unchanged.";
  };

  runBackupOperation = async (message, operation) => {
    if (this.backupOperationInProgress || this.appUpdateInProgress) return;
    this.backupOperationInProgress = true;
    this.setState({ backupBusy: true, backupMessage: message });
    try {
      message = await operation((backupMessage) => this.setState({ backupMessage }));
    } catch (error) {
      message = error?.message || "Backup could not finish. Try again.";
    } finally {
      this.backupOperationInProgress = false;
      this.setState((state) => ({
        backupBusy: false,
        backupMessage: message,
        ...(!state.showBackupMenu && { connectionNotice: message }),
      }));
    }
  };

  downloadLocalBackup = () => this.runBackupOperation("Preparing backup…", async (onProgress) => {
    if (this.historyOpenFailed) return this.exportRecoveryFile(onProgress);
    await this.exportSolveBackup({ closeMenu: false, showNotice: false, onProgress });
    return "Backup exported.";
  });

  exportRecoveryFile = async (onProgress) => {
    this.recoveryCurrent = null;
    const sessions = this.pendingSessionWrites;
    const practice = this.practiceRecovery;
    const { blob, name, warnings, stillCurrent } = await createRecoveryArchive(onProgress, {
      sessionChangesPending: sessions.length ? sessions : null,
      practiceSolvesPending: practice,
    });
    this.downloadBlobFile(blob, name);
    if (warnings.length) return "Partial recovery file. " + warnings.join(" ");
    this.recoveryCurrent = () => this.pendingSessionWrites === sessions && this.practiceRecovery === practice && stillCurrent();
    return "Check Downloads for your private recovery file. Keep it for offline inspection.";
  };

  importSolveBackup = (event, preview = false) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    return this.runBackupOperation("Reading backup…", (onProgress) => {
      const workbook = /\.xlsx$/i.test(file.name) || file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      return workbook ? this.restoreLibraryWorkbook(file, onProgress) : this.restoreBackupFile(file, onProgress, preview);
    });
  };

  restoreLibraryWorkbook = async (file, onProgress) => {
    const { importAlgWorkbookFile } = await import("./utils/algWorkbookImport");
    const entries = await importAlgWorkbookFile(file, { restoreBackup: true });
    if (!entries.length) throw new Error("This workbook has no JBLD algorithms to restore.");
    onProgress("Restoring algorithm library…");
    await this.requireFullHistory();
    await waitForBackupStorage(this.localDatabaseWritePromise);
    await importAlgLibraryEntries(entries, { strict: true });
    this.homeDataChanged();
    this.setState((state) => ({ memoDrillRevision: state.memoDrillRevision + 1 }));
    await this.refreshAlgLibrarySummary();
    if (this.state.activeView === "alg-library") await this.refreshAlgLibraryEntries();
    return `Library restored. ${entries.length} ${entries.length === 1 ? "entry" : "entries"}.`;
  };
  restoreBackupFile = async (file, onProgress = () => {}, preview = false) => {
    this.checkAttemptFinished();
    const imported = await readSolveBackup(file);
    const recover = Boolean(this.historyOpenFailed?.missing);
    const { sessions, activeSessionId } = imported;
    if (recover) {
      // New attempts must not hide a gap in older history. Check every
      // session independently, including archived sessions.
      const original = this.historySource?.legacyDataset || this.ensureSessionStorage();
      const missingHistory = (dataset) => {
        const byId = new Map(dataset.sessions.map((session) => [String(session.id), session.solves]));
        for (const session of original.sessions) {
          const expected = Math.max(Number(session.solveCount) || 0, session.solves.length);
          if (!expected) continue;
          const rows = byId.get(String(session.id)) || [];
          const latest = session.latestSolveDate ? serverTimestamp(session.latestSolveDate) : null;
          let covered = rows.length;
          let hasLatest = true;
          if (Number.isFinite(latest)) {
            covered = 0;
            hasLatest = false;
            for (const solve of rows) {
              const date = solve.date ?? solve.recorded_at ?? solve.updatedAt;
              const time = date == null ? NaN : serverTimestamp(date);
              if (time <= latest) covered++;
              if (time === latest) hasLatest = true;
            }
          }
          if (covered < expected) {
            return `Only ${covered} of ${expected} solves found for ${session.name}. Choose a more complete backup.`;
          }
          const ids = session.solves.length && new Set(rows.map((solve) => String(solve.id)));
          if (!hasLatest || session.solves.some((solve) => solve.id != null && !ids.has(String(solve.id)))) {
            return `This backup is missing known solves from ${session.name}. Choose a more complete backup.`;
          }
        }
        return null;
      };
      // Older versions cached the preview before flushing queued edits.
      // Simulate the same replay, including moves, deletions and duplicates.
      let missing = missingHistory(imported);
      if (missing && this.pendingSessionWrites.length) {
        missing = missingHistory(applySessionChanges(imported, this.pendingSessionWrites));
      }
      if (missing) throw new Error(missing);
    }
    // A missing session table says nothing about the other stores on this
    // device. Limit both the SQL transaction and the browser writes below.
    const backup = recover ? { sessions, activeSessionId, onlyIfNoSessions: true } : imported;
    const { practiceSolves, algLibraryEntries = [], parseSettings, drill } = backup;
    const count = this.countSessionSolves(sessions);
    const summary = [`${count} ${count === 1 ? "solve" : "solves"}`];
    if (practiceSolves !== undefined) {
      summary.push(`${practiceSolves.length} practice ${practiceSolves.length === 1 ? "attempt" : "attempts"}`);
    }
    if (drill) summary.push(`${drill.attempts.length} drill attempts${drill.progress ? " and a paused review" : ""}`);
    if (algLibraryEntries.length) summary.push(`${algLibraryEntries.length} ${algLibraryEntries.length === 1 ? "algorithm" : "algorithms"}`);
    const action = recover
      ? `Restore session history only (${summary[0]})? Queued changes will be replayed.\nPractice, library, drills and settings stay on this device.`
      : `Replace session history with ${sessions.length} sessions?\n${summary.join(" · ")}\nOnly sections included in the backup will be restored.`;
    if ((preview || recover) && !window.confirm(action)) {
      return "Restore cancelled.";
    }
    const preferences = backup.libraryPreferences === undefined ? null : normalizeLibraryPreferences(backup.libraryPreferences);

    onProgress("Opening local database…");
    if (!recover) await this.requireFullHistory();
    await waitForBackupStorage(Promise.all([...this.remoteParses]));
    await waitForBackupStorage(this.localDatabaseWritePromise);
    this.checkAttemptFinished();
    if (!recover && (this.pendingSessionWrites.length || this.practiceRecovery)) {
      throw new Error("Waiting for changes to save. Try restoring again shortly.");
    }
    // A replacement history was never authorised for automatic upload.
    await this.homeLoading;
    if (this.homeBackup || this.state.homePinned) await this.disconnectHomeBackup();
    // Ignore an earlier cloud fetch while restoring; it may contain the pre-restore history.
    this.restoreGeneration = (this.restoreGeneration || 0) + 1;
    this.restoringLocalBackup = true;
    try {
      const write = this.localDatabaseWritePromise.catch(() => null)
        .then(() => restoreBackupToDatabase(backup, onProgress));
      this.localDatabaseWritePromise = write.catch(() => null);
      await write;
    } finally {
      this.restoringLocalBackup = false;
    }

    // Only publish the new history to the UI and recovery caches after commit.
    if (recover) {
      // The database was empty but its preview and queued edits survived.
      // Run the normal merge against the restored rows, including attempts
      // made after startup. Never clear the journal just because import ran.
      await this.startLocalPersistence();
    } else {
      this.clearPendingSessionWrites();
      this.persistSessionStorage(sessions, activeSessionId, { skipDatabaseMirror: true });
      if (practiceSolves !== undefined) {
        this.practiceSolvesCache = practiceSolves;
        this.practiceStorageHydrated = true;
        this.clearPracticeRecovery();
        this.cacheRecentPracticeSolves(practiceSolves);
      }
    }
    const attemptsSaved = !drill || this.safeSetJsonStorage("algReviewAttemptRecords", drill.attempts);
    const progressSaved = !drill || this.safeSetJsonStorage("algReviewProgress", drill.progress);
    const settingsSaved = !parseSettings || this.safeSetJsonStorage("setting", parseSettings);
    const preferencesSaved = !preferences || writeLibraryPreferences(preferences);
    const reviewsSaved = backup.memoReviews === undefined || writeMemoReviews(normalizeMemoReviews(backup.memoReviews));
    this.setState((state) => ({
      memoDrillRevision: state.memoDrillRevision + 1,
      ...this.sessionStorageCache, sessionMove: null, undoSessionMove: null,
      practiceSolves: this.practiceSolvesCache,
      ...(drill && { algReviewAttemptRecords: drill.attempts, algReviewProgress: drill.progress }),
      ...(parseSettings ? { parse_settings: parseSettings } : {}),
      ...(preferences ? {
        algLibraryPieceType: preferences.lastUsed.pieceType,
        algLibraryGroup: preferences.lastUsed.group,
        algLibrarySearch: preferences.lastUsed.search,
        algLibrarySavedFilters: preferences.saved,
      } : {}),
    }), () => {
      this.initialStatsFromLocalstorage();
      this.refreshAlgLibrarySummary().catch((error) => console.warn("Algorithm summary refresh failed", error));
      if (this.state.activeView === "alg-library") {
        this.refreshAlgLibraryEntries().catch((error) => console.warn("Algorithm library refresh failed", error));
      }
      this.syncSessionsWithCloud(this.sessionStorageCache.activeSessionId).catch((error) => console.warn("Cloud sync after restore failed", error));
    });
    if (recover) return `Session history restored. ${summary[0]} from the backup.`;
    const warning = !attemptsSaved || !progressSaved || !settingsSaved || !preferencesSaved || !reviewsSaved
      ? " Some settings or drills could not be saved to this device. Keep your backup." : "";
    return `Backup restored. ${summary.join(" · ")}.${warning}`;
  };
  reloadUpdatedApp = () => window.location.reload();

  checkAttemptFinished = () => {
    if (this.attempt || this.state.solveResultEditor || this.state.finishingAttempt || this.remoteParses.size) {
      throw new Error("Finish the current solve and save its result first.");
    }
  };

  checkUpdateReady = (recovery) => {
    this.checkAttemptFinished();
    if (recovery) {
      if (!this.historyOpenFailed?.missing || !recovery()) {
        throw new Error("Data changed. Save a new recovery file before updating.");
      }
      return;
    }
    if (this.pendingSessionWrites.length || this.practiceRecovery) {
      throw new Error("Backup downloaded. Waiting for unsaved changes before updating. Try again shortly.");
    }
  };

  refreshAppWithoutClearingData = async () => {
    if (this.appUpdateInProgress || this.backupOperationInProgress) return;
    this.appUpdateInProgress = true;
    this.setState({ appUpdateBusy: true, appUpdateMessage: "Checking for an update…" });
    try {
      this.checkAttemptFinished();
      const applyUpdate = await getAppUpdate((appUpdateMessage) => this.setState({ appUpdateMessage }));
      if (!applyUpdate) {
        this.setState({ appUpdateMessage: "JBLD is up to date." });
        return;
      }

      const onProgress = (appUpdateMessage) => this.setState({ appUpdateMessage });
      let recovery;
      if (this.historyOpenFailed?.missing) {
        // A compact preview can never stand in for full history. A browser
        // download click also doesn't prove the user received the file.
        recovery = this.recoveryCurrent;
        if (!recovery?.()) {
          const message = await this.exportRecoveryFile(onProgress);
          onProgress(this.recoveryCurrent ? message + " Then tap Update app again." : message);
          return;
        }
        if (!window.confirm("Is the private recovery file in Downloads? Continue only if you saved it. Updating won’t restore missing solves.")) {
          onProgress("Update paused. Keep JBLD open.");
          return;
        }
      } else {
        await this.exportSolveBackup({ closeMenu: false, showNotice: false, fileLabel: "pre-update", onProgress });
      }
      await waitForBackupStorage(this.localDatabaseWritePromise);
      this.checkUpdateReady(recovery);

      this.setState({ appUpdateMessage: "Opening the updated app…" });
      await applyUpdate();
      // The drawer can be dismissed while the worker installs.
      this.checkUpdateReady(recovery);
      this.reloadUpdatedApp();
    } catch (error) {
      this.setState({ appUpdateMessage: error?.message || "Couldn’t update JBLD. Try again." });
    } finally {
      this.appUpdateInProgress = false;
      this.setState({ appUpdateBusy: false });
    }
  };
  dismissConnectionNotice = () => {
    if (this.state.sessionStorageNotice) this.setState({ sessionStorageNotice: null });
    else if (this.state.practiceStorageNotice) this.setState({ practiceStorageNotice: null });
    else if (this.state.libraryStorageNotice) this.setState({ libraryStorageNotice: null });
    else this.setState({ connectionNotice: null });
  };
  probeRemoteParserAvailability = async () => {
    try {
      const response = await fetch(`${this.getApiOrigin()}/options`, {
        method: "OPTIONS",
        headers: {
          Accept: "application/json",
        },
      });
      const remoteParserAvailable = response.ok;
      this.setState({ remoteParserAvailable });
      if (remoteParserAvailable) {
        this.syncSessionsFromServer();
      }
    } catch (error) {
      console.warn("Remote parser probe failed, using local mode", error);
      this.setState({ remoteParserAvailable: false });
    }
  };
  parseJsonStorage = (key, fallbackValue) => {
    try {
      const rawValue = localStorage.getItem(key);
      return rawValue === null ? fallbackValue : JSON.parse(rawValue);
    } catch (error) {
      console.warn(`Failed to parse localStorage key "${key}"`, error);
      return fallbackValue;
    }
  };

  countSessionSolves = (sessions = []) => {
    return (Array.isArray(sessions) ? sessions : []).reduce((total, session) => {
      const solves = session && Array.isArray(session.solves) ? session.solves : [];
      return total + solves.length;
    }, 0);
  };

  buildCompactSessionStorage = (sessions = []) => {
    return (Array.isArray(sessions) ? sessions : []).map((session, index) => {
      const solves = session && Array.isArray(session.solves) ? session.solves : [];
      const latestSolve = solves.length ? solves[solves.length - 1] : null;
      return {
        ...session,
        id: session && session.id ? session.id : `session-restored-${index}`,
        name: session && session.name ? session.name : `Session ${index + 1}`,
        solves: [],
        incomplete: true,
        solveCount: solves.length,
        latestSolveDate: latestSolve
          ? latestSolve.date || latestSolve.recorded_at || latestSolve.updatedAt || null
          : null,
      };
    });
  };

  safeSetStorageString = (key, value, context = key) => {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (error) {
      console.warn(`Failed to write ${context} to localStorage`, error);
      return false;
    }
  };

  safeSetJsonStorage = (key, value, context = key) => {
    try {
      return this.safeSetStorageString(key, JSON.stringify(value), context);
    } catch (error) {
      console.warn(`Failed to serialize ${context} for localStorage`, error);
      return false;
    }
  };

  safeRemoveLocalStorageItem = (key) => {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.warn(`Failed to remove localStorage key "${key}"`, error);
    }
  };

  // A recording is much larger than a timer result. Give unsaved work
  // priority over previews, but never evict data still awaiting migration.
  writeRecovery = (key, value) => {
    let json;
    try {
      json = JSON.stringify(value);
      localStorage.setItem(key, json);
      return true;
    } catch (error) {
      if (!json || !/quota/i.test(error?.name + " " + error?.message)) return false;
    }
    this.safeRemoveLocalStorageItem("averages");
    if (this.practiceStorageHydrated) this.safeRemoveLocalStorageItem("practiceSolves");
    if (this.sessionStorageHydrated && this.sessionStorageCache) {
      this.safeRemoveLocalStorageItem("solves");
      this.safeSetJsonStorage("sessions", this.buildCompactSessionStorage(this.sessionStorageCache.sessions));
    }
    try {
      localStorage.setItem(key, json);
      return true;
    } catch {
      return false;
    }
  };

  stageHistoryChange = (kind) => {
    const staged = kind === "session"
      ? this.writeRecovery("sessionChangesPending", this.pendingSessionWrites)
      : this.writeRecovery("practiceSolvesPending", this.practiceRecovery);
    if (this.historyOpenFailed && !this[kind + "StorageHydrated"]) {
      this.showHistoryOpenFailure(kind, staged);
      return staged;
    }
    // A full Web Storage cache does not imply that the IndexedDB write failed.
    // Only interrupt solving if there is still no safe copy after a slow save.
    if (!staged && !this.saveTimers[kind] && this.storageActive) {
      this.saveTimers[kind] = setTimeout(() => {
        this.setState({ [kind + "StorageNotice"]: "Still saving. Keep JBLD open until this message clears." });
      }, 5000);
    } else if (staged) {
      clearTimeout(this.saveTimers[kind]);
      delete this.saveTimers[kind];
    }
    return staged;
  };

  historySaveFailed = (kind, error) => {
    console.warn("Database save failed", kind, error);
    const staged = this.stageHistoryChange(kind);
    clearTimeout(this.saveTimers[kind]);
    delete this.saveTimers[kind];
    const label = kind === "session" ? "Session changes" : "Practice changes";
    this.setState({ [kind + "StorageNotice"]: staged
      ? label + " queued on this device. Retrying automatically."
      : label + " could not be saved. Keep JBLD open and export a backup." });
    const retry = kind + "Retry";
    if (!this.storageActive || this.saveTimers[retry] || !this[kind + "StorageHydrated"]) return;
    const delay = this.retryDelays[kind] || 1500;
    this.retryDelays[kind] = Math.min(delay * 2, 60000);
    this.saveTimers[retry] = setTimeout(() => {
      delete this.saveTimers[retry];
      // A restore is on this same queue. If it replaces the history, the
      // pending edits are cleared before this retry runs.
      this.localDatabaseWritePromise = this.localDatabaseWritePromise.catch(() => null)
        .then(kind === "session" ? this.flushPendingSessionWrites : this.flushPendingPracticeWrites);
    }, delay);
  };

  historySaved = (kind) => {
    for (const key of [kind, kind + "Retry"]) {
      clearTimeout(this.saveTimers[key]);
      delete this.saveTimers[key];
    }
    delete this.retryDelays[kind];
    for (const [key, id] of this.draftsAwaitingSave[kind]) this.removeSavedDraft(key, id);
    this.draftsAwaitingSave[kind].clear();
    const key = kind + "StorageNotice";
    if (this.state[key]) this.setState({ [key]: null });
  };

  removeSavedDraft = (key, id) => {
    // Another attempt may already have replaced the result dialog's draft.
    if (key !== "pendingResult" || this.parseJsonStorage(key, null)?.setting?.ATTEMPT_ID === id) {
      this.safeRemoveLocalStorageItem(key);
    }
  };

  finishAttemptDraft = async ({ ATTEMPT_ID: id, PRACTICE_TYPE: practice }, key = "pendingResult") => {
    const saved = await this.localDatabaseWritePromise;
    if (saved === false) {
      this.draftsAwaitingSave[practice ? "practice" : "session"].set(key, id);
    } else {
      this.removeSavedDraft(key, id);
    }
  };

  buildSessionRecord = (name, solves = []) => {
    const timestamp = Date.now();

    return {
      id: `session-${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      createdAt: timestamp,
      updatedAt: timestamp,
      solves,
    };
  };

  getActiveSessionFromList = (sessions, activeSessionId) => {
    if (!Array.isArray(sessions) || sessions.length === 0) {
      return null;
    }
    return sessions.find((session) => session.id === activeSessionId && !session.archived) ||
      sessions.find((session) => !session.archived) || sessions[0];
  };

  clearPendingSessionWrites = () => {
    this.pendingSessionWrites = [];
    this.safeRemoveLocalStorageItem("sessionChangesPending");
    this.historySaved("session");
  };

  flushPendingSessionWrites = async () => {
    if (this.sessionStorageHydrated === false) return false;
    const pending = this.pendingSessionWrites;
    if (!pending.length) return true;
    try {
      await persistSessionChangesToDatabase(pending);
      // An edit may have arrived while the database was flushing to IndexedDB.
      this.pendingSessionWrites = this.pendingSessionWrites.slice(pending.length);
      if (this.pendingSessionWrites.length) {
        this.stageHistoryChange("session");
      } else {
        this.clearPendingSessionWrites();
        this.cacheSessionPreview();
        this.homeDataChanged();
      }
      return true;
    } catch (error) {
      this.historySaveFailed("session", error);
      return false;
    }
  };

  persistLocalDatabaseSnapshot = (sessions, activeSessionId, previous) => {
    const changes = getSessionChanges(previous, sessions, activeSessionId);
    this.pendingSessionWrites = [...this.pendingSessionWrites, changes];
    this.stageHistoryChange("session");
    this.localDatabaseWritePromise = this.localDatabaseWritePromise
      .catch(() => null)
      .then(this.flushPendingSessionWrites);
    return this.localDatabaseWritePromise;
  };

  showHistoryOpenFailure = (kind, staged) => {
    clearTimeout(this.saveTimers[kind]);
    delete this.saveTimers[kind];
    if (!staged && this.storageActive) {
      this.saveTimers[kind] = setTimeout(() => this.stageHistoryChange(kind), 5000);
    }
    this.setState({ [kind + "StorageNotice"]: staged
      ? this.historyOpenFailed.message
      : "Couldn’t save " + kind + " changes. Keep JBLD open while it retries." });
  };

  openHistory = async (kind, load) => {
    // A pending browser request is still running. Never race it by opening
    // another database instance or clearing the journal on a timeout.
    const slow = setTimeout(() => {
      if (this.storageActive && !this.state[kind + "StorageNotice"]) {
        const label = kind === "library" ? "the library" : kind + " history";
        this.setState({ [kind + "StorageNotice"]: "Still opening " + label + ". Keep JBLD open." });
      }
    }, 12000);
    try {
      return await loadHistory(load, () => this.storageActive);
    } catch (error) {
      this.historyOpenFailed = historyFailure(error, kind);
      if (this.pendingSessionWrites.length && !this.sessionStorageHydrated) this.stageHistoryChange("session");
      else this.showHistoryOpenFailure(kind, true);
      if (this.practiceRecovery && !this.practiceStorageHydrated) this.stageHistoryChange("practice");
      throw error;
    } finally {
      clearTimeout(slow);
    }
  };

  hydrateHistory = async () => {
    if (!this.historySource) {
      this.sessionStorageHydrated = false;
      const recovery = this.parseJsonStorage("sessionChangesPending", []);
      if (Array.isArray(recovery)) this.pendingSessionWrites = recovery;
      this.historySource = {
        legacyDataset: this.ensureSessionStorage(),
        legacyPracticeSolves: this.practiceSolvesCache,
        startupPracticeRecovery: this.practiceRecovery,
      };
    }
    const { legacyDataset, legacyPracticeSolves, startupPracticeRecovery } = this.historySource;
    if (!this.sessionStorageHydrated) {
      const stored = await this.openHistory("session", () => bootstrapLegacyStorageIntoDatabase({
        sessions: legacyDataset.sessions, activeSessionId: legacyDataset.activeSessionId,
      }));
      const dataset = applySessionChanges(stored, this.pendingSessionWrites);
      this.sessionStorageHydrated = true;
      this.persistSessionStorage(dataset.sessions, dataset.activeSessionId, { skipDatabaseMirror: true });
      if (this.pendingSessionWrites.length) await this.flushPendingSessionWrites();
      else this.historySaved("session");
    }

    const storedPracticeSolves = await this.openHistory("practice",
      () => bootstrapPracticeStorageIntoDatabase(legacyPracticeSolves, startupPracticeRecovery));
    // A solve can finish while the database starts. Append those new attempts to
    // the full database history rather than replacing it with the recovery cache.
    const newPracticeSolves = this.practiceSolvesCache.slice(legacyPracticeSolves.length);
    this.practiceSolvesCache = newPracticeSolves.length
      ? applyPracticeRecovery(storedPracticeSolves, { solves: newPracticeSolves })
      : storedPracticeSolves;
    this.practiceStorageHydrated = true;
    this.setState({ practiceSolves: this.practiceSolvesCache });
    this.historySource = null;
    if (newPracticeSolves.length) await this.flushPendingPracticeWrites();
    else {
      this.clearPracticeRecovery();
      this.cacheRecentPracticeSolves(storedPracticeSolves);
    }

  };

  bootstrapLocalPersistence = async () => {
    if (!this.sessionStorageHydrated || !this.practiceStorageHydrated) await this.hydrateHistory();
    if (typeof window !== "undefined") {
      window.jbldDbDebug = {
        query: (sql, params = []) => queryLocalDatabase(sql, params),
        summary: () => getLocalDatabaseSummary(),
        loadDataset: () => loadDatasetFromDatabase(),
        refreshLocalCache: () => this.refreshSessionStorageFromDatabase(),
        algLibrarySummary: () => getAlgLibrarySummary(),
      };
    }

    await this.openHistory("library", async () => {
      await this.ensureBundledAlgLibraryLoaded({ strict: true });
      await bootstrapFallbackAlgLibrary();
    });
    this.historyOpenFailed = null;
    delete this.retryDelays.reopen;
    if (this.state.libraryStorageNotice) this.setState({ libraryStorageNotice: null });
    await this.refreshAlgLibrarySummary();
    if (this.storageActive) this.homeLoading = this.loadHomeBackup();
    return this.sessionStorageCache;
  };

  refreshSessionStorageFromDatabase = async () => {
    const dataset = await loadDatasetFromDatabase();
    if (dataset && Array.isArray(dataset.sessions) && dataset.sessions.length) {
      this.persistSessionStorage(dataset.sessions, dataset.activeSessionId, {
        skipDatabaseMirror: true,
      });
    }
    return dataset;
  };

  refreshAlgLibrarySummary = async () => {
    try {
      const algLibrarySummary = await getAlgLibrarySummary();
      this.setState({ algLibrarySummary });
      return algLibrarySummary;
    } catch (error) {
      console.warn("Failed to refresh alg library summary", error);
      return null;
    }
  };

  buildRecentAlgLibraryMatches = async (recentSolves = []) => {
    const refs = new Map();
    for (const solve of recentSolves) {
      for (const comm of Array.isArray(solve?.comm_stats) ? solve.comm_stats : []) {
        const ref = this.getSolveDetailsCommLookup(comm);
        if (ref) refs.set(libraryKey(ref), ref);
      }
    }
    const entries = await getAlgLibraryEntriesForCases([...refs.values()]);
    const byKey = new Map(entries.map((entry) => [
      libraryKey({ pieceType: entry.piece_type, caseCode: entry.case_code }), entry,
    ]));
    const lookup = (row) => {
      const ref = this.getSolveDetailsCommLookup(row);
      return ref && byKey.get(libraryKey(ref));
    };
    const recent = [];
    for (const solve of recentSolves) {
      if (!solve?.comm_stats?.length) continue;
      for (const row of this.reconstructLibraryRows(solve, lookup)) {
        const ref = this.getSolveDetailsCommLookup(row);
        if (!ref) continue;
        const entry = lookup(row);
        const match = entry && this.classifyLibraryAlg(row, entry);
        recent.push({
          id: `${solve.id || solve.date || "solve"}-${row.sourceIndex}`,
          solveId: solve.id || null, solveDate: solve.date || null,
          pieceType: ref.pieceType, caseCode: ref.caseCode,
          algUsed: this.formatReconstructionAlg(row) || row.alg || "",
          preferredEntry: entry || null,
          alternate: match === "alternate",
          status: !entry ? "missing" : match === "mismatch" ? "review" : "match",
        });
        if (recent.length === 12) return recent;
      }
    }
    return recent;
  };

  refreshAlgLibraryEntries = async (options = {}) => {
    const pieceType = options.pieceType || this.state.algLibraryPieceType || "all";

    const requestId = ++this.algLibraryEntriesRequestId;
    this.setState({ algLibraryLoadingEntries: true });
    await this.waitForAlgLibrary();

    const result = await getAlgLibraryEntries({
      pieceType,
      search: "",
      limit: 5000,
    });
    const recentMatches = await this.buildRecentAlgLibraryMatches(
      [...this.state.solves_stats].slice().reverse().slice(0, 8)
    );

    if (requestId !== this.algLibraryEntriesRequestId) return result;
    this.setState((currentState) => {
      const allEntries = Array.isArray(result.entries) ? result.entries : [];
      const filteredEntries = this.filterAlgLibraryEntries(allEntries, {
        search: typeof options.search === "string" ? options.search : currentState.algLibrarySearch || "",
        group: typeof options.group === "string" ? options.group : currentState.algLibraryGroup || "all",
      });
      const entries = filteredEntries;
      const existingSelection = entries.find((entry) => entry.id === currentState.algLibrarySelectedEntryId);
      const selectedEntry = existingSelection || entries[0] || null;

      return {
        algLibraryAllEntries: allEntries,
        algLibraryEntries: entries,
        algLibraryEntryTotal: entries.length,
        algLibraryLoadingEntries: false,
        algLibraryRecentMatches: recentMatches,
        algLibrarySelectedEntryId: selectedEntry ? selectedEntry.id : null,
        algLibraryDraft: selectedEntry
          ? {
              description: selectedEntry.description || "",
              alg: selectedEntry.alg || "",
              memoWord: selectedEntry.memo_word || "",
              category: selectedEntry.category || "",
              notes: selectedEntry.notes || "",
            }
          : null,
      };
    });

    return result;
  };

  filterAlgLibraryEntries = (entries = [], options = {}) => {
    const search = typeof options.search === "string" ? options.search.trim().toLowerCase() : "";
    const group = typeof options.group === "string" ? options.group : "all";
    const searchNeedles = getAlgLibrarySearchNeedles(search);

    return entries.filter((entry) => {
      const entryGroup = String(entry.category || "").trim();
      if (group !== "all" && entryGroup !== group) {
        return false;
      }

      if (!search) {
        return true;
      }

      const memoWord = String(this.getAlgLibraryDisplayMemoWord(entry) || "").trim().toLowerCase();
      if (memoWord && memoWord !== "--" && memoWord.includes(search)) return true;

      const searchableAliases = getAlgLibrarySearchAliases(entry).map((alias) => alias.toLowerCase());
      if (
        searchNeedles.length
          ? searchableAliases.some((alias) => searchNeedles.some((needle) => alias.includes(needle)))
          : searchableAliases.some((alias) => alias.includes(search))
      ) {
        return true;
      }

      const caseCode = String(entry.case_code || "").trim().toLowerCase();
      if (!caseCode) {
        return false;
      }

      if (caseCode.includes(search)) {
        return true;
      }

      return entry.piece_type === "parity" && caseCode.length === 1
        ? search.includes(caseCode)
        : false;
    });
  };

  getLibraryFilters = (state = this.state) => normalizeLibraryFilters({
    pieceType: state.algLibraryPieceType,
    group: state.algLibraryGroup,
    search: state.algLibrarySearch,
  });

  getLibraryPreferences = (saved = this.state.algLibrarySavedFilters) => ({
    version: 1, lastUsed: this.getLibraryFilters(), saved,
  });

  describeLibraryFilters = (filters) => [
    filters.pieceType === "all" ? "All types" : this.formatPieceTypeLabel(filters.pieceType),
    filters.group === "all" ? "All groups" : this.formatAlgLibraryCategory(filters.group),
    filters.search.trim() ? `“${filters.search.trim()}”` : "",
  ].filter(Boolean).join(" · ");

  openSaveLibraryFilter = () => {
    const filters = this.getLibraryFilters();
    const existing = this.state.algLibrarySavedFilters.find((entry) => sameLibraryFilters(entry.filters, filters));
    this.setState({
      libraryFilterDialog: "save",
      libraryFilterName: existing ? existing.name : this.describeLibraryFilters(filters).slice(0, 60),
      libraryFilterError: "",
    });
  };

  saveLibraryFilter = (event) => {
    event.preventDefault();
    const name = this.state.libraryFilterName.trim();
    if (!name) { this.setState({ libraryFilterError: "Enter a name for this filter." }); return; }
    const existing = this.state.algLibrarySavedFilters.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    const entry = {
      id: existing ? existing.id : `filter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      filters: this.getLibraryFilters(),
    };
    const saved = existing ? this.state.algLibrarySavedFilters.map((item) => item.id === existing.id ? entry : item)
      : [...this.state.algLibrarySavedFilters, entry];
    if (!writeLibraryPreferences(this.getLibraryPreferences(saved))) {
      this.setState({ libraryFilterError: "Filters could not be saved on this device." }); return;
    }
    this.setState({ algLibrarySavedFilters: saved, libraryFilterDialog: null, libraryFilterError: "" });
  };

  applySavedLibraryFilter = (entry) => {
    const filters = normalizeLibraryFilters(entry.filters);
    this.setState({
      algLibraryPieceType: filters.pieceType, algLibraryGroup: filters.group,
      algLibrarySearch: filters.search, algLibraryEditing: false,
      libraryFilterDialog: null, libraryFilterError: "", algLibraryTab: "search",
    });
  };

  deleteSavedLibraryFilter = (id) => {
    const saved = this.state.algLibrarySavedFilters.filter((entry) => entry.id !== id);
    if (!writeLibraryPreferences(this.getLibraryPreferences(saved))) {
      this.setState({ libraryFilterError: "Filters could not be saved on this device." }); return;
    }
    this.setState({ algLibrarySavedFilters: saved, libraryFilterError: "" });
  };

  formatAlgLibraryCategory = (category) => {
    const value = String(category || "").trim();
    if (!value) {
      return "";
    }

    const match = value.match(/^set up to (.+)$/i);
    return match ? `${match[1]} set-up` : value;
  };

  getAlgLibraryDisplayMemoWord = (entry) => {
    if (!entry) {
      return "--";
    }
    const specialType = getAlgLibrarySpecialType(entry.piece_type);
    if (specialType) {
      return formatAlgLibrarySpecialCaseLabel(specialType, entry.case_code) || "--";
    }
    return (
      entry.memo_word ||
      getDefaultAlgLibraryMemoWord(entry.piece_type, entry.case_code) ||
      "--"
    );
  };

  isAlgLibrarySpecialEntry = (entry) => Boolean(getAlgLibrarySpecialType(entry && entry.piece_type));

  applyAlgLibraryFilters = (options = {}) => {
    this.setState((currentState) => {
      const filteredEntries = this.filterAlgLibraryEntries(currentState.algLibraryAllEntries, {
        search: typeof options.search === "string" ? options.search : currentState.algLibrarySearch || "",
        group: typeof options.group === "string" ? options.group : currentState.algLibraryGroup || "all",
      });
      const existingSelection = filteredEntries.find((entry) => entry.id === currentState.algLibrarySelectedEntryId);
      const selectedEntry = existingSelection || filteredEntries[0] || null;

      return {
        algLibraryEntries: filteredEntries,
        algLibraryEntryTotal: filteredEntries.length,
        algLibrarySelectedEntryId: selectedEntry ? selectedEntry.id : null,
        algLibraryDraft: selectedEntry ? this.buildAlgLibraryDraftFromEntry(selectedEntry) : null,
      };
    });
  };

  selectAlgLibraryEntry = (entry) => {
    this.setState({
      algLibrarySelectedEntryId: entry ? entry.id : null,
      algLibraryEditing: false,
      algLibraryDraft: entry ? this.buildAlgLibraryDraftFromEntry(entry) : null,
    });
  };

  updateAlgLibraryDraftField = (field, value) => {
    this.setState((currentState) => ({
      algLibraryDraft: {
        ...(currentState.algLibraryDraft || {}),
        [field]: value,
      },
    }));
  };

  selectAlgLibraryAlternateAlg = (alg, pieceType = "") => {
    this.setState((currentState) => ({
      algLibraryDraft: this.promoteAlternateAlgInDraft(
        currentState.algLibraryDraft || {},
        alg,
        pieceType
      ),
    }));
  };

  normalizeAlternateAlgs = (value = []) => {
    const source = typeof value === "string"
      ? value.split(/\r?\n/)
      : Array.isArray(value)
        ? value
        : [];
    const seen = new Set();
    const alternates = [];

    source.forEach((alg) => {
      const text = String(alg || "").trim().replace(/\s+/g, " ");
      if (!text || seen.has(text)) {
        return;
      }
      seen.add(text);
      alternates.push(text);
    });

    return alternates;
  };

  getEntryAlternateAlgs = (entry = {}) =>
    this.normalizeAlternateAlgs(
      entry && Object.prototype.hasOwnProperty.call(entry, "alternate_algs")
        ? entry.alternate_algs
        : entry && entry.alternateAlgs
    );

  formatAlternateAlgsText = (value = []) => this.normalizeAlternateAlgs(value).join("\n");

  buildAlgLibraryDraftFromEntry = (entry = {}) => ({
    description: entry.description || "",
    alg: entry.alg || "",
    memoWord: entry.memo_word || "",
    category: entry.category || "",
    notes: entry.notes || "",
    alternateAlgs: this.getEntryAlternateAlgs(entry),
  });

  getAlgDedupKey = (algText = "", pieceType = "") =>
    this.normalizeAlgComparisonText(algText, pieceType) ||
    String(algText || "").trim().replace(/\s+/g, " ");

  buildAlternateAlgsForMainAlg = (entry = {}, nextMainAlg = "") => {
    const pieceType = entry.piece_type || entry.pieceType || "";
    const nextKey = this.getAlgDedupKey(nextMainAlg, pieceType);
    const seen = new Set();
    const alternates = [];

    [entry.alg, ...this.getEntryAlternateAlgs(entry)].forEach((alg) => {
      const text = String(alg || "").trim().replace(/\s+/g, " ");
      const key = this.getAlgDedupKey(text, pieceType);
      if (!text || !key || key === nextKey || seen.has(key)) {
        return;
      }
      seen.add(key);
      alternates.push(text);
    });

    return alternates;
  };

  promoteAlternateAlgInDraft = (draft = {}, selectedAlg = "", pieceType = "") => {
    const nextAlg = String(selectedAlg || "").trim();
    if (!nextAlg) {
      return draft;
    }

    const selectedKey = this.getAlgDedupKey(nextAlg, pieceType);
    const seen = new Set();
    const alternateAlgs = [];

    [draft.alg, ...this.normalizeAlternateAlgs(draft.alternateAlgs || draft.alternate_algs)].forEach((alg) => {
      const text = String(alg || "").trim().replace(/\s+/g, " ");
      const key = this.getAlgDedupKey(text, pieceType);
      if (!text || !key || key === selectedKey || seen.has(key)) {
        return;
      }
      seen.add(key);
      alternateAlgs.push(text);
    });

    return {
      ...draft,
      alg: nextAlg,
      alternateAlgs,
    };
  };

  renderAlternateAlgsEditor = ({
    draft = {},
    pieceType = "",
    onChange,
    onSelect,
    uncontrolled = false,
  } = {}) => {
    const alternateAlgs = this.normalizeAlternateAlgs(draft.alternateAlgs || draft.alternate_algs);
    const textareaProps = uncontrolled
      ? {
          defaultValue: this.formatAlternateAlgsText(alternateAlgs),
          key: `alternate-algs-${alternateAlgs.join("|")}`,
        }
      : {
          value: this.formatAlternateAlgsText(alternateAlgs),
        };

    return (
      <div className="alg_alternates_editor">
        <div className="alg_alternates_header">
          <span>Alternate Algs</span>
        </div>
        {alternateAlgs.length ? (
          <div className="alg_alternate_button_list">
            {alternateAlgs.map((alg) => (
              <button
                key={`${pieceType}-${alg}`}
                type="button"
                className="alg_alternate_button"
                onClick={() => onSelect && onSelect(alg)}
              >
                {this.formatAlgLibraryAlg(alg, pieceType) || alg}
              </button>
            ))}
          </div>
        ) : null}
        <textarea
          className="settings_textarea alg_library_inline_textarea alg_alternates_textarea"
          placeholder="Alternate Algs"
          {...textareaProps}
          onChange={(event) =>
            onChange && onChange(this.normalizeAlternateAlgs(event.target.value))
          }
        />
      </div>
    );
  };

  openAlgLibraryEditor = () => {
    if (!this.state.algLibrarySelectedEntryId) {
      return;
    }

    this.setState({ algLibraryEditing: true });
  };

  openAlgLibraryEditorForEntry = (entry) => {
    if (!entry) {
      return;
    }

    this.setState({
      algLibrarySelectedEntryId: entry.id,
      algLibraryEditing: true,
      algLibraryDraft: this.buildAlgLibraryDraftFromEntry(entry),
    });
  };

  closeAlgLibraryEditor = () => {
    this.setState({ algLibraryEditing: false });
  };

  jumpToAlgLibraryEntry = (entry) => {
    if (!entry) {
      return;
    }

    this.setState({
      activeView: "alg-library",
      algLibraryTab: "search",
      algLibraryPieceType: entry.piece_type || "all",
      algLibrarySearch: entry.case_code || "",
      algLibraryGroup: "all",
      algLibraryEditing: false,
    });
    this.selectAlgLibraryEntry(entry);
  };

  saveAlgLibraryEntry = async () => {
    const { algLibrarySelectedEntryId, algLibraryDraft } = this.state;
    if (!algLibrarySelectedEntryId || !algLibraryDraft) {
      return;
    }

    this.setState({
      algLibrarySavingEntry: true,
      algLibraryNotice: "Saving Alg Library entry...",
    });

    try {
      const savedEntry = await updateAlgLibraryEntry(algLibrarySelectedEntryId, algLibraryDraft);
      this.homeDataChanged();
      await this.refreshAlgLibrarySummary();
      const recentMatches = await this.buildRecentAlgLibraryMatches(
        [...this.state.solves_stats].slice().reverse().slice(0, 8)
      );
      this.setState((currentState) => ({
        ...this.mergeSavedAlgLibraryEntryState(currentState, savedEntry),
        algLibrarySavingEntry: false,
        algLibraryEditing: false,
        algLibraryNotice: `Saved ${savedEntry.case_code} in your local Alg Library.`,
        algLibraryRecentMatches: recentMatches,
        algLibraryDraft: {
          description: savedEntry.description || "",
          alg: savedEntry.alg || "",
          memoWord: savedEntry.memo_word || "",
          category: savedEntry.category || "",
          notes: savedEntry.notes || "",
          alternateAlgs: this.getEntryAlternateAlgs(savedEntry),
        },
      }));
    } catch (error) {
      this.setState({
        algLibrarySavingEntry: false,
        algLibraryNotice:
          error && error.message ? `Saving failed. ${error.message}` : "Saving failed for this Alg Library entry.",
      });
    }
  };

  buildMemoAuditRows = (entries = [], search = "") => {
    const rowsByCase = new Map();
    const assignEntry = (entry, field) => {
      const caseCode = String(entry && entry.case_code ? entry.case_code : "").trim().toUpperCase();
      if (!caseCode) {
        return;
      }

      const existingRow = rowsByCase.get(caseCode) || {
        caseCode,
        edgeEntry: null,
        cornerEntry: null,
      };
      rowsByCase.set(caseCode, {
        ...existingRow,
        [field]: entry,
      });
    };

    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      if (!entry) {
        return;
      }

      if (entry.piece_type === "edge") {
        assignEntry(entry, "edgeEntry");
      } else if (entry.piece_type === "corner") {
        assignEntry(entry, "cornerEntry");
      }
    });

    const rows = [...rowsByCase.values()]
      .map((row) => {
        const edgeMemo = String((row.edgeEntry && row.edgeEntry.memo_word) || "").trim();
        const cornerMemo = String((row.cornerEntry && row.cornerEntry.memo_word) || "").trim();
        return {
          ...row,
          edgeMemo,
          cornerMemo,
          isMismatch:
            Boolean(row.edgeEntry && row.cornerEntry) &&
            edgeMemo.toLowerCase() !== cornerMemo.toLowerCase(),
        };
      })
      .sort((left, right) => left.caseCode.localeCompare(right.caseCode));

    const query = String(search || "").trim().toLowerCase();
    if (!query) {
      return rows;
    }

    const orderedRows = [];
    const usedCases = new Set();
    const appendMatches = (predicate) => {
      rows.forEach((row) => {
        if (usedCases.has(row.caseCode) || !predicate(row)) {
          return;
        }
        usedCases.add(row.caseCode);
        orderedRows.push(row);
      });
    };

    appendMatches((row) => row.caseCode.toLowerCase().startsWith(query));
    appendMatches((row) => row.caseCode.toLowerCase().endsWith(query));
    appendMatches((row) =>
      row.edgeMemo.toLowerCase().includes(query) ||
      row.cornerMemo.toLowerCase().includes(query)
    );

    return orderedRows;
  };

  loadAllLibraryEntries = async () => {
    await this.waitForAlgLibrary();
    const result = await getAlgLibraryEntries({ limit: Number.MAX_SAFE_INTEGER });
    return result.entries || [];
  };

  saveMemoDrillWord = async (entry, word) => {
    const saved = await updateAlgLibraryMemo(entry.id, word);
    this.homeDataChanged();
    await this.refreshAlgLibrarySummary();
    this.setState((state) => ({
      ...this.mergeSavedAlgLibraryEntryState(state, saved),
      memoAuditEntries: (state.memoAuditEntries || []).map((row) => row.id === saved.id ? saved : row),
      algLibraryDraft: state.algLibrarySelectedEntryId === saved.id && state.algLibraryDraft
        ? { ...state.algLibraryDraft, memoWord: saved.memo_word || "" }
        : state.algLibraryDraft,
    }));
    return saved;
  };

  openMemoAudit = async () => {
    this.setState({
      memoAuditOpen: true,
      memoAuditLoading: true,
      memoAuditSearch: "",
      memoAuditMismatchesOnly: false,
      memoAuditNotice: null,
      memoAuditEditingCell: null,
      memoAuditDraftMemo: "",
    });

    try {
      const entries = await this.loadAllLibraryEntries();
      this.setState({
        memoAuditEntries: entries,
        memoAuditLoading: false,
      });
    } catch (error) {
      this.setState({
        memoAuditLoading: false,
        memoAuditNotice:
          error && error.message ? `Memo audit failed. ${error.message}` : "Memo audit failed to load.",
      });
    }
  };

  closeMemoAudit = () => {
    this.setState({
      memoAuditOpen: false,
      memoAuditLoading: false,
      memoAuditSearch: "",
      memoAuditMismatchesOnly: false,
      memoAuditEditingCell: null,
      memoAuditDraftMemo: "",
      memoAuditNotice: null,
    });
  };

  startMemoAuditEdit = (entry, pieceType) => {
    if (!entry) {
      return;
    }

    this.setState({
      memoAuditEditingCell: {
        entryId: entry.id,
        pieceType,
        caseCode: entry.case_code,
        originalMemo: entry.memo_word || "",
      },
      memoAuditDraftMemo: entry.memo_word || "",
      memoAuditNotice: null,
    });
  };

  cancelMemoAuditEdit = () => {
    this.setState({
      memoAuditEditingCell: null,
      memoAuditDraftMemo: "",
      memoAuditNotice: null,
    });
  };

  saveMemoAuditMemo = async (entry, memoValue = null) => {
    if (!entry || this.state.memoAuditSaving) {
      return;
    }

    const draftMemo = memoValue !== null ? memoValue : this.state.memoAuditDraftMemo;
    const originalMemo =
      this.state.memoAuditEditingCell && this.state.memoAuditEditingCell.entryId === entry.id
        ? this.state.memoAuditEditingCell.originalMemo || ""
        : entry.memo_word || "";
    if (String(draftMemo || "") === String(originalMemo || "")) {
      this.cancelMemoAuditEdit();
      return;
    }

    this.setState({
      memoAuditSaving: true,
      memoAuditNotice: "Saving memo...",
    });

    try {
      const savedEntry = await this.saveMemoDrillWord(entry, draftMemo);
      this.setState({
        memoAuditSaving: false,
        memoAuditEditingCell: null,
        memoAuditDraftMemo: "",
        memoAuditNotice: `Saved ${savedEntry.case_code}.`,
        algLibraryNotice: `Saved ${savedEntry.case_code} memo.`,
      });
    } catch (error) {
      this.setState({
        memoAuditSaving: false,
        memoAuditNotice:
          error && error.message ? `Saving failed. ${error.message}` : "Saving failed for this memo word.",
      });
    }
  };

  renderMemoAuditMemoCell = (entry, pieceType) => {
    if (!entry) {
      return <span className="memo_audit_missing">--</span>;
    }

    const editingCell = this.state.memoAuditEditingCell;
    const isEditing =
      editingCell &&
      editingCell.entryId === entry.id &&
      editingCell.pieceType === pieceType;

    if (isEditing) {
      return (
        <div className="memo_audit_edit_cell">
          <input
            type="text"
            className="settings_input memo_audit_input"
            value={this.state.memoAuditDraftMemo}
            autoFocus
            onChange={(event) => this.setState({ memoAuditDraftMemo: event.target.value })}
            onBlur={(event) => this.saveMemoAuditMemo(entry, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                const originalMemo =
                  this.state.memoAuditEditingCell && this.state.memoAuditEditingCell.originalMemo
                    ? this.state.memoAuditEditingCell.originalMemo
                    : "";
                event.currentTarget.value = originalMemo;
                this.setState({ memoAuditDraftMemo: originalMemo }, () => {
                  event.currentTarget.blur();
                });
              }
            }}
          />
        </div>
      );
    }

    return (
      <button
        type="button"
        className="memo_audit_memo_button"
        onClick={() => this.startMemoAuditEdit(entry, pieceType)}
      >
        {entry.memo_word || "--"}
      </button>
    );
  };

  waitForAlgLibrary = async () => {
    // An early navigation can arrive while the first launch is still seeding or restoring edits.
    await this.localPersistenceReady?.catch(() => null);
    return this.ensureBundledAlgLibraryLoaded({ silent: true });
  };

  ensureBundledAlgLibraryLoaded = async ({ silent = false, strict = false } = {}) => {
    const summary = await this.refreshAlgLibrarySummary();
    const totalCount = Array.isArray(summary && summary.counts)
      ? summary.counts.reduce((total, entry) => total + (Number(entry.count) || 0), 0)
      : 0;
    const savedSeedVersion = await getLocalAppMetaValue("alg_library_seed_version", null);

    if (totalCount > 0 && savedSeedVersion === BUNDLED_ALG_LIBRARY_VERSION) {
      return summary;
    }

    try {
      const entries = getBundledAlgLibraryEntries();
      await replaceBundledAlgLibraryEntries(entries, {
        previousEntries: savedSeedVersion === "2026-06-19-v5" ? getPreviousBundledAlgLibraryEntries() : [],
      });
      await setLocalAppMetaValue("alg_library_seed_version", BUNDLED_ALG_LIBRARY_VERSION);
      const nextSummary = await this.refreshAlgLibrarySummary();
      if (!silent) {
        this.setState({
          algLibraryNotice: `Loaded ${entries.length} bundled alg library entries automatically.`,
        });
      }
      return nextSummary;
    } catch (error) {
      if (strict) throw error;
      console.error("Failed to auto-load bundled alg library", error);
      const reason =
        error && error.message ? error.message : "The bundled alg library could not be loaded.";
      if (!silent) {
        this.setState({
          algLibraryNotice: `Bundled alg library failed to load. ${reason}`,
        });
      }
      return summary;
    }
  };

  persistSessionStorage = (sessions, activeSessionId, options = {}) => {
    const { skipDatabaseMirror = false } = options;
    const activeSession = this.getActiveSessionFromList(sessions, activeSessionId);
    const resolvedActiveSessionId = activeSession ? activeSession.id : activeSessionId;
    const previous = this.sessionStorageCache;
    this.sessionStorageCache = {
      sessions: Array.isArray(sessions) ? sessions : [],
      activeSessionId: resolvedActiveSessionId || null,
    };

    if (!skipDatabaseMirror) {
      this.persistLocalDatabaseSnapshot(sessions, resolvedActiveSessionId, previous);
    }
    if (skipDatabaseMirror && !this.pendingSessionWrites.length) this.cacheSessionPreview();
  };

  cacheSessionPreview = () => {
    if (this.sessionStorageHydrated === false || !this.sessionStorageCache) return;
    const { sessions, activeSessionId } = this.sessionStorageCache;
    // Only the database owns the full history. Older builds stored a second
    // active session and up to 21 full recordings inside the derived averages.
    this.safeRemoveLocalStorageItem("solves");
    this.safeRemoveLocalStorageItem("averages");
    this.safeRemoveLocalStorageItem("sessionsCompacted");
    const summary = this.buildCompactSessionStorage(sessions);
    let preview = null;
    if (this.countSessionSolves(sessions) <= FULL_SESSION_LOCAL_STORAGE_SOLVE_LIMIT) {
      try {
        // Check one solve at a time so the first few large recordings can
        // rule out the full preview without serialising the whole history.
        let budget = HISTORY_PREVIEW_CHARS;
        const fits = sessions.every((session) => (session.solves || []).every((solve) => {
          budget -= JSON.stringify(solve).length;
          return budget >= 0;
        }));
        if (fits) preview = JSON.stringify(sessions);
      } catch {
        // The summary is still useful while the database opens.
      }
    }
    if (!preview || preview.length > HISTORY_PREVIEW_CHARS || !this.safeSetStorageString("sessions", preview)) {
      this.safeSetJsonStorage("sessions", summary);
    }
    this.safeSetJsonStorage("activeSessionId", activeSessionId);
  };

  ensureSessionStorage = () => {
    // A read must never persist data or replace the last good recovery copy.
    const cached = this.sessionStorageCache;
    if (cached?.sessions?.length) {
      return { ...cached, activeSession: this.getActiveSessionFromList(cached.sessions, cached.activeSessionId) };
    }
    let sessions = this.parseJsonStorage("sessions", []);
    let activeSessionId = this.parseJsonStorage("activeSessionId", null);

    if (!Array.isArray(sessions)) {
      sessions = [];
    }

    sessions = sessions
      .filter(Boolean)
      .map((session, index) => ({
        ...session,
        id: session.id || `session-restored-${index}`,
        name: session.name || `Session ${index + 1}`,
        createdAt: session.createdAt || Date.now(),
        updatedAt: session.updatedAt || session.createdAt || Date.now(),
        solves: Array.isArray(session.solves) ? session.solves : [],
      }));

    if (sessions.length === 0) {
      const legacySolves = this.parseJsonStorage("solves", []);
      const initialSession = this.buildSessionRecord(
        legacySolves.length > 0 ? "Imported Session" : "Session 1",
        Array.isArray(legacySolves) ? legacySolves : []
      );
      sessions = [initialSession];
      activeSessionId = initialSession.id;
    }

    const activeSession = this.getActiveSessionFromList(sessions, activeSessionId);
    const resolvedActiveSessionId = activeSession ? activeSession.id : sessions[0].id;

    this.sessionStorageCache = { sessions, activeSessionId: resolvedActiveSessionId };

    return {
      sessions,
      activeSessionId: resolvedActiveSessionId,
      activeSession: this.getActiveSessionFromList(sessions, resolvedActiveSessionId),
    };
  };

  updateParseSettings = (updates) => {
    this.setState((prevState) => {
      const parse_settings = {
        ...prevState.parse_settings,
        ...updates,
      };
      this.safeSetJsonStorage("setting", parse_settings);
      return { parse_settings };
    });
  };

  getApiOrigin = () =>
    window.location.port === "8080"
      ? `${window.location.protocol}//${window.location.hostname}:8082`
      : "";

  hasCloudSync = () => isSupabaseConfigured();

  buildSolveId = () => `solve-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  apiRequest = async (path, options = {}) => {
    const response = await fetch(`${this.getApiOrigin()}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });

    const rawBody = await response.text();
    const data = rawBody ? JSON.parse(rawBody) : null;

    if (!response.ok) {
      throw new Error(
        data && data.details ? data.details : data && data.error ? data.error : `Request failed with status ${response.status}`
      );
    }

    return data;
  };

  mergeSessions = mergeRemoteSessions;

  syncSessionsWithCloud = async (preferredActiveSessionId = null) => {
    if (this.restoringLocalBackup || this.sessionStorageHydrated === false || !this.hasCloudSync() || (typeof navigator !== "undefined" && !navigator.onLine)) {
      return;
    }

    const userId = this.state.parse_settings && this.state.parse_settings.ID;
    if (!userId) {
      return;
    }

    const generation = this.restoreGeneration;
    const cloudSessions = await fetchSupabaseDataset(userId);
    if (generation !== this.restoreGeneration) return;
    const { sessions, activeSessionId } = this.ensureSessionStorage();
    const mergedSessions = this.mergeSessions(sessions, cloudSessions);
    const nextActiveSessionId = preferredActiveSessionId || activeSessionId || (mergedSessions[0] && mergedSessions[0].id);

    this.persistSessionStorage(mergedSessions, nextActiveSessionId);
    this.setState(
      {
        sessions: mergedSessions,
        activeSessionId: nextActiveSessionId,
      },
      this.initialStatsFromLocalstorage
    );

    await syncSupabaseDataset(userId, mergedSessions);
  };

  normalizeServerSolve = (solve) => ({
    ...solve,
    date: serverTimestamp(solve?.date),
    DNF: isDnfValue(solve && solve.DNF),
  });

  normalizeServerSession = (session) => ({
    id: session.id,
    name: session.name,
    puzzleType: session.puzzle_type,
    scrambleType: session.scramble_type,
    createdAt: serverTimestamp(session.created_at),
    updatedAt: serverTimestamp(session.updated_at),
    solves: Array.isArray(session.solves) ? session.solves.map(this.normalizeServerSolve) : [],
  });

  isServerSessionId = (sessionId) => {
    if (typeof sessionId === "number") {
      return Number.isFinite(sessionId);
    }

    if (typeof sessionId === "string") {
      return /^\d+$/.test(sessionId);
    }

    return false;
  };

  applyServerSessions = (serverSessions, preferredActiveSessionId = null) => {
    if (this.sessionStorageHydrated === false) return;
    const normalizedSessions = Array.isArray(serverSessions)
      ? serverSessions.map(this.normalizeServerSession)
      : [];

    if (normalizedSessions.length === 0) {
      return;
    }

    const local = this.ensureSessionStorage();
    const sessions = mergeRemoteSessions(local.sessions, normalizedSessions, { server: true });
    const preferredId = preferredActiveSessionId ?? local.activeSessionId;
    const activeSession = sessions.find((session) => !session.archived && String(session.id) === String(preferredId))
      || this.getActiveSessionFromList(sessions, normalizedSessions[0].id);
    this.persistSessionStorage(sessions, activeSession.id);
    this.setState(
      {
        sessions,
        activeSessionId: activeSession.id,
      },
      this.initialStatsFromLocalstorage
    );
  };

  syncSessionsFromServer = async () => {
    if (this.restoringLocalBackup) return;
    if (this.hasCloudSync()) {
      await this.syncSessionsWithCloud();
      return;
    }

    if (this.state.remoteParserAvailable !== true) {
      return;
    }
    const userId = this.state.parse_settings && this.state.parse_settings.ID;
    if (!userId) {
      return;
    }

    const generation = this.restoreGeneration;
    try {
      const data = await this.apiRequest(`/api/sessions?user_id=${encodeURIComponent(userId)}`, {
        method: "GET",
      });
      if (generation !== this.restoreGeneration) return;
      if (data && Array.isArray(data.sessions)) {
        this.applyServerSessions(data.sessions);
      }
    } catch (error) {
      console.warn("Failed to sync sessions from server, using local cache", error);
    }
  };

  fetchSolveDetails = async (solveId) => {
    const userId = this.state.parse_settings && this.state.parse_settings.ID;

    if (this.hasCloudSync()) {
      if (!userId || !solveId) {
        return null;
      }
      return fetchSupabaseSolveById(userId, solveId);
    }

    if (this.state.remoteParserAvailable !== true) {
      return null;
    }
    if (!userId || !solveId) {
      return null;
    }

    const data = await this.apiRequest(
      `/api/solves/${encodeURIComponent(solveId)}?user_id=${encodeURIComponent(userId)}`,
      { method: "GET" }
    );
    return data && data.solve ? this.normalizeServerSolve(data.solve) : null;
  };

  openSolveDetails = (solve) => {
    const fetchDetails = Boolean(solve?.id && !solve.practice_type && !solve.manualResult);
    const existingReason = solve && typeof solve.dnf_reason === "string" ? solve.dnf_reason.trim() : "";
    let category = "";
    let stage = "";
    const wrongExecMatch = existingReason.match(/^Wrong\s+(Edge|Corner|Parity|Flip|Twist)\s+Exec$/i);
    const forgotMemoMatch = existingReason.match(/^Forgot\s+(Edge|Corner|Parity|Flip|Twist)\s+Memo$/i);
    if (wrongExecMatch) {
      category = "Wrong Exec";
      stage = wrongExecMatch[1];
    } else if (forgotMemoMatch) {
      category = "Forgot Memo";
      stage = forgotMemoMatch[1];
    } else if (/^Wrong Exec$/i.test(existingReason)) {
      category = "Wrong Exec";
    } else if (/^Forgot Memo$/i.test(existingReason)) {
      category = "Forgot Memo";
    }
    this.solveCommEditorDraftBuffer = null;
    const savedOverrides = solve?.recommendationOverrides || { edges: [], corners: [] };
    this.setState({
      showLastSolveDetails: true,
      historySessionMenuOpen: false,
      loadingSolveDetails: fetchDetails,
      loadingSolveDetailsCommLibrary: false,
      selectedSolveDetails: solve || null,
      solveDetailsDnfCategory: category,
      solveDetailsDnfStage: stage,
      selectedSolveCommCard: null,
      solveCommEditorDraft: null,
      solveCommEditorSaving: false,
      solveDetailsLibraryByCase: {},
      solveRecommendationLoading: Boolean(solve && solve.scramble),
      solveRecommendation: null,
      solveRecommendationError: null,
      recommendationUseCurrent: false,
      solveRecommendationCycleBreakOverrides: savedOverrides,
      parsed_solve_txt: (solve && solve.txt_solve) || "No parsed solve text available yet.",
    });

    this.loadSolveDetailsCommLibrary(solve);
    this.scheduleSolveRecommendation(solve, savedOverrides, false);

    if (!fetchDetails) return;

    this.fetchSolveDetails(solve.id)
      .then((response) => {
        const current = this.state.selectedSolveDetails;
        if (!this.isSameSolveRecord(solve, current)) return;
        // Result edits made while this request was pending also take priority.
        const detailedSolve = mergeRemoteSolve(current, response);
        if (detailedSolve === current) return this.setState({ loadingSolveDetails: false });

        this.setState({
          selectedSolveDetails: detailedSolve,
          parsed_solve_txt: detailedSolve.txt_solve || "No parsed solve text available yet.",
          loadingSolveDetails: false,
        });
        this.loadSolveDetailsCommLibrary(detailedSolve);
        this.scheduleSolveRecommendation(
          detailedSolve,
          this.state.solveRecommendationCycleBreakOverrides
        );
      })
      .catch((error) => {
        console.warn("Failed to load solve details from server", error);
        if (this.isSameSolveRecord(solve, this.state.selectedSolveDetails)) this.setState({ loadingSolveDetails: false });
      });
  };

  scheduleSolveRecommendation = (
    solve,
    cycleBreakOverrides = this.state.solveRecommendationCycleBreakOverrides,
    useCurrent = this.state.recommendationUseCurrent
  ) => {
    const requestId = this.solveRecommendationRequestId + 1;
    this.solveRecommendationRequestId = requestId;

    if (!solve || !solve.scramble) {
      this.setState({
        solveRecommendationLoading: false,
        solveRecommendation: null,
        solveRecommendationError: "No scramble saved for this solve.",
      });
      return;
    }

    const parseSettings = { ...(!useCurrent && solve.recordingContext?.settings
      ? solve.recordingContext.settings : this.state.parse_settings) };
    const input = useCurrent ? { ...solve, cube_orientation: parseSettings.CUBE_OREINTATION } : solve;
    this.setState({
      solveRecommendationLoading: true,
      solveRecommendationError: null,
    });

    const schedule = typeof window !== "undefined" && window.setTimeout ? window.setTimeout : setTimeout;
    schedule(() => {
      try {
        const recommendation = buildRecommendedSolve(input, parseSettings, {
          cycleBreakOverrides,
        });
        if (requestId !== this.solveRecommendationRequestId) {
          return;
        }
        this.setState({
          solveRecommendationLoading: false,
          solveRecommendation: recommendation,
          solveRecommendationError: null,
        });
      } catch (error) {
        console.warn("Failed to build recommended solve", error);
        if (requestId !== this.solveRecommendationRequestId) {
          return;
        }
        this.setState({
          solveRecommendationLoading: false,
          solveRecommendation: null,
          solveRecommendationError: error && error.message ? error.message : "Recommended solve could not be built.",
        });
      }
    }, 0);
  };

  changeRecommendationSettings = (event) => {
    const useCurrent = event.target.checked;
    const solve = this.state.selectedSolveDetails;
    const overrides = (!useCurrent && solve.recommendationOverrides) || { edges: [], corners: [] };
    this.setState({ recommendationUseCurrent: useCurrent, solveRecommendationCycleBreakOverrides: overrides },
      () => this.scheduleSolveRecommendation(solve, overrides));
  };

  handleSolveRecommendationCycleBreakChange = (pieceType, cycleBreakIndex, sticker) => {
    if (!["edges", "corners"].includes(pieceType) || !Number.isInteger(cycleBreakIndex)) {
      return;
    }

    const currentOverrides = this.state.solveRecommendationCycleBreakOverrides || {
      edges: [],
      corners: [],
    };
    const nextTypeOverrides = [
      ...(Array.isArray(currentOverrides[pieceType]) ? currentOverrides[pieceType] : []),
    ];
    nextTypeOverrides[cycleBreakIndex] = sticker;

    const nextOverrides = {
      ...currentOverrides,
      [pieceType]: nextTypeOverrides.slice(0, cycleBreakIndex + 1),
    };

    if (!this.state.recommendationUseCurrent && this.state.selectedSolveDetails?.recordingContext) {
      this.updateCurrentSolveRecord((solve) => ({ ...solve, recommendationOverrides: nextOverrides, updatedAt: Date.now() }));
    }
    this.setState(
      { solveRecommendationCycleBreakOverrides: nextOverrides },
      () => this.scheduleSolveRecommendation(this.state.selectedSolveDetails, nextOverrides)
    );
  };

  createSessionOnServer = async (name) => {
    if (this.hasCloudSync()) {
      return this.buildSessionRecord(name);
    }

    if (this.state.remoteParserAvailable !== true) {
      return null;
    }
    const payload = {
      user_id: this.state.parse_settings.ID,
      name,
      puzzle_type: "3x3 BLD",
      scramble_type: this.state.parse_settings.SCRAMBLE_TYPE || "3x3",
    };

    const data = await this.apiRequest("/api/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    return data && data.session ? this.normalizeServerSession(data.session) : null;
  };

  setSmartCubeConnection = ({ connected, cube = null, connectionNotice = null, resetMoves = connected, cubeScanAvailable = false }) => {
    if (this.attempt) {
      this.attempt.warnings.push(connected ? "The cube reconnected during this attempt." : "The cube disconnected during this attempt.");
      resetMoves = false;
    } else if (resetMoves) {
      this.recordingEvents = [];
      this.baseline = null;
    }
    this.updateParseSettings({ SMART_CUBE: connected });
    this.setState({
      cube,
      gan: connected,
      cubeConnecting: false,
      cubeScanAvailable,
      ganAddressDevice: null,
      solve_status: connected ? "Ready for scrambling" : "Connect Cube",
      ...(resetMoves && { cube_moves: [], cube_moves_time: [], moves_to_show: "" }),
      connectionNotice,
    });
  };

  updateActiveSessionSolves = (updater, sessionId) => {
    const { sessions, activeSessionId } = this.ensureSessionStorage();
    // A timer can start on a provisional session before IndexedDB opens.
    // Keep a real session selection, but never drop the result if that
    // provisional ID disappeared when the full history arrived.
    const targetId = sessionId != null && sessions.some((row) => String(row.id) === String(sessionId))
      ? sessionId : activeSessionId;
    const nextSessions = sessions.map((session) => {
      if (String(session.id) !== String(targetId)) {
        return session;
      }

      const currentSolves = Array.isArray(session.solves) ? [...session.solves] : [];
      const nextSolves = updater(currentSolves);
      return {
        ...session,
        solves: nextSolves,
        updatedAt: Date.now(),
      };
    });

    this.persistSessionStorage(nextSessions, activeSessionId);
    this.setState({ sessions: nextSessions, activeSessionId }, this.initialStatsFromLocalstorage);
  };

  activateSession = (sessionId) => {
    const { sessions } = this.ensureSessionStorage();
    const activeSession = this.getActiveSessionFromList(sessions, sessionId);

    if (!activeSession) {
      return;
    }

    this.persistSessionStorage(sessions, activeSession.id);
    this.setState(
      {
        sessions,
        activeSessionId: activeSession.id,
      },
      this.initialStatsFromLocalstorage
    );
  };

  editSession = (sessionId, updates) => {
    const current = this.ensureSessionStorage();
    const sessions = current.sessions.map((session) => session.id === sessionId
      ? { ...session, ...updates, updatedAt: Date.now() } : session);
    if (!sessions.some((session) => !session.archived)) return;
    const activeSessionId = this.getActiveSessionFromList(sessions, current.activeSessionId).id;
    this.persistSessionStorage(sessions, activeSessionId);
    this.setState({ sessions, activeSessionId }, this.initialStatsFromLocalstorage);
  };

  moveSessionSolve = (solveId, from, to, undo = false) => {
    const current = this.ensureSessionStorage();
    const source = current.sessions.find((session) => session.id === from);
    const target = current.sessions.find((session) => session.id === to);
    const record = source?.solves.find((solve) => solve.id === solveId);
    if (!record || !target || from === to || target.solves.some((solve) => solve.id === solveId)) {
      this.setState({ sessionMove: null, undoSessionMove: null, connectionNotice: "This solve is no longer available to move." });
      return;
    }
    // Keep the recording, timestamps, penalties and analysis intact. Undo
    // moves the latest version so any intervening result edit survives.
    const now = Date.now();
    const sessions = current.sessions.map((session) => {
      if (session === source) return { ...session, updatedAt: now, solves: session.solves.filter((solve) => solve !== record) };
      if (session === target) {
        const solves = [...session.solves, record].sort((a, b) => a.date - b.date);
        return { ...session, updatedAt: now, solves };
      }
      return session;
    });
    this.persistSessionStorage(sessions, current.activeSessionId);
    this.setState({
      sessions, sessionMove: null,
      undoSessionMove: undo ? null : { solveId, from: to, to: from, name: target.name },
    }, this.initialStatsFromLocalstorage);
  };

  startNewSession = async () => {
    const name = `Session ${this.ensureSessionStorage().sessions.length + 1}`;
    let created;
    try {
      created = await this.createSessionOnServer(name);
    } catch (error) {
      console.warn("Falling back to local-only session creation", error);
    }
    const session = created || this.buildSessionRecord(name);
    // Re-read after the request. Startup or another solve may have finished.
    const sessions = [...this.ensureSessionStorage().sessions, session];
    this.persistSessionStorage(sessions, session.id);
    this.setState({ activeView: "solve", sessions, activeSessionId: session.id }, () => {
      this.initialStatsFromLocalstorage();
      this.handle_scramble();
      if (this.hasCloudSync()) {
        this.syncSessionsWithCloud(session.id).catch((error) => console.warn("Cloud sync after session creation failed", error));
      }
    });
  };

  getSessionSummary = (session) => {
    const solves = Array.isArray(session && session.solves) ? session.solves : [];
    const { completedCount, best } = historyView(solves);
    return {
      count: solves.length,
      latest: solves.length ? solves[solves.length - 1] : null,
      bestSingle: best,
      successText: solves.length ? `${completedCount}/${solves.length}` : "--",
    };
  };

  extractSolveMetricsFromText = (solveTxt) => {
    if (!solveTxt) {
      return {};
    }

    const firstLine = solveTxt.split("\n")[0] || "";
    const timeMatches = firstLine.match(/[0-9]+:?[0-9]*\.[0-9]*/g) || [];

    return {
      isDnf: firstLine.toLowerCase().includes("dnf"),
      time_solve: timeMatches[0] ? this.convert_time_to_sec(timeMatches[0]) : null,
      memo_time: timeMatches[1] ? this.convert_time_to_sec(timeMatches[1]) : null,
      exe_time: timeMatches[2] ? this.convert_time_to_sec(timeMatches[2]) : null,
      fluidness: timeMatches[3] ? parseFloat(timeMatches[3]) : null,
    };
  };

  resolveSolveDnf = (data, parsedMetrics = {}) => {
    if (data && data.DNF !== undefined) {
      return isDnfValue(data.DNF);
    }
    if (data && data.dnf !== undefined) {
      return isDnfValue(data.dnf);
    }
    if (data && data.success !== undefined) {
      return !isDnfValue(data.success);
    }
    return Boolean(parsedMetrics.isDnf);
  };

  buildFallbackSolveText = (setting, parseError) => {
    const totalTime = this.convert_sec_to_format(parseFloat(setting.TIME_SOLVE || 0));
    const memoTime = this.convert_sec_to_format(parseFloat(setting.MEMO || 0));
    const execTime = this.convert_sec_to_format(
      Math.max(parseFloat(setting.TIME_SOLVE || 0) - parseFloat(setting.MEMO || 0), 0)
    );

    return [
      setting.MEMO === null ? `Unparsed solve ${totalTime}` : `Unparsed solve ${totalTime}(${memoTime},${execTime})`,
      parseError ? `Parse error: ${parseError}` : "Solve saved without parsed reconstruction.",
      `Scramble: ${setting.SCRAMBLE || ""}`,
      `Solve: ${setting.SOLVE || ""}`,
    ].join("\n");
  };

  formatCommToken = (comm) => {
    if (!comm) {
      return null;
    }

    if (comm.parse_text) {
      return this.formatSpecialCommText(comm.parse_text);
    }

    if (comm.phase === "parity" || comm.special_type === "parity") {
      const parityTarget = comm.parity_target || comm.target_b || comm.target_a;
      return parityTarget ? `${parityTarget}-Parity` : "Parity";
    }

    if (comm.special_type === "flip") {
      return formatAlgLibrarySpecialCaseLabel("flip", [comm.target_a, comm.target_b].filter(Boolean).join(""));
    }

    if (comm.special_type === "rotation" || comm.special_type === "twist") {
      return formatAlgLibrarySpecialCaseLabel("twist", [comm.target_a, comm.target_b].filter(Boolean).join(""));
    }

    return [comm.target_a, comm.target_b].filter(Boolean).join("");
  };

  formatSpecialCommText = (text) => {
    if (!text) {
      return text;
    }

    const normalizedText = String(text)
      .trim()
      .replace(/\s+(rotation|twist)$/i, "-Twist")
      .replace(/\s+flip$/i, "-Flip")
      .replace(/\s+parity$/i, "-Parity")
      .replace(/-(rotation|twist)$/i, "-Twist")
      .replace(/-flip$/i, "-Flip")
      .replace(/-parity$/i, "-Parity");
    return normalizeAlgLibrarySpecialLabel(normalizedText);
  };

  normalizeDisplayAlgText = (algText) => {
    const displayText = Array.isArray(algText)
      ? algText.find((entry) => typeof entry === "string")
      : algText;

    if (!displayText || typeof displayText === "object") {
      return "";
    }

    return String(displayText).trim();
  };

  translateMoves = (tokens, mapping) =>
    tokens.map((token) => {
      const match = token.match(/^([A-Za-z]+)(2|')?$/);
      if (!match) {
        return token;
      }

      const mapped = mapping[match[1]];
      return mapped ? `${mapped}${match[2] || ""}`.replace(/''/g, "") : token;
    });

  applyDisplayRotation = (tokens, rotation) => {
    const baseRotation = rotation && rotation[0];
    const maps = {
      x: { U: "F", F: "D", D: "B", B: "U", E: "S'", S: "E" },
      y: { R: "B", B: "L", L: "F", F: "R", M: "S", S: "M'" },
      z: { R: "U", U: "L", L: "D", D: "R", M: "E", E: "M'" },
    };

    if (!baseRotation || !maps[baseRotation]) {
      return tokens;
    }

    let next = tokens.slice();
    const amount = rotation.endsWith("2") ? 2 : rotation.endsWith("'") ? 3 : 1;
    for (let index = 0; index < amount; index += 1) {
      next = this.translateMoves(next, maps[baseRotation]);
    }
    return next;
  };

  canonicalizeDisplayWideMove = (token) => {
    const match = token && token.match(/^(\d+)?([URFDLBurfdlb])(w?)(2|')?$/);
    if (!match) {
      return token;
    }

    const [, layers, face, wideMarker, suffix = ""] = match;
    if (layers && layers !== "2") {
      return token;
    }

    if (wideMarker || face === face.toLowerCase()) {
      return `${face.toLowerCase()}${suffix}`;
    }

    return token;
  };

  convertWideMovesForDisplay = (tokens) => {
    return tokens.map((token) => this.canonicalizeDisplayWideMove(token));
  };

  slicePairToRotation = (first, second) => {
    const pair = [first, second].sort().join(" ");
    const directPairs = {
      "D U'": ["E'", "y'"],
      "D' U": ["E", "y"],
      "L' R": ["M", "x"],
      "L R'": ["M'", "x'"],
      "B' F": ["S'", "z"],
      "B F'": ["S", "z'"],
    };

    return directPairs[pair] || null;
  };

  convertSmartCubeSlicesForDisplay = (algText) => {
    const rawTokens = this.normalizeDisplayAlgText(algText).split(/\s+/).filter(Boolean);
    const tokens = this.convertWideMovesForDisplay(rawTokens);
    const sliced = [];
    let index = 0;

    while (index < tokens.length) {
      const slicePair =
        index + 1 < tokens.length ? this.slicePairToRotation(tokens[index], tokens[index + 1]) : null;
      if (slicePair) {
        sliced.push(...slicePair);
        index += 2;
      } else {
        sliced.push(tokens[index]);
        index += 1;
      }
    }

    const output = [];
    let remainder = sliced.slice();
    while (remainder.length) {
      const token = remainder.shift();
      if (["x", "x'", "x2", "y", "y'", "y2", "z", "z'", "z2"].includes(token)) {
        remainder = this.applyDisplayRotation(remainder, token);
      } else {
        output.push(token);
      }
    }

    return output.join(" ");
  };

  expandSliceMovesForDisplay = (algText) => {
    const rawTokens = this.normalizeDisplayAlgText(algText).split(/\s+/).filter(Boolean);
    if (!rawTokens.length) {
      return "";
    }

    const expandDoubles = [];
    rawTokens.forEach((token) => {
      const match = token.match(/^([MES])(2|')?$/i);
      if (!match) {
        expandDoubles.push(token);
        return;
      }

      const base = match[1].toUpperCase();
      const suffix = match[2] || "";
      if (suffix === "2") {
        expandDoubles.push(base, base);
      } else if (suffix === "'") {
        expandDoubles.push(`${base}'`);
      } else {
        expandDoubles.push(base);
      }
    });

    const sliceExpansion = {
      M: { turns: ["L'", "R"], unwindRotation: "x'" },
      "M'": { turns: ["L", "R'"], unwindRotation: "x" },
      E: { turns: ["D'", "U"], unwindRotation: "y'" },
      "E'": { turns: ["D", "U'"], unwindRotation: "y" },
      S: { turns: ["B", "F'"], unwindRotation: "z" },
      "S'": { turns: ["B'", "F"], unwindRotation: "z'" },
    };

    const output = [];
    let remainder = this.convertWideMovesForDisplay(expandDoubles);

    while (remainder.length) {
      const token = remainder.shift();
      const expansion = sliceExpansion[token];
      if (!expansion) {
        output.push(token);
        continue;
      }

      output.push(...expansion.turns);
      remainder = this.applyDisplayRotation(remainder, expansion.unwindRotation);
    }

    return output.join(" ");
  };

  getCommutingSliceRunConfig = (axis) => ({
    x: { negative: "L", slice: "M", positive: "R", pairSign: 1 },
    y: { negative: "D", slice: "E", positive: "U", pairSign: 1 },
    z: { negative: "B", slice: "S", positive: "F", pairSign: -1 },
  }[axis] || null);

  parseCommutingSliceRunToken = (token) => {
    const normalizedToken = String(token || "").trim().replace(/[\u2018\u2019]/g, "'");
    const match = normalizedToken.match(/^([LMRDUESFB])(2'?|'?)?$/);
    if (!match) {
      return null;
    }

    const base = match[1];
    return {
      base,
      amount: this.getAlgReviewComparisonAmount(match[2] || ""),
      axis: this.getAlgReviewComparisonAxis(base),
    };
  };

  reduceCommutingSliceRunAmounts = (axis, amounts) => {
    const config = this.getCommutingSliceRunConfig(axis);
    if (!config) {
      return amounts;
    }

    const nextAmounts = {
      negative: ((Number(amounts.negative) || 0) % 4 + 4) % 4,
      slice: ((Number(amounts.slice) || 0) % 4 + 4) % 4,
      positive: ((Number(amounts.positive) || 0) % 4 + 4) % 4,
    };

    if (nextAmounts.negative && nextAmounts.positive && (nextAmounts.negative + nextAmounts.positive) % 4 === 0) {
      const pairAmount = config.pairSign === -1
        ? (4 - nextAmounts.positive) % 4
        : nextAmounts.positive;
      nextAmounts.slice = (nextAmounts.slice + pairAmount) % 4;
      nextAmounts.negative = 0;
      nextAmounts.positive = 0;
    }

    return nextAmounts;
  };

  simplifyCommutingSliceRunTokens = (tokens = []) => {
    const output = [];
    let index = 0;

    while (index < tokens.length) {
      const firstMove = this.parseCommutingSliceRunToken(tokens[index]);
      if (!firstMove || !firstMove.axis) {
        output.push(tokens[index]);
        index += 1;
        continue;
      }

      const run = [];
      while (index < tokens.length) {
        const move = this.parseCommutingSliceRunToken(tokens[index]);
        if (!move || move.axis !== firstMove.axis) {
          break;
        }
        run.push(move);
        index += 1;
      }

      const config = this.getCommutingSliceRunConfig(firstMove.axis);
      if (!config) {
        output.push(...run.map((move) => this.getAlgReviewComparisonToken(move)));
        continue;
      }

      const amounts = run.reduce(
        (acc, move) => {
          if (move.base === config.negative) {
            acc.negative = (acc.negative + move.amount) % 4;
          } else if (move.base === config.slice) {
            acc.slice = (acc.slice + move.amount) % 4;
          } else if (move.base === config.positive) {
            acc.positive = (acc.positive + move.amount) % 4;
          }
          return acc;
        },
        { negative: 0, slice: 0, positive: 0 }
      );
      const reducedAmounts = this.reduceCommutingSliceRunAmounts(firstMove.axis, amounts);
      [
        [config.negative, reducedAmounts.negative],
        [config.slice, reducedAmounts.slice],
        [config.positive, reducedAmounts.positive],
      ].forEach(([base, amount]) => {
        const suffix = this.getAlgReviewComparisonSuffix(amount);
        if (suffix !== null) {
          output.push(`${base}${suffix}`);
        }
      });
    }

    return output;
  };

  compactRepeatedTurns = (algText, { convertSlices = true, reduceCommutingSlices = true } = {}) => {
    const displayText = convertSlices === "preserve"
      ? this.normalizeDisplayAlgText(algText)
      : convertSlices
        ? this.convertSmartCubeSlicesForDisplay(algText)
        : this.expandSliceMovesForDisplay(algText);
    if (!displayText) {
      return "";
    }

    const rawTokens = displayText.split(/\s+/).filter(Boolean);
    const tokens = reduceCommutingSlices ? this.simplifyCommutingSliceRunTokens(rawTokens) : rawTokens;
    const compacted = [];
    const getTurnParts = (token) => {
      if (!token) {
        return null;
      }
      const match = token.match(/^(.+?)(2|')?$/);
      if (!match || match[2] === "2") {
        return null;
      }
      return {
        base: match[1],
        suffix: match[2] || "",
      };
    };

    for (let index = 0; index < tokens.length; index += 1) {
      const current = getTurnParts(tokens[index]);
      const next = getTurnParts(tokens[index + 1]);

      if (
        current &&
        next &&
        current.base === next.base &&
        current.suffix === next.suffix
      ) {
        compacted.push(`${current.base}2`);
        index += 1;
      } else {
        compacted.push(tokens[index]);
      }
    }

    return this.simplifyTurnSequence(compacted.join(" ")) || "";
  };

  normalizeAlgComparisonText = (algText, pieceType) => {
    const compacted = this.compactRepeatedTurns(algText, {
      convertSlices: pieceType === "edge",
    });
    if (!compacted) {
      return "";
    }

    const tokens = compacted
      .split(/\s+/)
      .filter(Boolean)
      .map((token) => {
        const normalizedToken = String(token).trim();
        return normalizedToken.endsWith("2'") ? normalizedToken.slice(0, -1) : normalizedToken;
      });

    const commutingOppositePairs = new Set(["U:D", "D:U", "L:R", "R:L", "F:B", "B:F"]);
    const baseForToken = (token) => String(token).replace(/(2|')$/, "");
    const axisOrder = { D: 0, U: 1, L: 0, R: 1, B: 0, F: 1 };

    for (let index = 0; index < tokens.length - 1; index += 1) {
      const firstBase = baseForToken(tokens[index]);
      const secondBase = baseForToken(tokens[index + 1]);
      if (!commutingOppositePairs.has(`${firstBase}:${secondBase}`)) {
        continue;
      }

      if ((axisOrder[firstBase] || 0) > (axisOrder[secondBase] || 0)) {
        const current = tokens[index];
        tokens[index] = tokens[index + 1];
        tokens[index + 1] = current;
      }
    }

    return tokens.join(" ");
  };

  getAlgReviewComparisonAmount = (suffix = "") => {
    if (suffix === "2" || suffix === "2'") {
      return 2;
    }
    if (suffix === "'") {
      return 3;
    }
    return 1;
  };

  getAlgReviewComparisonSuffix = (amount) => {
    const normalizedAmount = ((Number(amount) || 0) % 4 + 4) % 4;
    if (normalizedAmount === 1) {
      return "";
    }
    if (normalizedAmount === 2) {
      return "2";
    }
    if (normalizedAmount === 3) {
      return "'";
    }
    return null;
  };

  getAlgReviewComparisonAxis = (base) => {
    if (["R", "L", "M"].includes(base)) {
      return "x";
    }
    if (["U", "D", "E"].includes(base)) {
      return "y";
    }
    if (["F", "B", "S"].includes(base)) {
      return "z";
    }
    return "";
  };

  parseAlgReviewComparisonMove = (token) => {
    const normalizedToken = this.normalizeAlgReviewMoveToken(token);
    const match = normalizedToken.match(/^(.+?)(2'?|'?)?$/);
    if (!match) {
      return null;
    }

    return {
      base: match[1],
      amount: this.getAlgReviewComparisonAmount(match[2] || ""),
    };
  };

  buildAlgReviewAtomicMove = (base, amount, sourceIndex) => {
    const normalizedAmount = ((Number(amount) || 0) % 4 + 4) % 4;
    if (!normalizedAmount) {
      return null;
    }

    return {
      base,
      amount: normalizedAmount,
      axis: this.getAlgReviewComparisonAxis(base),
      sourceIndices: [sourceIndex],
    };
  };

  expandAlgReviewComparisonMove = (token, sourceIndex = 0) => {
    const parsed = this.parseAlgReviewComparisonMove(token);
    if (!parsed) {
      return [{
        token: String(token || ""),
        axis: "",
        sourceIndices: [sourceIndex],
      }];
    }

    const wideExpansions = {
      Rw: [["R", 1], ["M", -1]],
      Lw: [["L", 1], ["M", 1]],
      Uw: [["U", 1], ["E", -1]],
      Dw: [["D", 1], ["E", 1]],
      Fw: [["F", 1], ["S", 1]],
      Bw: [["B", 1], ["S", -1]],
    };
    const wideExpansion = wideExpansions[parsed.base];
    const expandedMoves = wideExpansion
      ? wideExpansion.map(([base, direction]) =>
          this.buildAlgReviewAtomicMove(base, parsed.amount * direction, sourceIndex)
        )
      : [this.buildAlgReviewAtomicMove(parsed.base, parsed.amount, sourceIndex)];

    return expandedMoves.filter(Boolean);
  };

  getAlgReviewComparisonToken = (move) => {
    if (move && move.token) {
      return move.token;
    }

    const suffix = this.getAlgReviewComparisonSuffix(move && move.amount);
    return suffix === null || !move ? "" : `${move.base}${suffix}`;
  };

  canonicalizeAlgReviewComparisonAtoms = (atoms = []) => {
    const axisBaseOrder = {
      x: ["L", "M", "R"],
      y: ["D", "E", "U"],
      z: ["B", "S", "F"],
    };
    const roleForBase = (axis, base) => {
      const config = this.getCommutingSliceRunConfig(axis);
      if (!config) {
        return null;
      }
      if (base === config.negative) {
        return "negative";
      }
      if (base === config.slice) {
        return "slice";
      }
      if (base === config.positive) {
        return "positive";
      }
      return null;
    };
    const canonicalAtoms = [];
    let index = 0;

    while (index < atoms.length) {
      const axis = atoms[index] && atoms[index].axis;
      if (!axis || !axisBaseOrder[axis]) {
        canonicalAtoms.push({
          token: this.getAlgReviewComparisonToken(atoms[index]),
          sourceIndices: atoms[index] && atoms[index].sourceIndices ? atoms[index].sourceIndices : [],
        });
        index += 1;
        continue;
      }

      const run = [];
      while (index < atoms.length && atoms[index].axis === axis) {
        run.push(atoms[index]);
        index += 1;
      }

      const config = this.getCommutingSliceRunConfig(axis);
      const sourceIndicesByRole = { negative: [], slice: [], positive: [] };
      const amounts = run.reduce(
        (acc, move) => {
          const role = roleForBase(axis, move.base);
          if (!role) {
            return acc;
          }
          acc[role] = (acc[role] + move.amount) % 4;
          sourceIndicesByRole[role].push(...(move.sourceIndices || []));
          return acc;
        },
        { negative: 0, slice: 0, positive: 0 }
      );
      const reducedAmounts = this.reduceCommutingSliceRunAmounts(axis, amounts);
      if (
        config &&
        amounts.negative &&
        amounts.positive &&
        reducedAmounts.negative === 0 &&
        reducedAmounts.positive === 0
      ) {
        sourceIndicesByRole.slice.push(...sourceIndicesByRole.negative, ...sourceIndicesByRole.positive);
        sourceIndicesByRole.negative = [];
        sourceIndicesByRole.positive = [];
      }

      axisBaseOrder[axis].forEach((base) => {
        const role = roleForBase(axis, base);
        const amount = role ? reducedAmounts[role] : 0;
        if (!role) {
          return;
        }

        const suffix = this.getAlgReviewComparisonSuffix(amount);
        if (suffix === null) {
          return;
        }

        canonicalAtoms.push({
          token: `${base}${suffix}`,
          sourceIndices: sourceIndicesByRole[role],
        });
      });
    }

    return canonicalAtoms.filter((move) => move.token);
  };

  buildAlgReviewComparisonSequence = (algTextOrMoves = []) => {
    const displayTokens = Array.isArray(algTextOrMoves)
      ? algTextOrMoves.map((move) => String(move || "").trim()).filter(Boolean)
      : this.splitAlgReviewMoves(algTextOrMoves);
    const atoms = displayTokens.flatMap((token, index) =>
      this.expandAlgReviewComparisonMove(token, index)
    );
    const canonicalAtoms = this.canonicalizeAlgReviewComparisonAtoms(atoms);

    return {
      displayTokens,
      canonicalAtoms,
      canonicalTokens: canonicalAtoms.map((move) => move.token),
    };
  };

  getAlgReviewMatchedPerformedCanonicalIndices = (libraryTokens = [], performedTokens = []) => {
    const rows = libraryTokens.length + 1;
    const columns = performedTokens.length + 1;
    const table = Array.from({ length: rows }, () => Array(columns).fill(0));

    for (let row = 1; row < rows; row += 1) {
      for (let column = 1; column < columns; column += 1) {
        table[row][column] = libraryTokens[row - 1] === performedTokens[column - 1]
          ? table[row - 1][column - 1] + 1
          : Math.max(table[row - 1][column], table[row][column - 1]);
      }
    }

    const matchedPerformedIndices = new Set();
    let row = libraryTokens.length;
    let column = performedTokens.length;
    while (row > 0 && column > 0) {
      if (libraryTokens[row - 1] === performedTokens[column - 1]) {
        matchedPerformedIndices.add(column - 1);
        row -= 1;
        column -= 1;
      } else if (table[row - 1][column] >= table[row][column - 1]) {
        row -= 1;
      } else {
        column -= 1;
      }
    }

    return matchedPerformedIndices;
  };

  buildAlgReviewAlignmentColumns = (libraryAtoms = [], performedAtoms = []) => {
    const rowCount = libraryAtoms.length + 1;
    const columnCount = performedAtoms.length + 1;
    const cells = Array.from({ length: rowCount }, () =>
      Array.from({ length: columnCount }, () => ({ cost: 0, action: null }))
    );

    for (let row = 1; row < rowCount; row += 1) {
      cells[row][0] = { cost: row, action: "delete" };
    }
    for (let column = 1; column < columnCount; column += 1) {
      cells[0][column] = { cost: column, action: "insert" };
    }

    for (let row = 1; row < rowCount; row += 1) {
      for (let column = 1; column < columnCount; column += 1) {
        const libraryToken = libraryAtoms[row - 1] && libraryAtoms[row - 1].token;
        const performedToken = performedAtoms[column - 1] && performedAtoms[column - 1].token;
        const substitutionCost = libraryToken === performedToken ? 0 : 1;
        const choices = [
          { cost: cells[row - 1][column - 1].cost + substitutionCost, action: "diagonal" },
          { cost: cells[row - 1][column].cost + 1, action: "delete" },
          { cost: cells[row][column - 1].cost + 1, action: "insert" },
        ];
        cells[row][column] = choices.reduce((best, choice) =>
          choice.cost < best.cost ? choice : best
        );
      }
    }

    const columns = [];
    let row = libraryAtoms.length;
    let column = performedAtoms.length;
    while (row > 0 || column > 0) {
      const action = cells[row][column].action;
      if (action === "diagonal") {
        const libraryAtom = libraryAtoms[row - 1];
        const performedAtom = performedAtoms[column - 1];
        columns.unshift({
          libraryAtom,
          performedAtom,
          matches: Boolean(libraryAtom && performedAtom && libraryAtom.token === performedAtom.token),
        });
        row -= 1;
        column -= 1;
      } else if (action === "delete") {
        columns.unshift({
          libraryAtom: libraryAtoms[row - 1],
          performedAtom: null,
          matches: false,
        });
        row -= 1;
      } else {
        columns.unshift({
          libraryAtom: null,
          performedAtom: performedAtoms[column - 1],
          matches: false,
        });
        column -= 1;
      }
    }

    return columns;
  };

  buildAlgReviewAlignedCells = (columns = [], side = "library", displayTokens = [], fullMatch = false) => {
    const atomKey = side === "performed" ? "performedAtom" : "libraryAtom";
    const cells = [];
    let index = 0;

    while (index < columns.length) {
      const atom = columns[index][atomKey];
      if (!atom) {
        cells.push({ token: "", status: "blank", colSpan: 1 });
        index += 1;
        continue;
      }

      const sourceIndex = atom.sourceIndices && atom.sourceIndices.length ? atom.sourceIndices[0] : `atom-${index}`;
      let colSpan = 1;
      let allColumnsMatch = Boolean(columns[index].matches);
      let anyColumnMismatch = !columns[index].matches;

      while (index + colSpan < columns.length) {
        const nextAtom = columns[index + colSpan][atomKey];
        const nextSourceIndex =
          nextAtom && nextAtom.sourceIndices && nextAtom.sourceIndices.length
            ? nextAtom.sourceIndices[0]
            : null;
        if (!nextAtom || nextSourceIndex !== sourceIndex) {
          break;
        }

        allColumnsMatch = allColumnsMatch && Boolean(columns[index + colSpan].matches);
        anyColumnMismatch = anyColumnMismatch || !columns[index + colSpan].matches;
        colSpan += 1;
      }

      cells.push({
        token: displayTokens[sourceIndex] || this.getAlgReviewComparisonToken(atom),
        status: fullMatch
          ? "match"
          : side === "performed" && anyColumnMismatch
            ? "mismatch"
            : allColumnsMatch
              ? "match"
              : "neutral",
        colSpan,
      });
      index += colSpan;
    }

    return cells;
  };

  compareAlgReviewMoveSequences = (libraryAlg = "", performedMoves = []) => {
    const librarySequence = this.buildAlgReviewComparisonSequence(libraryAlg);
    const performedSequence = this.buildAlgReviewComparisonSequence(performedMoves);
    const matches =
      librarySequence.canonicalTokens.length === performedSequence.canonicalTokens.length &&
      librarySequence.canonicalTokens.every((token, index) => token === performedSequence.canonicalTokens[index]);
    const matchedCanonicalIndices = matches
      ? new Set(performedSequence.canonicalAtoms.map((_move, index) => index))
      : this.getAlgReviewMatchedPerformedCanonicalIndices(
          librarySequence.canonicalTokens,
          performedSequence.canonicalTokens
        );
    const displayTokenStatus = performedSequence.displayTokens.map((_token, tokenIndex) => {
      const relatedCanonicalIndices = performedSequence.canonicalAtoms.reduce((indices, move, canonicalIndex) => {
        return (move.sourceIndices || []).includes(tokenIndex) ? [...indices, canonicalIndex] : indices;
      }, []);
      return relatedCanonicalIndices.length &&
        relatedCanonicalIndices.every((canonicalIndex) => matchedCanonicalIndices.has(canonicalIndex))
        ? "match"
        : "mismatch";
    });
    const alignedColumns = this.buildAlgReviewAlignmentColumns(
      librarySequence.canonicalAtoms,
      performedSequence.canonicalAtoms
    );

    return {
      matches,
      libraryTokens: librarySequence.displayTokens,
      performedTokens: performedSequence.displayTokens.map((token, index) => ({
        token,
        status: matches ? "match" : displayTokenStatus[index],
      })),
      libraryCells: this.buildAlgReviewAlignedCells(
        alignedColumns,
        "library",
        librarySequence.displayTokens,
        matches
      ),
      performedCells: this.buildAlgReviewAlignedCells(
        alignedColumns,
        "performed",
        performedSequence.displayTokens,
        matches
      ),
      columnCount: Math.max(alignedColumns.length, 1),
    };
  };

  simplifyTurnSequence = (algText) => {
    const displayText = this.normalizeDisplayAlgText(algText);
    if (!displayText) {
      return "";
    }

    const amountForSuffix = (suffix) => {
      if (suffix === "2") {
        return 2;
      }
      if (suffix === "'") {
        return 3;
      }
      return 1;
    };
    const suffixForAmount = (amount) => {
      if (amount === 1) {
        return "";
      }
      if (amount === 2) {
        return "2";
      }
      if (amount === 3) {
        return "'";
      }
      return null;
    };
    const parseTurn = (token) => {
      if (!token) {
        return null;
      }
      const match = token.match(/^(.+?)(2|')?$/);
      return match ? { base: match[1], amount: amountForSuffix(match[2] || "") } : null;
    };
    const output = [];

    displayText.split(/\s+/).filter(Boolean).forEach((token) => {
      const current = parseTurn(token);
      const previousToken = output[output.length - 1];
      const previous = parseTurn(previousToken);

      if (!current || !previous || current.base !== previous.base) {
        output.push(token);
        return;
      }

      const combinedAmount = (previous.amount + current.amount) % 4;
      output.pop();
      const suffix = suffixForAmount(combinedAmount);
      if (suffix !== null) {
        output.push(`${current.base}${suffix}`);
      }
    });

    return output.join(" ");
  };

  formatReconstructionAlg = (comm) => {
    if (comm?.wideMatch) return comm.wideMatch.alg;
    if (comm?.restoredAlg) return comm.restoredAlg;
    const edge = comm?.phase === "edge" || (comm?.phase === "unknown" && comm.displayPhase === "edge");
    const formattedAlg = this.compactRepeatedTurns(comm && comm.alg, {
      convertSlices: edge,
      reduceCommutingSlices: edge,
    });
    return [formattedAlg, comm && comm.implicit_rotation].filter(Boolean).join(" ");
  };

  formatAlgLibraryAlg = (algText, pieceType) =>
    this.compactRepeatedTurns(algText, {
      convertSlices: pieceType === "edge",
    });

  formatReconstructionLine = (comm) =>
    [
      this.formatReconstructionAlg(comm),
      comm && comm.label ? `(${comm.label})` : null,
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

  formatScrambleForDetails = (scramble) =>
    this.simplifyTurnSequence(this.normalizeDisplayAlgText(scramble)) || "--";

  formatCommTimingPair = (comm) => {
    const recog = comm && Number.isFinite(comm.recogDuration) ? Number(comm.recogDuration) : null;
    const exec = comm && Number.isFinite(comm.execDuration) ? Number(comm.execDuration) : null;
    const total =
      recog !== null && exec !== null
        ? recog + exec
        : recog !== null
          ? recog
          : exec;
    return total !== null ? this.formatInlineDuration(total) : "--";
  };

  formatCommTimingValue = (seconds) => {
    return Number.isFinite(seconds) ? seconds.toFixed(1) : "--";
  };

  renderPhaseTime = (rows) => {
    let seconds = 0;
    for (const { recogDuration, execDuration } of rows) {
      if (!Number.isFinite(recogDuration) || !Number.isFinite(execDuration)) {
        return null;
      }
      seconds += recogDuration + execDuration;
    }
    const time = this.convert_sec_to_format(Math.round(seconds * 100) / 100);
    return <span className="reconstruction_phase_detail"> ({time})</span>;
  };

  assignReconstructionDisplayPhases = (rows = []) => {
    const nextKnownDisplayPhases = new Array(rows.length).fill(null);
    let nextKnown = null;

    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index];
      if (row.phase === "edge") {
        nextKnown = "edge";
      } else if (row.phase === "corner" || row.phase === "parity") {
        nextKnown = "corner";
      }
      nextKnownDisplayPhases[index] = nextKnown;
    }

    let currentDisplayPhase = nextKnownDisplayPhases[0] || "edge";
    return rows.map((row, index) => {
      if (row.phase === "edge") {
        currentDisplayPhase = "edge";
      } else if (row.phase === "corner" || row.phase === "parity") {
        currentDisplayPhase = "corner";
      } else if (row.phase === "unknown") {
        currentDisplayPhase = currentDisplayPhase || nextKnownDisplayPhases[index] || "edge";
      }

      return {
        ...row,
        displayPhase: currentDisplayPhase || nextKnownDisplayPhases[index] || "edge",
      };
    });
  };

  groupCommBreakdown = (commStats = []) => {
    return this.assignReconstructionDisplayPhases(commStats).reduce(
      (groups, comm) => {
        const token = this.formatCommToken(comm);
        if (comm.phase === "edge" || (comm.phase === "unknown" && comm.displayPhase === "edge")) {
          if (token) {
            groups.edges.push(token);
          }
        } else if (comm.phase === "corner" || (comm.phase === "unknown" && comm.displayPhase === "corner")) {
          if (token) {
            groups.corners.push(token);
          }
        } else if (comm.phase === "parity") {
          if (token) {
            groups.parity.push(token);
          }
        }
        return groups;
      },
      { edges: [], corners: [], parity: [] }
    );
  };

  formatSolveResultLabel = (solve) => {
    if (!solve) {
      return "--";
    }
    const time = this.convert_sec_to_format(solve.time_solve);
    return `${isDnfValue(solve.DNF) ? `DNF (${time})` : time}${Number(solve.result_penalty) === 2 ? " +2" : ""}`;
  };

  formatSplitTime = (value) => {
    const seconds = this.convert_time_to_sec(String(value));
    return Number.isFinite(seconds) ? this.convert_sec_to_format(seconds) : "—";
  };

  getTimerDisplayMs = (latestSolve) => {
    if (
      Number.isFinite(this.state.timeStart) &&
      Number.isFinite(this.state.timeFinish) &&
      this.state.timeFinish > this.state.timeStart
    ) {
      return this.state.timeFinish - this.state.timeStart;
    }

    const latestTime = readMeasurement(latestSolve?.time_solve);
    return Number.isFinite(latestTime) ? Math.round(latestTime * 1000) : 0;
  };

  getLatestSolveCommLines = (solve) => {
    if (!solve || !Array.isArray(solve.comm_stats)) {
      return [];
    }

    const groups = this.groupCommBreakdown(solve.comm_stats);
    const lines = [];

    if (groups.edges.length) {
      lines.push({ label: "Edges", value: groups.edges.join(", ") });
    }
    if (groups.corners.length) {
      lines.push({ label: "Corners", value: groups.corners.join(", ") });
    }
    if (groups.parity.length) {
      lines.push({ label: "Parity", value: groups.parity.join(", ") });
    }

    return lines;
  };

  formatCommElapsedTime = (solve, comms) => {
    if (!solve || !Array.isArray(comms) || !comms.length) {
      return null;
    }

    const timedOffsets =
      Array.isArray(solve.move_timeline) && solve.move_timeline.length
        ? solve.move_timeline
            .map((move) => (Number.isFinite(move.time_offset) ? move.time_offset : null))
            .filter((value) => value !== null)
        : [];

    if (!timedOffsets.length) {
      return null;
    }

    const lastMoveOffset = timedOffsets[timedOffsets.length - 1];
    let previousOffset = 0;
    let total = 0;

    comms.forEach((comm) => {
      const endIndex = Number(comm.move_end_index);
      const moveOffset =
        Number.isFinite(endIndex) && endIndex > 0 && endIndex <= timedOffsets.length
          ? timedOffsets[endIndex - 1]
          : null;

      if (moveOffset !== null) {
        total += Math.max(moveOffset - previousOffset, 0);
        previousOffset = moveOffset;
      }
    });

    if (!total && lastMoveOffset) {
      total = lastMoveOffset;
    }

    return total ? this.formatInlineDuration(total) : null;
  };

  formatCornerPhaseElapsedTime = (solve, edgeComms, cornerComms) => {
    if (!solve || !Array.isArray(cornerComms) || !cornerComms.length) {
      return null;
    }

    const offsets = this.getTimedMoveOffsets(solve);
    const lastCornerBoundary = this.getCommBoundary(
      cornerComms[cornerComms.length - 1],
      null
    );
    const lastEdge =
      Array.isArray(edgeComms) && edgeComms.length
        ? edgeComms[edgeComms.length - 1]
        : null;
    const lastEdgeBoundary = lastEdge ? this.getCommBoundary(lastEdge, null) : null;
    const endOffset =
      lastCornerBoundary.end !== null
        ? offsets[lastCornerBoundary.end - 1]
        : null;
    const startOffset =
      lastEdgeBoundary && lastEdgeBoundary.end !== null
        ? offsets[lastEdgeBoundary.end - 1]
        : 0;

    if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) {
      return null;
    }

    return this.formatInlineDuration(Math.max(endOffset - startOffset, 0));
  };

  getTimedMoveOffsets = (solve) =>
    Array.isArray(solve && solve.move_timeline)
      ? solve.move_timeline.map((move) => {
          // Preserve move indices even when a timestamp is missing.
          const offset = move?.time_offset;
          return offset != null && offset !== "" && Number.isFinite(Number(offset)) ? Number(offset) : undefined;
        })
      : [];

  getCommBoundary = (comm, fallbackStart) => {
    const start = Number(comm && comm.move_start_index);
    const end = Number(comm && comm.move_end_index);
    const length = Number(comm && (comm.alg_length || comm.moveCount));
    const resolvedEnd = Number.isFinite(end) && end > 0
      ? end
      : Number.isFinite(fallbackStart) && Number.isFinite(length)
        ? fallbackStart + length - 1
        : null;
    const resolvedStart = Number.isFinite(start) && start > 0
      ? start
      : Number.isFinite(resolvedEnd) && Number.isFinite(length)
        ? Math.max(resolvedEnd - length + 1, 1)
        : fallbackStart;

    return {
      start: Number.isFinite(resolvedStart) ? resolvedStart : null,
      end: Number.isFinite(resolvedEnd) ? resolvedEnd : null,
    };
  };

  getCommSpanSeconds = (solve, comms) => {
    const offsets = this.getTimedMoveOffsets(solve);
    if (!offsets.length || !Array.isArray(comms) || !comms.length) {
      return null;
    }

    let fallbackStart = 1;
    const boundaries = comms
      .map((comm) => {
        const boundary = this.getCommBoundary(comm, fallbackStart);
        if (boundary.end !== null) {
          fallbackStart = boundary.end + 1;
        }
        return boundary;
      })
      .filter(({ start, end }) => start !== null && end !== null);

    if (!boundaries.length) {
      return null;
    }

    const startIndex = Math.min(...boundaries.map(({ start }) => start));
    const endIndex = Math.max(...boundaries.map(({ end }) => end));
    const startOffset = offsets[Math.max(startIndex - 1, 0)];
    const endOffset = offsets[Math.max(endIndex - 1, 0)];

    if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) {
      return null;
    }

    return Math.max(endOffset - startOffset, 0);
  };

  getCommDurationSeconds = (solve, comm, previousEndIndex = 0) => {
    if (comm && comm.exec_time !== null && comm.exec_time !== undefined && Number.isFinite(Number(comm.exec_time))) {
      return Number(comm.exec_time);
    }
    if (comm && comm.alg_time !== null && comm.alg_time !== undefined && Number.isFinite(Number(comm.alg_time))) {
      return Number(comm.alg_time);
    }

    const offsets = this.getTimedMoveOffsets(solve);
    if (!offsets.length) {
      return null;
    }

    const boundary = this.getCommBoundary(comm, previousEndIndex + 1);
    if (boundary.end === null) {
      return null;
    }

    const startOffset =
      boundary.start !== null && boundary.start > 1
        ? offsets[boundary.start - 2]
        : 0;
    const endOffset = offsets[boundary.end - 1];

    if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) {
      return null;
    }

    return Math.max(endOffset - startOffset, 0);
  };

  getCommTimingSeconds = (solve, comm, previousEndIndex = 0, offsets = this.getTimedMoveOffsets(solve)) => {
    const boundary = this.getCommBoundary(comm, previousEndIndex + 1);
    const providedRecog = readMeasurement(comm?.recog_time);
    const providedExec = readMeasurement(comm?.exec_time) ?? readMeasurement(comm?.alg_time);

    if (!offsets.length || boundary.start === null || boundary.end === null) {
      return {
        recog: providedRecog,
        exec: providedExec,
      };
    }

    const startOffset = offsets[boundary.start - 1];
    const endOffset = offsets[boundary.end - 1];
    const previousEndOffset = previousEndIndex > 0 ? offsets[previousEndIndex - 1] : 0;

    return {
      recog:
        Number.isFinite(startOffset) && Number.isFinite(previousEndOffset)
          ? Math.max(startOffset - previousEndOffset, 0)
          : providedRecog,
      exec:
        Number.isFinite(startOffset) && Number.isFinite(endOffset)
          ? Math.max(endOffset - startOffset, 0)
          : providedExec,
    };
  };

  enrichCommStatsWithTiming = (commStats = [], moveTimeline = []) => {
    if (!Array.isArray(commStats) || !commStats.length) {
      return [];
    }

    const timingSolve = { move_timeline: Array.isArray(moveTimeline) ? moveTimeline : [] };
    const offsets = this.getTimedMoveOffsets(timingSolve);
    let previousEndIndex = 0;

    return commStats.map((comm) => {
      const boundary = this.getCommBoundary(comm, previousEndIndex + 1);
      const timing = this.getCommTimingSeconds(timingSolve, comm, previousEndIndex, offsets);

      if (boundary.end !== null) {
        previousEndIndex = boundary.end;
      }

      return {
        ...comm,
        recog_time: Number.isFinite(timing.recog) ? timing.recog : comm.recog_time,
        exec_time: Number.isFinite(timing.exec) ? timing.exec : comm.exec_time,
      };
    });
  };

  formatCommSummaryToken = (comm) => {
    const token = this.formatCommToken(comm);
    if (!token) {
      return "";
    }

    return this.formatSpecialCommText(token);
  };

  formatSolveDetailsCommLabel = (comm) => {
    const label = this.formatCommSummaryToken(comm);
    if (!label) {
      return { primary: "--", secondary: "" };
    }

    if (/-Parity$/i.test(label)) {
      return {
        primary: label.replace(/-Parity$/i, ""),
        secondary: "Prty",
      };
    }

    if (/-Flip$/i.test(label)) {
      return {
        primary: label.replace(/-Flip$/i, ""),
        secondary: "Flip",
      };
    }

    if (/-Twist$/i.test(label)) {
      return {
        primary: label.replace(/-Twist$/i, ""),
        secondary: "Twst",
      };
    }

    return { primary: label, secondary: "" };
  };

  getSolveDetailsCommLookup = (comm) => {
    const label = this.formatCommSummaryToken(comm);
    if (!comm || !label) {
      return null;
    }

    if (comm.phase === "parity" || comm.special_type === "parity") {
      return {
        label,
        pieceType: "parity",
        caseCode: normalizeAlgLibraryCaseCode("parity", label.replace(/-Parity$/i, "")),
      };
    }

    if (comm.special_type === "flip") {
      return {
        label,
        pieceType: "flip",
        caseCode: normalizeAlgLibraryCaseCode("flip", label.replace(/-Flip$/i, "")),
      };
    }

    if (comm.special_type === "rotation" || comm.special_type === "twist") {
      return {
        label,
        pieceType: "twist",
        caseCode: normalizeAlgLibraryCaseCode("twist", label.replace(/-Twist$/i, "")),
      };
    }

    if (comm.phase === "edge" || comm.phase === "corner") {
      return {
        label,
        pieceType: comm.phase,
        caseCode: label,
      };
    }

    return null;
  };

  mergeSavedAlgLibraryEntryState = (currentState, savedEntry) => {
    if (!savedEntry) {
      return {};
    }

    const patchEntry = (entry) =>
      entry && this.getAlgReviewEntryKey(entry) === this.getAlgReviewEntryKey(savedEntry)
        ? { ...entry, ...savedEntry }
        : entry;
    const patchEntryList = (entries) => (Array.isArray(entries) ? entries.map(patchEntry) : entries);
    const solveDetailsLibraryByCase = Object.keys(currentState.solveDetailsLibraryByCase || {}).reduce((acc, key) => {
      const entry = currentState.solveDetailsLibraryByCase[key];
      acc[key] = patchEntry(entry);
      return acc;
    }, {});

    return {
      algLibraryAllEntries: patchEntryList(currentState.algLibraryAllEntries),
      algLibraryEntries: patchEntryList(currentState.algLibraryEntries),
      algReviewEntries: patchEntryList(currentState.algReviewEntries),
      drillFlowEntries: patchEntryList(currentState.drillFlowEntries),
      drillStatsEntries: patchEntryList(currentState.drillStatsEntries),
      drillQueue: patchEntryList(currentState.drillQueue),
      drillReviewEntries: patchEntryList(currentState.drillReviewEntries),
      drillCurrentEntry: patchEntry(currentState.drillCurrentEntry),
      drillNextEntry: patchEntry(currentState.drillNextEntry),
      drillExecutingEntry: patchEntry(currentState.drillExecutingEntry),
      drillLastCommEntry: patchEntry(currentState.drillLastCommEntry),
      solveDetailsLibraryByCase,
    };
  };

  buildAlgLibraryCaseRefsFromComms = (commStats = []) => {
    const seen = new Set();
    const refs = [];
    (Array.isArray(commStats) ? commStats : []).forEach((comm) => {
      const lookup = this.getSolveDetailsCommLookup(comm);
      if (!lookup) {
        return;
      }

      const key = this.buildSolveDetailsCaseKey(lookup.pieceType, lookup.caseCode);
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ pieceType: lookup.pieceType, caseCode: lookup.caseCode });
      }
    });
    return refs;
  };

  buildAlgLibraryCaseRefsFromEntries = (entries = []) => {
    const seen = new Set();
    const refs = [];
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      const pieceType = entry && (entry.piece_type || entry.pieceType);
      const caseCode = entry && (entry.case_code || entry.caseCode);
      if (!pieceType || !caseCode) {
        return;
      }

      const key = this.buildSolveDetailsCaseKey(pieceType, caseCode);
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ pieceType, caseCode });
      }
    });
    return refs;
  };

  mergeSeenAlgLibraryEntriesIntoState = (updatedEntries = []) => {
    if (!Array.isArray(updatedEntries) || !updatedEntries.length) {
      return;
    }

    const updatedByKey = new Map(
      updatedEntries.map((entry) => [
        this.buildSolveDetailsCaseKey(entry.piece_type, entry.case_code),
        entry,
      ])
    );
    const mergeEntries = (entries = []) =>
      Array.isArray(entries)
        ? entries.map((entry) => {
            const updatedEntry = updatedByKey.get(this.buildSolveDetailsCaseKey(entry.piece_type, entry.case_code));
            return updatedEntry ? { ...entry, last_seen_at: updatedEntry.last_seen_at } : entry;
          })
        : entries;

    this.setState((currentState) => ({
      algLibraryAllEntries: mergeEntries(currentState.algLibraryAllEntries),
      algLibraryEntries: mergeEntries(currentState.algLibraryEntries),
      solveDetailsLibraryByCase: Object.keys(currentState.solveDetailsLibraryByCase || {}).reduce((acc, key) => {
        const entry = currentState.solveDetailsLibraryByCase[key];
        const updatedEntry = updatedByKey.get(key);
        acc[key] = updatedEntry ? { ...entry, last_seen_at: updatedEntry.last_seen_at } : entry;
        return acc;
      }, {}),
    }));
  };

  markAlgLibraryCasesSeen = (caseRefs = [], seenAt = Date.now()) => {
    if (!Array.isArray(caseRefs) || !caseRefs.length) {
      return Promise.resolve([]);
    }

    return markAlgLibraryEntriesSeen(caseRefs, seenAt)
      .then((updatedEntries) => {
        if (updatedEntries.length) this.homeDataChanged();
        this.mergeSeenAlgLibraryEntriesIntoState(updatedEntries);
        return updatedEntries;
      })
      .catch((error) => {
        console.warn("Failed to update alg last-seen time", error);
        return [];
      });
  };

  markAlgLibraryCommsSeen = (commStats = [], seenAt = Date.now()) =>
    this.markAlgLibraryCasesSeen(this.buildAlgLibraryCaseRefsFromComms(commStats), seenAt);

  markAlgLibraryEntriesSeen = (entries = [], seenAt = Date.now()) =>
    this.markAlgLibraryCasesSeen(this.buildAlgLibraryCaseRefsFromEntries(entries), seenAt);

  getSolveDetailsLibraryEntry = (comm) => {
    const lookup = this.getSolveDetailsCommLookup(comm);
    return lookup && this.state.solveDetailsLibraryByCase[
      this.buildSolveDetailsCaseKey(lookup.pieceType, lookup.caseCode)
    ];
  };

  getSolveDetailsCommStatus = (comm) => {
    const entry = this.getSolveDetailsLibraryEntry(comm);
    if (!entry) return this.state.loadingSolveDetailsCommLibrary ? null : "missing";
    return this.classifyLibraryAlg(comm, entry);
  };

  classifyLibraryAlg = (comm, entry) => {
    if (comm.wideMatch) return comm.wideMatch.preferred ? "match" : "alternate";
    const canonical = comm.restoredAlg
      ? (alg) => this.buildAlgReviewComparisonSequence(alg).canonicalTokens.join(" ")
      : (alg) => this.normalizeAlgComparisonText(alg || "", entry.piece_type);
    const used = canonical(comm.restoredAlg || comm.alg);
    if (!used) return "mismatch";
    if (used === canonical(entry.alg)) return "match";
    return this.getEntryAlternateAlgs(entry).some((alg) => used === canonical(alg)) ? "alternate" : "mismatch";
  };

  buildSolveDetailsCaseKey = (pieceType, caseCode) =>
    `${pieceType}:${normalizeAlgLibraryCaseCode(pieceType, caseCode)}`;

  loadSolveDetailsCommLibrary = async (solve) => {
    const commStats = Array.isArray(solve && solve.comm_stats) ? solve.comm_stats : [];
    const lookups = commStats.map(this.getSolveDetailsCommLookup).filter(Boolean);

    if (!lookups.length) {
      this.setState({
        loadingSolveDetailsCommLibrary: false,
        solveDetailsLibraryByCase: {},
        selectedSolveCommCard: null,
      });
      return;
    }

    const caseRefs = [];
    const seen = new Set();
    lookups.forEach((lookup) => {
      const key = this.buildSolveDetailsCaseKey(lookup.pieceType, lookup.caseCode);
      if (!seen.has(key)) {
        seen.add(key);
        caseRefs.push({
          pieceType: lookup.pieceType,
          caseCode: lookup.caseCode,
        });
      }
    });

    this.setState({ loadingSolveDetailsCommLibrary: true });

    try {
      await this.localPersistenceReady?.catch(() => null);
      const entries = await getAlgLibraryEntriesForCases(caseRefs);
      const libraryByCase = {};
      entries.forEach((entry) => {
        libraryByCase[this.buildSolveDetailsCaseKey(entry.piece_type, entry.case_code)] = entry;
      });

      this.setState({
        loadingSolveDetailsCommLibrary: false,
        solveDetailsLibraryByCase: libraryByCase,
      });
    } catch (error) {
      console.warn("Failed to load solve-details comm library entries", error);
      this.setState({
        loadingSolveDetailsCommLibrary: false,
        solveDetailsLibraryByCase: {},
      });
    }
  };

  openSolveDetailsCommCard = (comm) => {
    if (!comm) {
      return;
    }

    this.solveCommEditorDraftBuffer = null;
    this.setState({
      selectedSolveCommCard: comm,
      solveCommEditorDraft: null,
      solveCommEditorSaving: false,
    });
  };

  closeSolveDetailsCommCard = () => {
    this.solveCommEditorDraftBuffer = null;
    this.setState({
      selectedSolveCommCard: null,
      solveCommEditorDraft: null,
      solveCommEditorSaving: false,
    });
  };

  refreshSelectedSolveDetails = () => {
    const solve = this.state.selectedSolveDetails;
    if (!solve) {
      return;
    }

    this.openSolveDetails(solve);
  };

  openSolveDetailsCommEditor = (entry) => {
    if (!entry) {
      return;
    }

    const draft = this.buildAlgLibraryDraftFromEntry(entry);
    this.solveCommEditorDraftBuffer = draft;

    this.setState({
      solveCommEditorSaving: false,
      solveCommEditorDraft: draft,
      solveCommSaveFailed: false,
    });
  };

  updateSolveCommEditorDraftField = (field, value) => {
    this.solveCommEditorDraftBuffer = {
      ...(this.solveCommEditorDraftBuffer || this.state.solveCommEditorDraft || {}),
      [field]: value,
    };
  };

  selectSolveCommAlternateAlg = (alg, pieceType = "") => {
    const draft = this.promoteAlternateAlgInDraft(
      this.solveCommEditorDraftBuffer || this.state.solveCommEditorDraft || {},
      alg,
      pieceType
    );
    this.solveCommEditorDraftBuffer = draft;
    this.setState({ solveCommEditorDraft: draft });
  };

  saveSolveDetailsCommEditor = async () => {
    const { selectedSolveCommCard, solveCommEditorDraft } = this.state;
    const draft = this.solveCommEditorDraftBuffer || solveCommEditorDraft;
    const lookup = selectedSolveCommCard ? this.getSolveDetailsCommLookup(selectedSolveCommCard) : null;
    if (!lookup || !draft) {
      return;
    }

    const caseKey = this.buildSolveDetailsCaseKey(lookup.pieceType, lookup.caseCode);
    const entry = this.state.solveDetailsLibraryByCase[caseKey] || null;
    if (!entry) {
      return;
    }

    this.setState({ solveCommEditorSaving: true, solveCommSaveFailed: false });

    try {
      const savedEntry = await updateAlgLibraryEntry(entry.id, draft);
      this.homeDataChanged();
      await this.refreshAlgLibrarySummary();
      this.solveCommEditorDraftBuffer = null;
      this.setState((currentState) => {
        const mergedState = this.mergeSavedAlgLibraryEntryState(currentState, savedEntry);
        return {
          ...mergedState,
          solveCommEditorSaving: false,
          solveCommEditorDraft: null,
          solveDetailsLibraryByCase: {
            ...mergedState.solveDetailsLibraryByCase,
            [caseKey]: savedEntry,
          },
        };
      });
    } catch (error) {
      console.warn("Failed to save solve-details comm edit", error);
      this.setState({ solveCommEditorSaving: false, solveCommSaveFailed: true });
    }
  };

  getSolveDetailsMemoWord = (comm) => {
    if (!comm || comm.phase === "unknown") {
      return "?";
    }

    const entry = this.getSolveDetailsLibraryEntry(comm);
    const memoWord = entry && typeof entry.memo_word === "string" ? entry.memo_word.trim() : "";

    return memoWord || "?";
  };

  getSolveDetailsMemoLines = (details) => {
    if (!details) {
      return null;
    }

    const buildLine = (rows) => {
      const sourceRows = Array.isArray(rows) ? rows : [];
      const words = sourceRows.map(this.getSolveDetailsMemoWord);
      return sourceRows.length ? words.join(", ") : "--";
    };

    return {
      corners: buildLine(details.cornerRows || []),
      edges: buildLine(details.edgeRows || []),
    };
  };

  closeSolveDetailsModal = () => {
    this.solveCommEditorDraftBuffer = null;
    this.setState({
      showLastSolveDetails: false,
      showSolveScramble: false,
      loadingSolveDetails: false,
      loadingSolveDetailsCommLibrary: false,
      selectedSolveDetails: null,
      selectedSolveCommCard: null,
      solveCommEditorDraft: null,
      solveCommEditorSaving: false,
      solveDetailsLibraryByCase: {},
      solveDetailsDnfCategory: "",
      solveDetailsDnfStage: "",
    });
  };

  isSameSolveRecord = (left, right) => {
    if (!left || !right) {
      return false;
    }

    if (left.id && right.id) {
      return left.id === right.id;
    }

    return left.date && right.date && left.date === right.date;
  };

  updateCurrentSolveRecord = (updater, options = {}) => {
    return this.updateSolveRecord(this.state.selectedSolveDetails, updater, options);
  };

  updateSolveRecord = (selectedSolve, updater, options = {}) => {
    const { closeModal = false } = options;
    if (!selectedSolve) return;

    if (selectedSolve.practice_type && !this.practiceStorageHydrated && this.localPersistenceReady) {
      return this.localPersistenceReady.then(() => this.updateSolveRecord(selectedSolve, updater, options)).catch(() => {
        this.setState({ connectionNotice: "Practice history is still unavailable. Export a backup before editing it." });
      });
    }

    let nextSelectedSolve = null;
    let updated = false;

    const updateSolves = (solveStats) =>
      solveStats.reduce((nextSolves, solve) => {
        if (!updated && this.isSameSolveRecord(solve, selectedSolve)) {
          updated = true;
          const nextSolve = updater({ ...solve });
          if (nextSolve) {
            nextSelectedSolve = nextSolve;
            nextSolves.push(nextSolve);
          }
          return nextSolves;
        }

        nextSolves.push(solve);
        return nextSolves;
      }, []);

    if (selectedSolve.practice_type) {
      this.persistPracticeSolves(updateSolves(this.practiceSolvesCache));
    } else {
      this.updateActiveSessionSolves(updateSolves);
    }

    if (!updated) {
      return;
    }

    if (closeModal) {
      this.closeSolveDetailsModal();
      return;
    }

    if (this.isSameSolveRecord(selectedSolve, this.state.selectedSolveDetails)) {
      this.setState({ selectedSolveDetails: nextSelectedSolve });
    }
    return this.localDatabaseWritePromise;
  };

  deleteSelectedSolve = () => {
    if (!this.state.selectedSolveDetails) {
      return;
    }

    if (!window.confirm("Delete this solve?")) {
      return;
    }

    this.updateCurrentSolveRecord(() => null, { closeModal: true });
  };

  saveSelectedSolveDnfReason = () => {
    const category = this.state.solveDetailsDnfCategory || "";
    const stage = this.state.solveDetailsDnfStage || "";
    let reason = "";

    if (category === "Wrong Exec") {
      reason = stage ? `Wrong ${stage} Exec` : "Wrong Exec";
    } else if (category === "Forgot Memo") {
      reason = stage ? `Forgot ${stage} Memo` : "Forgot Memo";
    }

    this.updateCurrentSolveRecord((solve) => ({
      ...solve,
      DNF: isDnfValue(solve.DNF) || Boolean(reason),
      dnf_reason: reason,
      dnf_confirmation: reason === solve.dnf_reason ? solve.dnf_confirmation : null,
    }));
  };

  clearSelectedSolveDnfReason = () => {
    this.setState(
      {
        solveDetailsDnfCategory: "",
        solveDetailsDnfStage: "",
      },
      () => {
        this.updateCurrentSolveRecord((solve) => ({
          ...solve,
          dnf_reason: "",
          dnf_confirmation: null,
        }));
      }
    );
  };

  handleSolveDetailsDnfCategoryChange = (value) => {
    this.setState(
      {
        solveDetailsDnfCategory: value,
      },
      () => {
        if (value) {
          this.saveSelectedSolveDnfReason();
        } else {
          this.clearSelectedSolveDnfReason();
        }
      }
    );
  };

  handleSolveDetailsDnfStageChange = (value) => {
    this.setState(
      {
        solveDetailsDnfStage: value,
      },
      () => {
        if (this.state.solveDetailsDnfCategory) {
          this.saveSelectedSolveDnfReason();
        }
      }
    );
  };

  openSolveResultEditor = (solve, suggestion = null) => {
    const reason = typeof solve.dnf_reason === "string" ? solve.dnf_reason : "";
    const draft = !reason && getSolveResult(solve) === "dnf" ? suggestion : null;
    const { category, stage } = parseDnfReason(reason);
    const customReason = formatDnfReason(category, stage).toLowerCase() === reason.toLowerCase() ? "" : reason;
    this.setState({
      solveResultEditor: {
        solve,
        result: getSolveResult(solve),
        category: customReason || category || draft?.category || "",
        stage: customReason ? "" : stage || draft?.stage || "",
        suggestion: draft,
        customReason,
      },
    });
  };

  updateSolveResultEditor = (patch) => {
    this.setState((state) => ({ solveResultEditor: { ...state.solveResultEditor, ...patch } }));
  };

  saveNewAttempt = (setting, solve) => {
    const append = (solves, row) => solves.some((item) => item.id === row.id) ? solves : [...solves, row];
    if (setting.PRACTICE_TYPE) {
      this.persistPracticeSolves(append(this.practiceSolvesCache, {
        ...solve, practice_type: setting.PRACTICE_TYPE, practice_label: this.getPracticeLabel(setting.PRACTICE_TYPE),
      }));
    } else {
      this.updateActiveSessionSolves((solves) => append(solves, solve), setting.LOCAL_SESSION_ID);
    }
    this.markAlgLibraryCommsSeen(solve.comm_stats, solve.date);
  };

  saveSolveResultEditor = async (event) => {
    event.preventDefault();
    const editor = this.state.solveResultEditor;
    if (!editor?.result || this.state.solveResultSaving) return;
    this.setState({ solveResultSaving: true });
    const saveResult = (solve) => {
      const result = getSolveResult(solve) === editor.result ? solve : applySolveResult(solve, editor.result);
      const reason = formatDnfReason(editor.category, editor.stage) || editor.category;
      const dnfReason = editor.result === "dnf" ? reason : "";
      const confirmation = editor.result === "dnf" && editor.category === editor.suggestion?.category &&
        (!editor.suggestion?.stage || editor.stage === editor.suggestion.stage)
        ? editor.suggestion?.confirmation : null;
      return {
        ...result, dnf_reason: dnfReason,
        dnf_confirmation: confirmation || (dnfReason && dnfReason === solve.dnf_reason ? solve.dnf_confirmation : null),
        updatedAt: Date.now(),
      };
    };
    try {
      if (editor.newAttempt) {
        this.saveNewAttempt(editor.newAttempt, saveResult(editor.solve));
      } else {
        await this.updateSolveRecord(editor.solve, saveResult);
      }
      if (editor.newAttempt) await this.finishAttemptDraft(editor.newAttempt);
      else await this.localDatabaseWritePromise;
      this.setState({ solveResultEditor: null });
    } finally {
      this.setState({ solveResultSaving: false });
    }
  };

  copySelectedSolveScramble = async () => {
    const scramble = this.state.selectedSolveDetails && this.state.selectedSolveDetails.scramble;
    if (!scramble) return;
    try {
      await navigator.clipboard.writeText(scramble);
      this.setState({ solveScrambleCopied: "Copied" });
    } catch (_error) {
      this.setState({ solveScrambleCopied: "Copy unavailable. Select the scramble to copy it." });
    }
  };

  renderHistorySolve = (solve, pool = [], canMove = false) => {
    const dnf = isDnfValue(solve.DNF);
    const plusTwo = Number(solve.result_penalty) === 2;
    const rank = this.getSolveRankInSession(solve, pool);
    const label = this.formatSolveResultLabel(solve);
    const memo = this.formatSplitTime(solve.memo_time);
    const exec = this.formatSplitTime(solve.exe_time);
    const date = formatSydneyDateTime(solve.date, { includeYear: true });
    return (
      <article key={solve.id || solve.date} className="history_card history_card_interactive history_record">
        <button type="button" className="history_time_button" aria-label={`Adjust result ${label}`}
          aria-haspopup="dialog"
          onClick={() => this.openSolveResultEditor(solve)}>
          {this.convert_sec_to_format(solve.time_solve)}{plusTwo && <small> +2</small>}
        </button>
        {dnf ? <span className="history_dnf_badge">DNF</span>
          : <span className="history_outcome">{plusTwo ? "+2 penalty" : `Success${rank ? ` · #${rank}` : ""}`}</span>}
        <button type="button" className="history_details_button" onClick={() => this.openSolveDetails(solve)}
          aria-haspopup="dialog" aria-label={`Open solve details ${label}, Memo ${memo}, Exec ${exec}, ${date}`}>
          <span className="history_split_times">{memo}<span className="history_split_bar"> | </span>{exec}</span>
          <time>{date}</time>
        </button>
        {canMove && solve.id && (
          <button type="button" className="history_move" aria-label={`Move solve ${label} to another session`}
            title="Move to another session" aria-haspopup="dialog"
            onClick={() => this.setState({ sessionMove: { from: this.state.activeSessionId, solveId: solve.id, label, date } })}>
            Move
          </button>
        )}
      </article>
    );
  };

  getDrillPieceTypeOptions = () => [
    { value: "edge", label: "Edges" },
    { value: "corner", label: "Corners" },
    { value: "flip", label: "Flips" },
    { value: "twist", label: "Twists" },
    { value: "parity", label: "Parity" },
  ];

  getAlgReviewGroupLabel = (value) => {
    if (!value || value === "all") {
      return "All";
    }
    return value;
  };

  getAlgReviewEntryKey = (entry) => {
    if (!entry) {
      return "unknown";
    }
    return entry.id || `${entry.piece_type || "case"}:${entry.case_code || ""}`;
  };

  formatDrillSeconds = (seconds) => {
    const value = Number(seconds);
    return Number.isFinite(value) ? value.toFixed(1) : "--";
  };

  formatPieceTypeLabel = (pieceType) => {
    const value = String(pieceType || "").trim();
    if (!value) {
      return "";
    }
    const lowerValue = value.toLowerCase();
    const labels = {
      edge: "Edge",
      corner: "Corner",
      flip: "Flip",
      twist: "Twist",
      parity: "Parity",
    };
    return labels[lowerValue] || `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
  };

  renderRecentCommCardContent = ({
    caseCode = "--",
    showIdentity = true,
    pieceType = "",
    category = "",
    memoWord = "--",
    description = "",
    libraryAlg = "--",
    performedAlg = "--",
    statusLabel = "",
    statusKey = "review",
    footerLabel = "",
  } = {}) => {
    const pieceLabel = this.formatPieceTypeLabel(pieceType);
    const categoryLabel = this.formatAlgLibraryCategory(category);
    const metaLabel = [pieceLabel, categoryLabel].filter(Boolean).join(" | ");

    return (
      <React.Fragment>
        {showIdentity ? (
          <div className="comm_recent_header">
            <strong>{caseCode || "--"}</strong>
            <span>{metaLabel}</span>
          </div>
        ) : categoryLabel && <span className="section_meta">{categoryLabel}</span>}
        <div className="comm_recent_memo_row">
          <strong>{memoWord || "--"}</strong>
          <span>{description || "No comm notation saved"}</span>
        </div>
        <div className="comm_recent_alg_rows">
          <span>Library</span>
          <strong className="comm_recent_alg_value">{libraryAlg || "--"}</strong>
          <span>Used</span>
          <strong className="comm_recent_alg_value">{performedAlg || "--"}</strong>
        </div>
        <div className="comm_recent_footer">
          {statusLabel ? (
            <span className={`drill_attempt_status drill_attempt_status_${statusKey}`}>
              {statusLabel}
            </span>
          ) : (
            <span></span>
          )}
          <span>{footerLabel}</span>
        </div>
      </React.Fragment>
    );
  };

  renderRecentCommCard = ({ cardKey = null, className = "", onClick = null, ...cardData } = {}) => {
    if (onClick) {
      return (
        <button
          key={cardKey}
          type="button"
          className={`comm_recent_card ${className}`.trim()}
          onClick={onClick}
        >
          {this.renderRecentCommCardContent(cardData)}
        </button>
      );
    }

    return (
      <article key={cardKey} className={`comm_recent_card ${className}`.trim()}>
        {this.renderRecentCommCardContent(cardData)}
      </article>
    );
  };

  getRecentDrillAttemptRecords = (limit = 30) => {
    const records = Array.isArray(this.state.algReviewAttemptRecords) ? this.state.algReviewAttemptRecords : [];
    return records.slice(-limit).reverse();
  };

  formatDrillAttemptStatus = (record) => {
    if (record && record.skipped) {
      return "Skipped";
    }
    return record && record.matched ? "Matched" : "Review";
  };

  getDrillStatsTypeOptions = () => [
    { value: "all", label: "All" },
    { value: "edge", label: "Edges" },
    { value: "corner", label: "Corners" },
    { value: "twist", label: "Twist" },
    { value: "flip", label: "Flip" },
    { value: "parity", label: "Parity" },
  ];

  filterDrillStatsRecordsByType = (records = [], pieceType = "all") => {
    const selectedType = String(pieceType || "all").toLowerCase();
    const sourceRecords = Array.isArray(records) ? records : [];
    if (selectedType === "all") {
      return sourceRecords;
    }

    return sourceRecords.filter((record) => {
      const rawType = record ? record.piece_type || record.pieceType : "";
      const recordType = String(rawType || "").toLowerCase();
      return recordType === selectedType;
    });
  };

  getDrillRecordLastSeenTime = (record) => {
    const value = record && (record.lastSeenAt || record.last_seen_at || record.lastSeen);
    const parsed = new Date(value || "2026-01-01T00:00:00.000Z").getTime();
    return Number.isFinite(parsed) ? parsed : new Date("2026-01-01T00:00:00.000Z").getTime();
  };

  getDrillLastSeenAgeDays = (record, now = Date.now()) => {
    const completedAt = record && record.completedAt ? new Date(record.completedAt).getTime() : Number(now);
    const endTime = Number.isFinite(completedAt) ? completedAt : Number(now);
    const ageMs = Math.max(0, endTime - this.getDrillRecordLastSeenTime(record));
    return ageMs / (24 * 60 * 60 * 1000);
  };

  formatDrillLastSeenAge = (days) => {
    const value = Number(days);
    if (!Number.isFinite(value)) {
      return "--";
    }
    if (value < 1) {
      return "<1d";
    }
    if (value < 45) {
      return `${Math.round(value)}d`;
    }
    return `${Math.round(value / 7)}w`;
  };

  getDrillCurrentLastSeenAgeDays = (record, now = Date.now()) => {
    const endTime = Number(now);
    const ageMs = Math.max(0, (Number.isFinite(endTime) ? endTime : Date.now()) - this.getDrillRecordLastSeenTime(record));
    return ageMs / (24 * 60 * 60 * 1000);
  };

  getDrillLastSeenBucketCounts = (records = [], now = Date.now()) => {
    const end = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const today = formatSydneyDateKey(end);
    const times = (Array.isArray(records) ? records : []).map(this.getDrillRecordLastSeenTime);
    const day = 24 * 60 * 60 * 1000;
    const thisWeek = times.filter((time) => time >= end - 7 * day).length;

    return {
      total: times.length,
      today: times.filter((time) => formatSydneyDateKey(time) === today).length,
      thisWeek,
      overWeek: times.length - thisWeek,
      overMonth: times.filter((time) => time < end - 30 * day).length,
    };
  };

  getDrillLastSeenMinimumDays = () => {
    const value = Number(this.state.drillLastSeenMinimumDays);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  filterDrillEntriesByLastSeenMinimum = (entries = [], minimumDays = this.getDrillLastSeenMinimumDays()) => {
    const threshold = Number(minimumDays);
    const normalizedThreshold = Number.isFinite(threshold) && threshold > 0 ? threshold : 0;
    const sourceEntries = Array.isArray(entries) ? entries : [];
    if (normalizedThreshold <= 0) {
      return sourceEntries;
    }

    return sourceEntries.filter(
      (entry) => this.getDrillCurrentLastSeenAgeDays(entry) >= normalizedThreshold
    );
  };

  getDrillLastSeenBoxPlot = (records = []) => {
    const values = (Array.isArray(records) ? records : [])
      .map((record) => this.getDrillLastSeenAgeDays(record))
      .filter((value) => Number.isFinite(value))
      .sort((left, right) => left - right);

    if (!values.length) {
      return null;
    }

    const quantile = (percentile) => {
      if (values.length === 1) {
        return values[0];
      }
      const position = (values.length - 1) * percentile;
      const lower = Math.floor(position);
      const upper = Math.ceil(position);
      const weight = position - lower;
      return values[lower] * (1 - weight) + values[upper] * weight;
    };

    return {
      min: values[0],
      q1: quantile(0.25),
      median: quantile(0.5),
      q3: quantile(0.75),
      max: values[values.length - 1],
      count: values.length,
    };
  };

  getDrillRustiestRecords = (records = [], limit = 5) =>
    (Array.isArray(records) ? records : [])
      .map((record) => ({
        ...record,
        lastSeenAgeDays: this.getDrillLastSeenAgeDays(record),
      }))
      .filter((record) => Number.isFinite(record.lastSeenAgeDays))
      .sort((left, right) => right.lastSeenAgeDays - left.lastSeenAgeDays)
      .slice(0, limit);

  recordTraceReads = (reads) => {
    const now = Date.now();
    const added = reads.map((read, index) => ({
      ...read, id: `trace-${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      completedAt: new Date(now).toISOString(),
    }));
    this.setState((state) => ({
      algReviewAttemptRecords: this.persistAlgReviewAttemptRecords([
        ...(Array.isArray(state.algReviewAttemptRecords) ? state.algReviewAttemptRecords : []), ...added,
      ]),
    }));
  };

  persistAlgReviewAttemptRecords = (records = []) => {
    // Trace produces one record per sticker. Keep the existing 1,000 algorithm
    // attempts independently so a few full trace sessions cannot push them out.
    let stickers = 0, algorithms = 0;
    const nextRecords = Array.isArray(records) ? [...records].reverse().filter((r) =>
      r?.mode === "trace" ? ++stickers <= 1000 : ++algorithms <= 1000).reverse() : [];
    this.safeSetJsonStorage("algReviewAttemptRecords", nextRecords, "alg review attempts");
    return nextRecords;
  };

  clearAlgReviewProgress = () => {
    this.safeRemoveLocalStorageItem("algReviewProgress");
    this.setState({ algReviewProgress: null });
  };

  saveAlgReviewProgress = (extra = {}) => {
    const progress = {
      savedAt: new Date().toISOString(),
      pieceType: this.state.algReviewPieceType,
      group: this.state.algReviewGroup,
      targetSelection: this.getDrillTargetSelection(this.state.algReviewPieceType),
      queue: this.state.drillQueue,
      currentIndex: this.state.drillCurrentIndex,
      currentEntry: this.state.drillCurrentEntry,
      nextEntry: this.state.drillNextEntry,
      completedCount: this.state.drillCompletedCount,
      skippedCount: this.state.drillSkippedCount,
      reviewEntries: this.state.drillReviewEntries,
      lastCommEntry: this.state.drillLastCommEntry,
      lastCommMoves: this.state.drillLastCommMoves,
      retryCount: this.state.drillCurrentRetryCount,
      peeked: Boolean(this.state.algReviewPeeked),
      ...extra,
    };
    // A queue can contain hundreds of entries. Resume already resolves the
    // latest algorithms by case, just like a restored JSON backup.
    let cursor = progress;
    try {
      cursor = drillBackup([], progress).progress;
    } catch {
      // Older in-flight queues may not have case references yet.
    }
    if (!this.writeRecovery("algReviewProgress", cursor)) {
      this.setState({ connectionNotice: "The paused queue is only in memory. Export a backup before closing JBLD." });
    }
    this.setState({ algReviewProgress: progress });
    return progress;
  };

  pauseDrillSession = () => {
    if (this.state.drillMode === "alg-review") {
      this.saveAlgReviewProgress({ pausedAt: new Date().toISOString() });
      this.resetAlgReviewAttemptCube();
    }
    const processedMoveCount = this.setDrillProcessedMoveCursor();
    this.setState({
      drillSessionActive: false,
      drillExecutingEntry: null,
      drillExecutionStartIndex: null,
      drillProcessedMoveCount: processedMoveCount,
      drillStatusMessage: "Paused",
      drillCurrentMoves: [],
      algReviewPeekVisible: false,
    });
  };

  resumeAlgReviewProgress = async () => {
    const { activeView, drillTab, drillMode, drillLoading } = this.state;
    const savedProgress = this.state.algReviewProgress || this.parseJsonStorage("algReviewProgress", null);
    if (drillLoading || !savedProgress || !Array.isArray(savedProgress.queue)) {
      return;
    }

    this.setState({ drillLoading: true });
    let progress;
    try {
      // Re-resolve even when this page still has a pre-edit algorithm.
      const cursor = drillBackup([], savedProgress).progress;
      progress = await this.hydrateAlgReviewProgressEntries(cursor);
    } catch (error) {
      console.warn("Failed to refresh Alg Review progress entries", error);
    }
    if (this.state.activeView !== activeView || this.state.drillTab !== drillTab || this.state.drillMode !== drillMode) {
      this.setState({ drillLoading: false });
      return;
    }
    if (!progress || progress.queue.some((entry) => !entry?.alg)) {
      this.setState({ drillLoading: false, drillStatusMessage: progress ? PAUSED_CASES_MISSING : "Could not load drill algs" });
      return;
    }
    const processedMoveCount = this.setDrillProcessedMoveCursor();
    const pieceType = progress.pieceType || "edge";
    const savedSelection = progress.targetSelection;
    this.setState((state) => ({
      drillLoading: false,
      drillMode: "alg-review",
      algReviewPieceType: pieceType,
      drillTargetsByType: {
        ...state.drillTargetsByType,
        [pieceType]: {
          selectedStickers: Array.isArray(savedSelection?.selectedStickers) ? savedSelection.selectedStickers : [],
          includeInverses: savedSelection?.includeInverses === true,
        },
      },
      algReviewGroup: progress.group || "all",
      drillSessionActive: true,
      drillQueue: progress.queue,
      drillCurrentIndex: Number.isFinite(Number(progress.currentIndex)) ? Number(progress.currentIndex) : 0,
      drillCurrentEntry: progress.currentEntry || null,
      drillNextEntry: progress.nextEntry || null,
      drillExecutingEntry: null,
      drillExecutionStartIndex: null,
      drillProcessedMoveCount: processedMoveCount,
      drillStatusMessage: "Resumed",
      focusedReview: false,
      algReviewPeeked: Boolean(progress.peeked),
      drillCompletedCount: Number(progress.completedCount) || 0,
      drillSkippedCount: Number(progress.skippedCount) || 0,
      drillReviewEntries: Array.isArray(progress.reviewEntries) ? progress.reviewEntries : [],
      drillCurrentMoves: [],
      drillLastCommEntry: progress.lastCommEntry || null,
      drillLastCommMoves: Array.isArray(progress.lastCommMoves) ? progress.lastCommMoves : [],
      algReviewPeekVisible: false,
      drillPromptStartedAt: Date.now(),
      drillAttemptStartedAt: null,
      drillCurrentRetryCount: Number(progress.retryCount) || 0,
    }));
  };

  setDrillMode = (drillMode) => {
    this.setState({ drillMode, focusedMemo: null, focusedTrace: null, algReviewPeekVisible: false, drillStatusMessage: "", drillCurrentMoves: [] });
  };

  getDrillFlowPieceType = () => this.state.drillPieceTypes?.[0] || "corner";

  getDrillSetupPieceType = () =>
    this.state.drillMode === "alg-review" ? this.state.algReviewPieceType : this.getDrillFlowPieceType();

  setDrillFlowPieceType = (pieceType) => {
    this.setState({ drillPieceTypes: [pieceType], drillFlowGroup: "all", drillFlowGroups: [], drillFlowEntries: null });
  };

  setAlgReviewPieceType = (pieceType) => {
    this.setState({ algReviewPieceType: pieceType, algReviewGroup: "all", algReviewGroups: [], algReviewEntries: null });
  };

  loadDrillOptions = async (pieceType, reviewMode) => {
    await this.waitForAlgLibrary();
    const result = await getAlgLibraryEntries({ pieceType, search: "", limit: 5000 });
    const entries = Array.isArray(result?.entries) ? result.entries : [];
    const groups = Array.from(new Set(entries.map((entry) => entry.category || "Unsorted")))
      .sort((left, right) => left.localeCompare(right));
    if (pieceType === (reviewMode ? this.state.algReviewPieceType : this.getDrillFlowPieceType())) {
      this.setState(reviewMode
        ? { algReviewEntries: entries, algReviewGroups: groups }
        : { drillFlowEntries: entries, drillFlowGroups: groups });
    }
    return { entries, groups };
  };

  loadAlgReviewOptions = (pieceType = this.state.algReviewPieceType) => this.loadDrillOptions(pieceType, true);

  loadDrillFlowOptions = (pieceType = this.getDrillFlowPieceType()) => this.loadDrillOptions(pieceType, false);

  loadDrillStatsEntries = async () => {
    this.setState({ drillStatsLoading: true });
    try {
      await this.waitForAlgLibrary();
      const result = await getAlgLibraryEntries({ search: "", limit: 5000 });
      const entries = Array.isArray(result && result.entries) ? result.entries : [];
      this.setState({ drillStatsEntries: entries, drillStatsLoading: false });
      return entries;
    } catch (error) {
      console.warn("Failed to load drill stats entries", error);
      this.setState({ drillStatsLoading: false });
      return [];
    }
  };

  getDrillTargetSelection = (pieceType, groups = getDrillTargetGroups(pieceType, this.state.parse_settings)) => {
    const selection = this.state.drillTargetsByType[pieceType];
    const available = groups.flatMap(({ stickers }) => stickers.map(({ id }) => id));
    const selectedStickers = available.filter((id) => selection?.selectedStickers.includes(id));
    return { selectedStickers, includeInverses: selectedStickers.length > 0 && selection.includeInverses };
  };

  setDrillTargets = (pieceType, selection) => {
    this.setState((state) => ({
      drillTargetsByType: { ...state.drillTargetsByType, [pieceType]: selection },
    }));
  };

  filterDrillSetupEntries = (entries, pieceType, category, groups) => {
    const eligible = this.filterDrillEntriesByLastSeenMinimum(entries.filter((entry) =>
      entry?.piece_type === pieceType && (entry.memo_word || entry.case_code) &&
      (entry.alg || (this.state.drillMode === "alg-review" && this.getAlgReviewTargetAlgText(entry))) &&
      (category === "all" || (entry.category || "Unsorted") === category)
    ));
    const { selectedStickers, includeInverses } = this.getDrillTargetSelection(pieceType, groups);
    return filterDrillTargets(eligible, groups, selectedStickers, includeInverses);
  };

  getFilteredDrillEntries = async ({ forceRefresh = false } = {}) => {
    const reviewMode = this.state.drillMode === "alg-review";
    const pieceType = this.getDrillSetupPieceType();
    let entries = reviewMode ? this.state.algReviewEntries : this.state.drillFlowEntries;
    if (forceRefresh || !entries) {
      const load = reviewMode ? this.loadAlgReviewOptions : this.loadDrillFlowOptions;
      ({ entries } = await load(pieceType));
    }
    const category = reviewMode ? this.state.algReviewGroup : this.state.drillFlowGroup;
    return this.filterDrillSetupEntries(entries, pieceType, category, getDrillTargetGroups(pieceType, this.state.parse_settings));
  };

  splitAlgReviewMoves = (algText = "") =>
    this.normalizeDisplayAlgText(algText)
      .replace(/[\u2018\u2019]/g, "'")
      .split(/\s+/)
      .map((move) => move.trim())
      .filter(Boolean);

  normalizeAlgReviewMoveToken = (move) => {
    const token = String(move || "").trim().replace(/[\u2018\u2019]/g, "'");
    if (!token) {
      return "";
    }

    const match = token.match(/^(.+?)(2'?|'?)?$/);
    if (!match) {
      return token;
    }

    let base = match[1];
    let suffix = match[2] || "";
    if (suffix === "2'") {
      suffix = "2";
    }

    const wideMatch = base.match(/^([urfdlb])w?$/);
    if (wideMatch) {
      base = `${wideMatch[1].toUpperCase()}w`;
    }

    return `${base}${suffix}`;
  };

  getAlgReviewOrientation = () =>
    (this.state.parse_settings && this.state.parse_settings.CUBE_OREINTATION) || "yellow-green";

  getCubeMoveCount = (cubeMoves = this.state.cube_moves) =>
    Array.isArray(cubeMoves) ? cubeMoves.length : 0;

  setDrillProcessedMoveCursor = (cubeMovesOrCount = this.state.cube_moves) => {
    const moveCount = Array.isArray(cubeMovesOrCount)
      ? cubeMovesOrCount.length
      : Number(cubeMovesOrCount);
    const normalizedCount = Number.isFinite(moveCount) && moveCount > 0 ? moveCount : 0;
    this.drillProcessedMoveCount = normalizedCount;
    return normalizedCount;
  };

  getDrillProcessedMoveCursor = (cubeMoves = []) => {
    const stateCount = Number(this.state.drillProcessedMoveCount) || 0;
    const cursorCount = Number.isFinite(this.drillProcessedMoveCount)
      ? this.drillProcessedMoveCount
      : stateCount;
    const moveCount = this.getCubeMoveCount(cubeMoves);
    return cursorCount > moveCount ? 0 : cursorCount;
  };

  getAlgReviewOrientedMoves = (moves = [], options = {}) => {
    const moveTokens = Array.isArray(moves)
      ? moves.map((move) => String(move || "").trim()).filter(Boolean)
      : this.splitAlgReviewMoves(moves);
    if (!moveTokens.length) {
      return [];
    }

    try {
      const normalized = normalizeForOrientation("", moveTokens.join(" "), this.getAlgReviewOrientation());
      const useSmartCubeSlicePairs = this.shouldUseAlgReviewSlicePairs(options);
      const key = useSmartCubeSlicePairs ? "solveTokens" : "commSolveTokens";
      return (normalized[key] || normalized.solveTokens || normalized.commSolveTokens || moveTokens)
        .map((move) => this.normalizeAlgReviewMoveToken(move))
        .filter(Boolean);
    } catch (error) {
      console.warn("Failed to orient Alg Review moves", error);
      return moveTokens.map((move) => this.normalizeAlgReviewMoveToken(move)).filter(Boolean);
    }
  };

  getAlgReviewTargetMoves = (moves = []) => {
    const moveTokens = Array.isArray(moves)
      ? moves.map((move) => String(move || "").trim()).filter(Boolean)
      : this.splitAlgReviewMoves(moves);
    return moveTokens.map((move) => this.normalizeAlgReviewMoveToken(move)).filter(Boolean);
  };

  getAlgReviewPieceType = (options = {}) => {
    const entry = options.entry || null;
    return String(options.pieceType || (entry && entry.piece_type) || "").toLowerCase();
  };

  shouldUseAlgReviewSlicePairs = (options = {}) => {
    if (Object.prototype.hasOwnProperty.call(options, "useSmartCubeSlicePairs")) {
      return Boolean(options.useSmartCubeSlicePairs);
    }
    if (this.getAlgReviewPieceType(options) === "corner") {
      return false;
    }
    return Boolean(options.display);
  };

  formatAlgReviewCurrentMoves = (moves = [], options = {}) => {
    const orientedMoves = this.getAlgReviewOrientedMoves(moves, { ...options, display: true });
    const compactedMoves = this.compactRepeatedTurns(orientedMoves.join(" "), {
      convertSlices: "preserve",
      reduceCommutingSlices: this.getAlgReviewPieceType(options) !== "corner",
    });
    return this.splitAlgReviewMoves(compactedMoves);
  };

  applyAlgReviewMove = (cube, move) => {
    const normalizedMove = this.normalizeAlgReviewMoveToken(move);
    if (!cube || !normalizedMove) {
      return;
    }
    cube.applyMove(new Move(normalizedMove));
  };

  getAlgReviewStateSignature = (state) => {
    if (!state) {
      return "";
    }

    return ["EDGES", "CORNERS"]
      .map((orbit) => {
        const orbitState = state[orbit];
        if (!orbitState) {
          return `${orbit}:`;
        }
        return `${orbit}:${orbitState.permutation.join(",")}|${orbitState.orientation.join(",")}`;
      })
      .join(";");
  };

  cloneAlgReviewCubeState = (state) => {
    if (!state || !state.EDGES || !state.CORNERS || !state.CENTERS) {
      return null;
    }

    return {
      EDGES: {
        permutation: state.EDGES.permutation.slice(),
        orientation: state.EDGES.orientation.slice(),
      },
      CORNERS: {
        permutation: state.CORNERS.permutation.slice(),
        orientation: state.CORNERS.orientation.slice(),
      },
      CENTERS: {
        permutation: state.CENTERS.permutation.slice(),
        orientation: state.CENTERS.orientation.slice(),
      },
    };
  };

  getAlgReviewStateSignaturesModuloRotation = (state) => {
    const exactSignature = this.getAlgReviewStateSignature(state);
    const signatures = new Set(exactSignature ? [exactSignature] : []);
    const clonedState = this.cloneAlgReviewCubeState(state);
    if (!clonedState) {
      return [...signatures];
    }

    orientationRotationSequences.forEach((rotationSequence) => {
      if (!rotationSequence) {
        return;
      }

      try {
        const cube = new KPuzzle(ALG_REVIEW_CUBE_DEFINITION);
        cube.state = this.cloneAlgReviewCubeState(clonedState);
        this.splitAlgReviewMoves(rotationSequence).forEach((move) => this.applyAlgReviewMove(cube, move));
        signatures.add(this.getAlgReviewStateSignature(cube.state));
      } catch (error) {
        console.warn("Failed to rotate Alg Review state", error);
      }
    });

    return [...signatures].filter(Boolean);
  };

  algReviewStateMatchesTargets = (state, targetSignatures) => {
    if (!targetSignatures || !targetSignatures.size) {
      return false;
    }

    const exactSignature = this.getAlgReviewStateSignature(state);
    if (exactSignature && targetSignatures.has(exactSignature)) {
      return true;
    }

    return this.getAlgReviewStateSignaturesModuloRotation(state).some((signature) =>
      targetSignatures.has(signature)
    );
  };

  resetAlgReviewAttemptCube = (options = {}) => {
    this.algReviewAttemptCube = new KPuzzle(ALG_REVIEW_CUBE_DEFINITION);
    if (options.clearMoves !== false) {
      this.algReviewAttemptMoves = [];
    }
    return this.algReviewAttemptCube;
  };

  getAlgReviewTargetAlgCandidates = (entry, options = {}) => {
    if (!entry) {
      return [];
    }

    const { description, alg } = this.state.homePinned ? {
      description: this.normalizeDisplayAlgText(entry.description),
      alg: this.normalizeDisplayAlgText(entry.alg),
    } : repairStoredLibraryCase(
      entry.piece_type || entry.pieceType, entry.case_code || entry.caseCode,
      this.normalizeDisplayAlgText(entry.description), this.normalizeDisplayAlgText(entry.alg)
    );
    const sources = [];
    if (options.includeAlgFallback !== false && alg) {
      sources.push(alg);
    }
    sources.push(description);
    const candidates = [];
    for (const source of sources) {
      try {
        const moves = hasCommNotation(source) ? expandLibraryNotation(source) : expandCommNotation(source);
        if (moves && !candidates.includes(moves)) {
          candidates.push(moves);
        }
      } catch {
        // Descriptions can be prose, and older imports may contain malformed notation.
      }
    }
    return candidates;
  };

  getAlgReviewTargetAlgText = (entry, options = {}) => {
    const candidates = this.getAlgReviewTargetAlgCandidates(entry, options);
    return candidates[0] || "";
  };

  getAlgReviewTargetSignatures = (entry) => {
    if (!entry) {
      return [];
    }

    const cacheKey = JSON.stringify([this.state.homePinned, this.getAlgReviewEntryKey(entry), entry.description, entry.alg]);
    if (this.algReviewTargetSignatureCache.has(cacheKey)) {
      return this.algReviewTargetSignatureCache.get(cacheKey);
    }

    let lastError = null;
    const targetSignatures = [];
    for (const targetAlg of this.getAlgReviewTargetAlgCandidates(entry)) {
      try {
        const cube = new KPuzzle(ALG_REVIEW_CUBE_DEFINITION);
        const initialSignature = this.getAlgReviewStateSignature(cube.state);
        this.getAlgReviewTargetMoves(targetAlg).forEach((move) => this.applyAlgReviewMove(cube, move));
        const signature = this.getAlgReviewStateSignature(cube.state);
        if (signature && signature !== initialSignature && !targetSignatures.includes(signature)) {
          targetSignatures.push(signature);
        }
      } catch (error) {
        lastError = error;
      }
    }

    if (!targetSignatures.length && lastError) {
      console.warn("Failed to build Alg Review target state", lastError, entry);
    }
    this.algReviewTargetSignatureCache.set(cacheKey, targetSignatures);
    return targetSignatures;
  };

  getAlgReviewTargetSignature = (entry) => {
    const signatures = this.getAlgReviewTargetSignatures(entry);
    return signatures[0] || null;
  };

  applyAlgReviewAttemptMoves = (moves = [], targetSignature = null, options = {}) => {
    this.resetAlgReviewAttemptCube({ clearMoves: false });

    try {
      let attemptSignature = this.getAlgReviewStateSignature(this.algReviewAttemptCube.state);
      const targetSignatures = Array.isArray(targetSignature)
        ? new Set(targetSignature)
        : targetSignature instanceof Set
          ? targetSignature
          : targetSignature
            ? new Set([targetSignature])
            : null;
      const orientedMoves = this.getAlgReviewOrientedMoves(moves, {
        ...options,
        useSmartCubeSlicePairs: true,
      });
      for (const move of orientedMoves) {
        this.applyAlgReviewMove(this.algReviewAttemptCube, move);
        attemptSignature = this.getAlgReviewStateSignature(this.algReviewAttemptCube.state);
        if (this.algReviewStateMatchesTargets(this.algReviewAttemptCube.state, targetSignatures)) {
          return { signature: attemptSignature, matched: true };
        }
      }
      return targetSignatures
        ? { signature: attemptSignature, matched: false }
        : attemptSignature;
    } catch (error) {
      console.warn("Failed to apply Alg Review attempt moves", error);
      this.resetAlgReviewAttemptCube({ clearMoves: false });
      return targetSignature ? { signature: null, matched: false } : null;
    }
  };

  algReviewAttemptMatchesEntry = (entry, moves = []) => {
    const targetSignatures = this.getAlgReviewTargetSignatures(entry);
    if (!targetSignatures.length) {
      return false;
    }

    const attemptResult = this.applyAlgReviewAttemptMoves(moves, targetSignatures, { entry });
    return Boolean(attemptResult && attemptResult.matched);
  };

  buildDrillAttemptRecord = (entry, options = {}) => {
    const now = Date.now();
    const startedAt = Number(options.startedAt) || this.state.drillAttemptStartedAt || now;
    const promptStartedAt = Number(options.promptStartedAt) || this.state.drillPromptStartedAt || startedAt;
    const recogTime = Math.max((startedAt - promptStartedAt) / 1000, 0);
    const execTime = Math.max((now - startedAt) / 1000, 0);
    const flow = this.state.drillMode === "memo-flow";
    return {
      id: `alg-review-${now}-${Math.random().toString(36).slice(2, 7)}`,
      entryId: this.getAlgReviewEntryKey(entry),
      pieceType: entry && entry.piece_type ? entry.piece_type : "",
      caseCode: entry && entry.case_code ? entry.case_code : "",
      memoWord: entry && entry.memo_word ? entry.memo_word : "",
      category: entry && entry.category ? entry.category : "Unsorted",
      description: entry && entry.description ? entry.description : "",
      libraryAlg: this.getAlgReviewTargetAlgText(entry),
      mode: this.state.drillMode,
      peeked: Boolean(this.state.algReviewPeeked),
      performedAlg: options.performedAlg || "",
      lastSeenAt: entry && entry.last_seen_at ? entry.last_seen_at : null,
      matched: options.matched !== false,
      skipped: Boolean(options.skipped),
      retries: Number(options.retries) || 0,
      recogTime: options.skipped || flow ? null : recogTime,
      ...(flow && {
        flowDisplay: this.state.drillDisplayMode,
        promptLeadTime: options.skipped ? null : recogTime,
      }),
      execTime: options.skipped ? null : execTime,
      completedAt: new Date(now).toISOString(),
    };
  };

  addAlgReviewAttemptRecord = (record) => {
    if (!record) {
      return this.state.algReviewAttemptRecords;
    }
    const records = this.persistAlgReviewAttemptRecords([
      ...(Array.isArray(this.state.algReviewAttemptRecords) ? this.state.algReviewAttemptRecords : []),
      record,
    ]);
    return records;
  };

  refreshDrillEntriesFromLibrary = async (entries = []) => {
    const list = Array.isArray(entries) ? entries : [];
    const refs = this.buildAlgLibraryCaseRefsFromEntries(list);
    if (!refs.length) {
      return list;
    }

    const libraryEntries = await getAlgLibraryEntriesForCases(refs);
    const libraryByCase = new Map(
      (Array.isArray(libraryEntries) ? libraryEntries : []).map((entry) => [
        this.buildSolveDetailsCaseKey(entry.piece_type, entry.case_code),
        entry,
      ])
    );

    return list.map((entry) => {
      if (!entry) {
        return entry;
      }
      const pieceType = entry.piece_type || entry.pieceType;
      const caseCode = entry.case_code || entry.caseCode;
      const latestEntry = libraryByCase.get(this.buildSolveDetailsCaseKey(pieceType, caseCode));
      return latestEntry ? { ...entry, ...latestEntry } : entry;
    });
  };

  hydrateAlgReviewProgressEntries = async (progress) => {
    if (!progress || !Array.isArray(progress.queue)) {
      return progress;
    }

    const allEntries = [
      ...progress.queue,
      progress.currentEntry,
      progress.nextEntry,
      ...(Array.isArray(progress.reviewEntries) ? progress.reviewEntries : []),
      progress.lastCommEntry,
    ].filter(Boolean);
    const refreshedEntries = await this.refreshDrillEntriesFromLibrary(allEntries);
    const refreshedByCase = new Map(
      refreshedEntries.map((entry) => [
        this.buildSolveDetailsCaseKey(entry.piece_type || entry.pieceType, entry.case_code || entry.caseCode),
        entry,
      ])
    );
    const refreshEntry = (entry) => {
      if (!entry) {
        return entry;
      }
      const pieceType = entry.piece_type || entry.pieceType;
      const caseCode = entry.case_code || entry.caseCode;
      const refreshedEntry = refreshedByCase.get(this.buildSolveDetailsCaseKey(pieceType, caseCode));
      return refreshedEntry ? { ...entry, ...refreshedEntry } : entry;
    };
    const queue = progress.queue.map(refreshEntry);
    const currentIndex = Number.isFinite(Number(progress.currentIndex)) ? Number(progress.currentIndex) : 0;

    return {
      ...progress,
      queue,
      currentEntry: queue[currentIndex] || refreshEntry(progress.currentEntry) || null,
      nextEntry: queue[currentIndex + 1] || refreshEntry(progress.nextEntry) || null,
      reviewEntries: Array.isArray(progress.reviewEntries)
        ? progress.reviewEntries.map(refreshEntry)
        : [],
      lastCommEntry: refreshEntry(progress.lastCommEntry) || null,
    };
  };

  retryDrillEntry = () => {
    const retryEntry = this.state.drillExecutingEntry || this.state.drillCurrentEntry;
    if (!retryEntry) {
      return;
    }

    const isAlgReview = this.state.drillMode === "alg-review";
    const currentIndex = this.state.drillExecutingEntry && !isAlgReview
      ? Math.max((this.state.drillCurrentIndex || 0) - 1, 0)
      : this.state.drillCurrentIndex || 0;
    const queue = Array.isArray(this.state.drillQueue) ? this.state.drillQueue : [];
    const retryPrompt = isAlgReview
      ? this.buildAlgReviewPromptText(retryEntry)
      : this.buildDrillPromptText(retryEntry);

    if (isAlgReview) {
      this.resetAlgReviewAttemptCube();
    }
    const processedMoveCount = this.setDrillProcessedMoveCursor();
    this.setState((currentState) => ({
      drillCurrentIndex: currentIndex,
      drillCurrentEntry: retryEntry,
      drillNextEntry: queue[currentIndex + 1] || null,
      drillExecutingEntry: null,
      drillExecutionStartIndex: null,
      drillProcessedMoveCount: processedMoveCount,
      drillCurrentRetryCount: (currentState.drillCurrentRetryCount || 0) + 1,
      drillStatusMessage: `Retry ${retryPrompt}`,
      algReviewPeekVisible: false,
      drillCurrentMoves: [],
      drillPromptStartedAt: Date.now(),
      drillAttemptStartedAt: null,
    }));
  };

  backAlgReviewEntry = () => {
    if (this.state.drillMode !== "alg-review") {
      return;
    }

    const queue = Array.isArray(this.state.drillQueue) ? this.state.drillQueue : [];
    const currentIndex = Number(this.state.drillCurrentIndex) || 0;
    if (currentIndex <= 0 || !queue[currentIndex - 1]) {
      return;
    }

    this.resetAlgReviewAttemptCube();
    const processedMoveCount = this.setDrillProcessedMoveCursor();
    this.setState((currentState) => {
      const previousIndex = Math.max((Number(currentState.drillCurrentIndex) || 0) - 1, 0);
      const previousEntry = queue[previousIndex] || null;
      const records = Array.isArray(currentState.algReviewAttemptRecords)
        ? currentState.algReviewAttemptRecords
        : [];
      const latestRecord = records[records.length - 1] || null;
      const latestRecordMatchesPrevious =
        latestRecord && latestRecord.entryId === this.getAlgReviewEntryKey(previousEntry);
      const decrementSkipped = latestRecordMatchesPrevious && latestRecord.skipped;
      const decrementCompleted = !decrementSkipped && currentState.drillCompletedCount > 0;

      return {
        drillCurrentIndex: previousIndex,
        drillCurrentEntry: previousEntry,
        drillNextEntry: queue[previousIndex + 1] || null,
        drillExecutingEntry: null,
        drillExecutionStartIndex: null,
        drillProcessedMoveCount: processedMoveCount,
        drillCompletedCount: decrementCompleted
          ? Math.max((currentState.drillCompletedCount || 0) - 1, 0)
          : currentState.drillCompletedCount,
        drillSkippedCount: decrementSkipped
          ? Math.max((currentState.drillSkippedCount || 0) - 1, 0)
          : currentState.drillSkippedCount,
        drillCurrentMoves: [],
        drillLastCommEntry: null,
        drillLastCommMoves: [],
        drillStatusMessage: previousEntry ? `Back to ${this.buildAlgReviewPromptText(previousEntry)}` : "",
        algReviewPeeked: false,
        algReviewPeekVisible: false,
        drillPromptStartedAt: Date.now(),
        drillAttemptStartedAt: null,
        drillCurrentRetryCount: 0,
      };
    });
  };

  toggleAlgReviewPeek = () => {
    this.setState((currentState) => ({ algReviewPeekVisible: !currentState.algReviewPeekVisible, algReviewPeeked: true }));
  };

  openAlgReviewEditor = (entry) => {
    if (!entry) {
      return;
    }

    this.setState({
      algReviewEditorEntry: entry,
      algReviewSaveFailed: false,
      algReviewEditorDraft: this.buildAlgLibraryDraftFromEntry(entry),
    });
  };

  closeAlgReviewEditor = () => {
    this.setState({ algReviewEditorEntry: null, algReviewEditorDraft: null, algReviewEditorSaving: false });
  };

  updateAlgReviewEditorDraftField = (field, value) => {
    this.setState((currentState) => ({
      algReviewEditorDraft: {
        ...(currentState.algReviewEditorDraft || {}),
        [field]: value,
      },
    }));
  };

  selectAlgReviewAlternateAlg = (alg) => {
    this.setState((currentState) => ({
      algReviewEditorDraft: this.promoteAlternateAlgInDraft(
        currentState.algReviewEditorDraft || {},
        alg,
        currentState.algReviewEditorEntry && currentState.algReviewEditorEntry.piece_type
      ),
    }));
  };

  replaceAlgReviewEntry = (savedEntry) => {
    if (!savedEntry) {
      return;
    }

    this.setState((currentState) => ({
      ...this.mergeSavedAlgLibraryEntryState(currentState, savedEntry),
    }));
  };

  saveAlgReviewEditor = async () => {
    const { algReviewEditorEntry, algReviewEditorDraft } = this.state;
    if (!algReviewEditorEntry || !algReviewEditorDraft) {
      return;
    }

    this.setState({ algReviewEditorSaving: true, algReviewSaveFailed: false });
    try {
      const savedEntry = await updateAlgLibraryEntry(algReviewEditorEntry.id, algReviewEditorDraft);
      this.homeDataChanged();
      await this.refreshAlgLibrarySummary();
      this.replaceAlgReviewEntry(savedEntry);
      this.setState({
        algReviewEditorEntry: null,
        algReviewEditorDraft: null,
        algReviewEditorSaving: false,
      });
    } catch (error) {
      console.warn("Failed to save alg review edit", error);
      this.setState({ algReviewEditorSaving: false, algReviewSaveFailed: true });
    }
  };

  promoteLastAlgReviewAttemptToLibrary = async () => {
    const entry = this.state.drillLastCommEntry;
    const performedAlg = Array.isArray(this.state.drillLastCommMoves)
      ? this.state.drillLastCommMoves.join(" ").trim()
      : "";
    if (!entry || !entry.id || !performedAlg || this.state.algReviewPromotingAlg) {
      return;
    }

    const draft = {
      ...this.buildAlgLibraryDraftFromEntry(entry),
      alg: performedAlg,
      alternateAlgs: this.buildAlternateAlgsForMainAlg(entry, performedAlg),
    };

    this.setState({ algReviewPromotingAlg: true });
    try {
      const savedEntry = await updateAlgLibraryEntry(entry.id, draft);
      this.homeDataChanged();
      await this.refreshAlgLibrarySummary();
      this.setState((currentState) => ({
        ...this.mergeSavedAlgLibraryEntryState(currentState, savedEntry),
        algReviewPromotingAlg: false,
        drillStatusMessage: `Updated ${savedEntry.case_code || "alg"}`,
      }));
    } catch (error) {
      console.warn("Failed to promote Alg Review attempt", error);
      this.setState({
        algReviewPromotingAlg: false,
        drillStatusMessage: "Could not update library alg",
      });
    }
  };
  toggleDrillPieceType = (pieceType) => {
    this.setState((currentState) => {
      const currentTypes = Array.isArray(currentState.drillPieceTypes) ? currentState.drillPieceTypes : [];
      const exists = currentTypes.includes(pieceType);
      const nextTypes = exists
        ? currentTypes.filter((type) => type !== pieceType)
        : [...currentTypes, pieceType];

      return {
        drillPieceTypes: nextTypes.length ? nextTypes : [pieceType],
      };
    });
  };

  buildDrillPromptText = (entry) => {
    if (!entry) {
      return "--";
    }

    return entry.memo_word || entry.case_code || "--";
  };

  buildAlgReviewPromptText = (entry) => {
    if (!entry) {
      return "--";
    }

    return entry.memo_word || "--";
  };

  getActiveDrillPromptEntry = () => {
    if (this.state.drillMode === "alg-review") {
      return this.state.drillExecutingEntry || this.state.drillCurrentEntry;
    }

    if (this.state.drillDisplayMode === "current") {
      return this.state.drillExecutingEntry || this.state.drillCurrentEntry;
    }

    return this.state.drillCurrentEntry || this.state.drillExecutingEntry;
  };

  getActiveDrillPromptLabel = () => {
    if (this.state.drillDisplayMode === "current") {
      return this.state.drillExecutingEntry ? "Current comm" : "Memo";
    }

    return this.state.drillExecutingEntry ? "Next comm" : "Memo";
  };

  getAlgReviewLastSeenTime = (entry) => {
    const value = entry && (entry.last_seen_at || entry.lastSeenAt || entry.lastSeen);
    const parsed = new Date(value || "2026-01-01T00:00:00.000Z").getTime();
    return Number.isFinite(parsed) ? parsed : new Date("2026-01-01T00:00:00.000Z").getTime();
  };

  getAlgReviewLastSeenWeight = (entry, now = Date.now()) => {
    const ageMs = Math.max(0, Number(now) - this.getAlgReviewLastSeenTime(entry));
    const ageDays = ageMs / (24 * 60 * 60 * 1000);
    return Math.pow(ageDays + 1, 2);
  };

  buildDrillQueue = (entries = [], options = {}) => {
    const queue = entries.map((entry) => ({ ...entry }));

    if (options.weightByLastSeen) {
      const now = Date.now();
      return queue
        .map((entry) => ({
          entry,
          key: Math.pow(Math.random(), 1 / this.getAlgReviewLastSeenWeight(entry, now)),
        }))
        .sort((a, b) => b.key - a.key)
        .map(({ entry }) => entry);
    }

    for (let index = queue.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      const current = queue[index];
      queue[index] = queue[swapIndex];
      queue[swapIndex] = current;
    }

    return queue;
  };

  addDrillReviewEntry = (entries = [], entry) => {
    if (!entry) {
      return entries;
    }

    const existingIndex = entries.findIndex((item) => item.id === entry.id);
    if (existingIndex >= 0) {
      return entries.map((item, index) =>
        index === existingIndex ? { ...item, misses: (item.misses || 1) + 1 } : item
      );
    }

    return [...entries, { ...entry, misses: 1 }];
  };

  getDrillEntryLookup = (entry) => {
    if (!entry) {
      return null;
    }

    return {
      pieceType: entry.piece_type || "",
      caseCode: String(entry.case_code || "").toUpperCase(),
    };
  };

  drillCommMatchesEntry = (comm, entry) => {
    const commLookup = this.getSolveDetailsCommLookup(comm);
    const entryLookup = this.getDrillEntryLookup(entry);
    if (!commLookup || !entryLookup) {
      return false;
    }

    return (
      commLookup.pieceType === entryLookup.pieceType &&
      String(commLookup.caseCode || "").toUpperCase() === entryLookup.caseCode
    );
  };

  analyzeDrillMoves = (cubeMoves = []) => {
    if (!Array.isArray(cubeMoves) || !cubeMoves.length) {
      return [];
    }

    try {
      const analysis = buildLocalCommAnalysis({
        ...this.state.parse_settings,
        SCRAMBLE: "",
        SOLVE: cubeMoves.join(" "),
        PARSE_TO_LETTER_PAIR: true,
      });
      return Array.isArray(analysis && analysis.commStats) ? analysis.commStats : [];
    } catch (error) {
      console.warn("Failed to parse live drill moves", error);
      return [];
    }
  };

  getCompletedDrillComm = (cubeMoves, startIndex) => {
    if (!Number.isFinite(startIndex)) {
      return null;
    }

    const comms = this.analyzeDrillMoves(cubeMoves);
    return (
      comms.find(
        (comm) =>
          comm &&
          comm.phase !== "unknown" &&
          Number(comm.move_start_index) <= startIndex &&
          Number(comm.move_end_index) >= startIndex
      ) || null
    );
  };

  handleDrillMoveStream = (cubeMoves = []) => {
    if (!this.state.drillSessionActive || !Array.isArray(cubeMoves)) {
      return;
    }

    const previousMoveCount = this.getDrillProcessedMoveCursor(cubeMoves);
    if (cubeMoves.length <= previousMoveCount) {
      return;
    }
    const processedMoveCount = this.setDrillProcessedMoveCursor(cubeMoves.length);

    const isAlgReview = this.state.drillMode === "alg-review";
    const queue = Array.isArray(this.state.drillQueue) ? this.state.drillQueue : [];
    const newMoves = cubeMoves.slice(previousMoveCount);

    if (isAlgReview) {
      let executingEntry = this.state.drillExecutingEntry || this.state.drillCurrentEntry;
      if (!executingEntry) {
        this.setState({ drillProcessedMoveCount: processedMoveCount });
        return;
      }

      let attemptStartedAt = this.state.drillAttemptStartedAt;
      if (!this.state.drillExecutingEntry) {
        attemptStartedAt = Date.now();
        this.resetAlgReviewAttemptCube();
      }

      const rawAttemptMoves = [...(Array.isArray(this.algReviewAttemptMoves) ? this.algReviewAttemptMoves : []), ...newMoves];
      this.algReviewAttemptMoves = rawAttemptMoves;
      const currentMoves = this.formatAlgReviewCurrentMoves(rawAttemptMoves, { entry: executingEntry });
      const matched = this.algReviewAttemptMatchesEntry(executingEntry, rawAttemptMoves);
      const promptStartedAt = this.state.drillPromptStartedAt || attemptStartedAt || Date.now();
      const nextState = {
        drillProcessedMoveCount: processedMoveCount,
        drillExecutingEntry: executingEntry,
        drillExecutionStartIndex: Number.isFinite(this.state.drillExecutionStartIndex)
          ? this.state.drillExecutionStartIndex
          : previousMoveCount + 1,
        drillAttemptStartedAt: attemptStartedAt,
        drillCurrentMoves: currentMoves,
        drillStatusMessage: `Executing ${this.buildAlgReviewPromptText(executingEntry)}`,
      };

      if (matched) {
        const nextIndex = (this.state.drillCurrentIndex || 0) + 1;
        const nextEntry = queue[nextIndex] || null;
        const followingEntry = queue[nextIndex + 1] || null;
        const record = this.buildDrillAttemptRecord(executingEntry, {
          matched: true,
          retries: this.state.drillCurrentRetryCount || 0,
          performedAlg: currentMoves.join(" "),
          promptStartedAt,
          startedAt: attemptStartedAt || Date.now(),
        });
        const nextAttemptRecords = this.persistAlgReviewAttemptRecords([
          ...(Array.isArray(this.state.algReviewAttemptRecords) ? this.state.algReviewAttemptRecords : []),
          record,
        ]);
        this.markAlgLibraryEntriesSeen([executingEntry], Date.now());

        Object.assign(nextState, {
          drillCurrentIndex: nextIndex,
          drillCurrentEntry: nextEntry,
          drillNextEntry: followingEntry,
          drillExecutingEntry: null,
          drillExecutionStartIndex: null,
          drillAttemptStartedAt: null,
          drillCurrentRetryCount: 0,
          drillCurrentMoves: [],
          drillLastCommEntry: executingEntry,
          drillCompletedCount: this.state.drillCompletedCount + 1,
          algReviewAttemptRecords: nextAttemptRecords,
          drillStatusMessage: nextEntry ? `Finished ${this.buildAlgReviewPromptText(executingEntry)}` : "Done",
          drillSessionActive: Boolean(nextEntry),
          drillPromptStartedAt: Date.now(),
          algReviewPeeked: false,
          algReviewPeekVisible: false,
          drillLastCommMoves: currentMoves,
        });
        this.resetAlgReviewAttemptCube();

        if (!nextEntry && !this.state.focusedReview) {
          this.safeRemoveLocalStorageItem("algReviewProgress");
          nextState.algReviewProgress = null;
        }
      }

      this.setState(nextState);
      return;
    }

    let executingEntry = this.state.drillExecutingEntry;
    let executionStartIndex = this.state.drillExecutionStartIndex;
    let currentIndex = this.state.drillCurrentIndex;
    let currentEntry = this.state.drillCurrentEntry;
    let nextEntry = this.state.drillNextEntry;
    const nextState = {
      drillProcessedMoveCount: processedMoveCount,
    };

    if (!executingEntry && currentEntry) {
      executingEntry = currentEntry;
      executionStartIndex = previousMoveCount + 1;
      currentIndex += 1;
      currentEntry = queue[currentIndex] || null;
      nextEntry = queue[currentIndex + 1] || null;

      Object.assign(nextState, {
        drillExecutingEntry: executingEntry,
        drillExecutionStartIndex: executionStartIndex,
        drillCurrentIndex: currentIndex,
        drillCurrentEntry: currentEntry,
        drillNextEntry: nextEntry,
        drillAttemptStartedAt: Date.now(),
        // In Next mode the following prompt is shown while these moves run.
        drillFlowPromptStartedAt: this.state.drillPromptStartedAt,
        drillPromptStartedAt: Date.now(),
        drillStatusMessage: `Executing ${this.buildDrillPromptText(executingEntry)}`,
      });
    }

    const completedComm = executingEntry
      ? this.getCompletedDrillComm(cubeMoves, executionStartIndex)
      : null;

    if (completedComm && executingEntry) {
      const matched = this.drillCommMatchesEntry(completedComm, executingEntry);
      const completedAt = Date.now();
      const record = this.buildDrillAttemptRecord(executingEntry, {
        matched,
        retries: this.state.drillCurrentRetryCount,
        performedAlg: this.formatReconstructionAlg(completedComm) || (completedComm && completedComm.alg) || "",
        promptStartedAt: nextState.drillFlowPromptStartedAt || this.state.drillFlowPromptStartedAt,
        startedAt: nextState.drillAttemptStartedAt || this.state.drillAttemptStartedAt || completedAt,
      });
      const nextAttemptRecords = this.persistAlgReviewAttemptRecords([
        ...(Array.isArray(this.state.algReviewAttemptRecords) ? this.state.algReviewAttemptRecords : []),
        record,
      ]);
      this.markAlgLibraryCommsSeen([completedComm], Date.now());
      if (this.state.drillDisplayMode === "current") nextState.drillPromptStartedAt = completedAt;
      Object.assign(nextState, {
        drillFlowPromptStartedAt: null,
        drillExecutingEntry: null,
        drillExecutionStartIndex: null,
        drillAttemptStartedAt: null,
        drillCurrentRetryCount: 0,
        drillCompletedCount: this.state.drillCompletedCount + 1,
        algReviewAttemptRecords: nextAttemptRecords,
        drillReviewEntries: matched
          ? this.state.drillReviewEntries
          : this.addDrillReviewEntry(this.state.drillReviewEntries, executingEntry),
        drillStatusMessage: matched
          ? `Finished ${this.buildDrillPromptText(executingEntry)}`
          : `Review ${this.buildDrillPromptText(executingEntry)}`,
        drillSessionActive: Boolean(currentEntry || nextEntry),
      });
    }

    this.setState(nextState);
  };
  startFocusedPractice = async (suggestions, mode, scope) => {
    if (mode === "trace") {
      this.setState({ activeView: "drill", drillTab: "setup", drillMode: "trace", focusedTrace: suggestions[0] });
      return;
    }
    const { activeView, selectedSolveDetails, activeSessionId, practiceTab, practiceScope } = this.state;
    const entries = await this.loadAllLibraryEntries();
    if (this.state.activeView !== activeView || this.state.selectedSolveDetails !== selectedSolveDetails ||
        this.state.activeSessionId !== activeSessionId || this.state.practiceTab !== practiceTab ||
        this.state.practiceScope !== practiceScope || this.state.drillSessionActive) {
      throw new Error("Practice selection changed. Choose a case again.");
    }
    const navigation = { activeView: "drill", drillTab: "setup" };
    if (mode === "memo") {
      const entry = entries.find((row) => row.piece_type === suggestions[0].pieceType &&
        row.case_code === suggestions[0].caseCode && row.memo_word?.trim());
      if (!entry) throw new Error("Save a memo word for this case in Alg Library first.");
      if (selectedSolveDetails) this.closeSolveDetailsModal();
      this.setState({ ...navigation, drillMode: "memo", focusedMemo: entry });
      return;
    }
    const queue = focusedQueue(entries, suggestions, { block: mode === "block", scope });
    if (!queue.length) throw new Error("No matching saved algorithm. Check the case and letter scheme in Alg Library.");
    if (selectedSolveDetails) this.closeSolveDetailsModal();
    this.resetAlgReviewAttemptCube();
    this.setState({
      ...navigation, ...this.drillQueueState(queue),
      drillMode: "alg-review", focusedReview: true, focusedMemo: null,
    });
  };

  drillQueueState = (queue) => ({
    drillLoading: false,
    drillSessionActive: Boolean(queue.length),
    drillQueue: queue,
    drillCurrentIndex: 0,
    drillCurrentEntry: queue[0] || null,
    drillNextEntry: queue[1] || null,
    drillExecutingEntry: null,
    drillExecutionStartIndex: null,
    drillProcessedMoveCount: this.setDrillProcessedMoveCursor(),
    drillStatusMessage: queue.length ? "Ready" : "No algs found for this set",
    drillCompletedCount: 0,
    drillSkippedCount: 0,
    drillReviewEntries: [],
    drillPromptStartedAt: Date.now(),
    drillAttemptStartedAt: null,
    drillCurrentRetryCount: 0,
    drillCurrentMoves: [],
    drillLastCommEntry: null,
    drillLastCommMoves: [],
    algReviewPeekVisible: false,
    algReviewPeeked: false,
  });

  startDrillSession = async () => {
    const { drillMode, activeView } = this.state;
    if (!isAlgorithmDrill(drillMode)) return;
    const pieceType = this.getDrillSetupPieceType();
    if (this.state.drillMode === "alg-review") {
      this.resetAlgReviewAttemptCube();
    }
    this.setState({
      drillLoading: true,
      algReviewPeekVisible: false,
      drillCurrentMoves: [],
      drillLastCommEntry: null,
      drillLastCommMoves: [],
    });

    try {
      const filteredEntries = await this.getFilteredDrillEntries({ forceRefresh: true });
      if (this.state.drillMode !== drillMode || this.getDrillSetupPieceType() !== pieceType ||
          this.state.activeView !== activeView || this.state.drillTab !== "setup") {
        this.setState({ drillLoading: false });
        return;
      }
      const queue = this.buildDrillQueue(filteredEntries, {
        weightByLastSeen: this.state.drillMode === "alg-review",
      });
      const startingReview = drillMode === "alg-review" && queue.length > 0;
      if (startingReview) {
        this.safeRemoveLocalStorageItem("algReviewProgress");
      }

      this.setState({
        ...this.drillQueueState(queue),
        focusedReview: false,
        algReviewProgress: startingReview ? null : this.state.algReviewProgress,
      });
    } catch (error) {
      console.warn("Failed to start drill session", error);
      const processedMoveCount = this.setDrillProcessedMoveCursor();
      this.setState({
        drillLoading: false,
        drillSessionActive: false,
        drillQueue: [],
        drillCurrentIndex: 0,
        drillCurrentEntry: null,
        drillNextEntry: null,
        drillExecutingEntry: null,
        drillExecutionStartIndex: null,
        drillProcessedMoveCount: processedMoveCount,
        drillStatusMessage: "Could not load drill algs",
        drillCompletedCount: 0,
        drillSkippedCount: 0,
        drillReviewEntries: [],
        drillPromptStartedAt: null,
        drillAttemptStartedAt: null,
        drillCurrentRetryCount: 0,
        drillLastCommEntry: null,
        drillLastCommMoves: [],
      });
    }
  };
  advanceDrillSession = (options = {}) => {
    const { skipped = false, missed = false } = options;
    const currentEntry = this.state.drillExecutingEntry || this.state.drillCurrentEntry;
    const queue = Array.isArray(this.state.drillQueue) ? this.state.drillQueue : [];
    const isAlgReview = this.state.drillMode === "alg-review";
    const nextIndex = this.state.drillExecutingEntry && !isAlgReview
      ? this.state.drillCurrentIndex
      : this.state.drillCurrentIndex + 1;
    const nextEntry = queue[nextIndex] || null;
    const followingEntry = queue[nextIndex + 1] || null;
    const processedMoveCount = this.setDrillProcessedMoveCursor();

    this.setState((currentState) => {
      const nextReviewEntries = (missed || skipped) && currentEntry
        ? this.addDrillReviewEntry(currentState.drillReviewEntries, currentEntry)
        : currentState.drillReviewEntries;
      let nextAttemptRecords = currentState.algReviewAttemptRecords;

      if (currentEntry && (isAlgReview || missed || skipped)) {
        const record = this.buildDrillAttemptRecord(currentEntry, {
          skipped,
          matched: !missed && !skipped,
          retries: currentState.drillCurrentRetryCount || 0,
          performedAlg: Array.isArray(currentState.drillCurrentMoves) ? currentState.drillCurrentMoves.join(" ") : "",
          promptStartedAt: !isAlgReview && currentState.drillExecutingEntry
            ? currentState.drillFlowPromptStartedAt : currentState.drillPromptStartedAt,
          startedAt: currentState.drillAttemptStartedAt || Date.now(),
        });
        nextAttemptRecords = this.persistAlgReviewAttemptRecords([
          ...(Array.isArray(currentState.algReviewAttemptRecords) ? currentState.algReviewAttemptRecords : []),
          record,
        ]);
      }

      if (isAlgReview && !nextEntry && !currentState.focusedReview) {
        this.safeRemoveLocalStorageItem("algReviewProgress");
      }
      if (isAlgReview) {
        this.resetAlgReviewAttemptCube();
      }

      return {
        drillCurrentIndex: nextIndex,
        drillCurrentEntry: nextEntry,
        drillNextEntry: followingEntry,
        drillExecutingEntry: null,
        drillExecutionStartIndex: null,
        drillProcessedMoveCount: processedMoveCount,
        drillCompletedCount: currentState.drillCompletedCount + (skipped ? 0 : 1),
        drillSkippedCount: currentState.drillSkippedCount + (skipped ? 1 : 0),
        drillReviewEntries: nextReviewEntries,
        drillCurrentMoves: [],
        drillLastCommEntry: isAlgReview && currentEntry ? currentEntry : currentState.drillLastCommEntry,
        drillLastCommMoves: isAlgReview && currentEntry && !skipped
          ? currentState.drillCurrentMoves
          : isAlgReview && currentEntry
            ? []
            : currentState.drillLastCommMoves,
        algReviewAttemptRecords: nextAttemptRecords,
        algReviewProgress: isAlgReview && !nextEntry && !currentState.focusedReview ? null : currentState.algReviewProgress,
        algReviewPeeked: false,
        drillSessionActive: Boolean(nextEntry),
        drillStatusMessage: skipped ? "Skipped" : missed ? "Marked for review" : currentState.drillStatusMessage,
        drillPromptStartedAt: Date.now(),
        drillAttemptStartedAt: null,
        drillCurrentRetryCount: 0,
        algReviewPeekVisible: false,
      };
    });
  };
  endDrillSession = () => {
    if (this.state.drillMode === "alg-review") {
      if (!this.state.focusedReview) this.safeRemoveLocalStorageItem("algReviewProgress");
      this.resetAlgReviewAttemptCube();
    }

    const processedMoveCount = this.setDrillProcessedMoveCursor();
    this.setState({
      drillSessionActive: false,
      drillQueue: [],
      drillCurrentIndex: 0,
      drillCurrentEntry: null,
      drillNextEntry: null,
      drillExecutingEntry: null,
      drillExecutionStartIndex: null,
      drillProcessedMoveCount: processedMoveCount,
      drillStatusMessage: "",
      drillCurrentMoves: [],
      drillLastCommEntry: null,
      drillLastCommMoves: [],
      drillPromptStartedAt: null,
      drillAttemptStartedAt: null,
      drillCurrentRetryCount: 0,
      algReviewPeekVisible: false,
      algReviewPeeked: false,
      focusedReview: false,
      algReviewProgress: this.state.focusedReview ? this.state.algReviewProgress : null,
    });
  };
  getSolveDisplayNumber = (solve, solves) => {
    if (!solve || !Array.isArray(solves) || !solves.length) {
      return "--";
    }

    const index = solves.findIndex(
      (entry) =>
        (solve.id && entry.id === solve.id) ||
        (solve.date && entry.date === solve.date)
    );

    return index >= 0 ? index + 1 : "--";
  };

  getSolveRankInSession = rankInHistory;

  getSolveHistoryTag = (solve, solves) => {
    if (!solve) {
      return { prefix: "--", reason: "", isDnf: false };
    }

    if (isDnfValue(solve.DNF)) {
      return {
        prefix: "DNF.",
        reason: solve.dnf_reason || "",
        isDnf: true,
      };
    }

    const rank = this.getSolveRankInSession(solve, solves);
    return {
      prefix: "Success.",
      reason: rank ? `#${rank}` : "",
      isDnf: false,
    };
  };

  countAlgMoves = (algText) => {
    const normalizedAlg = this.normalizeDisplayAlgText(algText);
    if (!normalizedAlg) {
      return null;
    }

    try {
      return countMoves(new Alg(normalizedAlg));
    } catch (_error) {
      return null;
    }
  };

  getSolveMoveCountForTps = (solve) => {
    if (!solve) {
      return null;
    }

    if (Array.isArray(solve.comm_stats) && solve.comm_stats.length) {
      const parsedMoveCount = solve.comm_stats.reduce((total, comm) => {
        const moveCount = this.countAlgMoves(comm && comm.alg);
        return Number.isFinite(moveCount) ? total + moveCount : total;
      }, 0);

      if (parsedMoveCount > 0) {
        return parsedMoveCount;
      }
    }

    if (Array.isArray(solve.solve)) {
      const parsedMoveCount = this.countAlgMoves(solve.solve.join(" "));
      if (Number.isFinite(parsedMoveCount) && parsedMoveCount > 0) {
        return parsedMoveCount;
      }
    }

    if (typeof solve.solve === "string") {
      const parsedMoveCount = this.countAlgMoves(solve.solve);
      if (Number.isFinite(parsedMoveCount) && parsedMoveCount > 0) {
        return parsedMoveCount;
      }
    }

    const storedMoveCount = parseFloat(solve.move_count);
    return Number.isFinite(storedMoveCount) && storedMoveCount > 0 ? storedMoveCount : null;
  };

  getSolveTpsValue = (solve) => {
    if (!solve) {
      return null;
    }

    const execSeconds = readMeasurement(solve.exe_time);
    if (!Number.isFinite(execSeconds) || execSeconds <= 0) {
      return null;
    }

    const moveCount = this.getSolveMoveCountForTps(solve);

    if (!Number.isFinite(moveCount) || moveCount <= 0) {
      return null;
    }

    return (moveCount / execSeconds).toFixed(2);
  };

  // Recents and Details must make the same choice when a recording
  // matches a saved wide-turn variant or spans a cancelled boundary.
  reconstructLibraryRows = (solve, lookup = this.getSolveDetailsLibraryEntry) => {
    const recordedRows = Array.isArray(solve.comm_stats) ? solve.comm_stats : [];
    return matchWideMoves(
      solve,
      recordedRows.map((comm, sourceIndex) => ({ ...comm, sourceIndex })),
      solve.cube_orientation || this.state.parse_settings.CUBE_OREINTATION,
      (comm) => {
        const entry = lookup(comm);
        return entry ? [entry.alg, ...this.getEntryAlternateAlgs(entry)] : [];
      },
      this.formatReconstructionAlg
    );
  };

  getSolveDetailsViewData = (solve, solves) => {
    if (!solve) return null;
    const commStats = this.reconstructLibraryRows(solve);
    const edgeComms = commStats.filter((comm) => comm.phase === "edge");
    const cornerComms = commStats.filter((comm) => comm.phase === "corner");
    const parityComms = commStats.filter((comm) => comm.phase === "parity");
    const cornerSummaryComms = [...cornerComms, ...parityComms];
    const edgeSpan = this.getCommSpanSeconds(solve, edgeComms);
    const cornerSpan = this.getCommSpanSeconds(solve, cornerSummaryComms);
    const solveNumber = this.getSolveDisplayNumber(solve, solves);
    const formatSummary = (comms, span) => {
      if (!comms.length) {
        return "--";
      }

      const tokens = comms.map(this.formatCommSummaryToken).filter(Boolean).join(", ");
      return `${tokens}${Number.isFinite(span) ? ` (${this.formatInlineDuration(span)})` : ""}`;
    };
    const formatMoveCount = (value) => {
      if (!Number.isFinite(value)) {
        return "--";
      }
      return Number.isInteger(value) ? String(value) : Number(value.toFixed(1)).toString();
    };

    const offsets = this.getTimedMoveOffsets(solve);
    let previousEndIndex = 0;
    const timedRows = commStats.map((comm) => {
      const boundary = this.getCommBoundary(comm, previousEndIndex + 1);
      const timing = this.getCommTimingSeconds(solve, comm, previousEndIndex, offsets);
      if (boundary.end !== null) {
        previousEndIndex = boundary.end;
      }

      return {
        ...comm,
        label: this.formatCommSummaryToken(comm),
        recogDuration: timing.recog,
        execDuration: timing.exec,
      };
    });
    const reconstructionRows = this.assignReconstructionDisplayPhases(timedRows).map((comm) => ({
      ...comm,
      displayAlg: this.formatReconstructionAlg(comm),
      libraryStatus: this.getSolveDetailsCommStatus(comm),
    }));
    const solveMoveCount = this.getSolveMoveCountForTps(solve);
    const execSeconds = readMeasurement(solve.exe_time);
    const solveTps =
      Number.isFinite(solveMoveCount) &&
      solveMoveCount > 0 &&
      Number.isFinite(execSeconds) &&
      execSeconds > 0
        ? (solveMoveCount / execSeconds).toFixed(2)
        : null;
    const pauseRows = reconstructionRows.slice(1).filter((comm) => Number.isFinite(comm.recogDuration));
    const pauseSeconds = pauseRows.reduce((total, comm) => total + Number(comm.recogDuration), 0);

    const lastEdge = edgeComms[edgeComms.length - 1];
    const firstCorner = cornerSummaryComms[0];
    const lastEdgeBoundary = lastEdge ? this.getCommBoundary(lastEdge, null) : null;
    const firstCornerBoundary = firstCorner ? this.getCommBoundary(firstCorner, null) : null;
    const transitionSeconds =
      lastEdgeBoundary &&
      firstCornerBoundary &&
      lastEdgeBoundary.end !== null &&
      firstCornerBoundary.start !== null &&
      offsets[lastEdgeBoundary.end - 1] !== undefined &&
      offsets[firstCornerBoundary.start - 1] !== undefined
        ? Math.max(offsets[firstCornerBoundary.start - 1] - offsets[lastEdgeBoundary.end - 1], 0)
        : null;

    return {
      title: this.formatSolveResultLabel(solve),
      solveNumber,
      date: formatSydneyDateTime(solve.date, { includeYear: true }),
      memoTime: this.formatSplitTime(solve.memo_time),
      execTime: this.formatSplitTime(solve.exe_time),
      metrics: [
        { label: "Algs", value: String(commStats.length) },
        { label: "Moves", value: formatMoveCount(solveMoveCount) },
        { label: "TPS", value: solveTps || "--" },
        { label: "Pauses", value: pauseRows.length ? this.formatCommTimingValue(pauseSeconds) : "--" },
      ],
      edgeSummary: formatSummary(edgeComms, edgeSpan),
      cornerSummary: formatSummary(cornerSummaryComms, cornerSpan),
      edgeRows: reconstructionRows.filter((comm) => comm.displayPhase === "edge"),
      cornerRows: reconstructionRows.filter((comm) => comm.displayPhase === "corner"),
      reconstructionRows,
      transitionSeconds,
      scramble: this.formatScrambleForDetails(solve.scramble || ""),
      link: this.withRecordedScrambleInCubedb(
        solve.link || null,
        solve.scramble || "",
        solve.solve || null,
        solve.cube_orientation || this.state.parse_settings.CUBE_OREINTATION
      ),
    };
  };

  formatInlineDuration = (seconds) => {
    if (seconds == null || seconds === "") return null;
    const value = Number(seconds);
    if (!Number.isFinite(value)) {
      return null;
    }

    if (value >= 60) {
      const minutes = Math.floor(value / 60);
      const remainder = (value - minutes * 60).toFixed(1).padStart(4, "0");
      return `${minutes}:${remainder}`;
    }

    return Number(value.toFixed(1)).toString();
  };

  getLastSolvePanelData = (solve) => {
    if (!solve) {
      return {
        metrics: [],
        lines: [],
      };
    }

    const commStats = Array.isArray(solve.comm_stats) ? solve.comm_stats : [];
    const groups = this.groupCommBreakdown(commStats);
    const edgeComms = commStats.filter((comm) => comm.phase === "edge");
    const cornerComms = commStats.filter((comm) => comm.phase === "corner" || comm.phase === "parity");
    const edgeTime = this.formatCommElapsedTime(solve, edgeComms);
    const cornerTime = this.formatCornerPhaseElapsedTime(solve, edgeComms, cornerComms);
    const uncertain = Boolean(solve.parseError);
    const edgeSummary = groups.edges.length
      ? `${groups.edges.join(", ")}${edgeTime ? ` (${edgeTime})` : ""}${uncertain ? " ?" : ""}`
      : "--";
    const cornerTokens = [...groups.corners, ...groups.parity];
    const cornerSummary = cornerTokens.length
      ? `${cornerTokens.join(", ")}${cornerTime ? ` (${cornerTime})` : ""}${uncertain ? " ?" : ""}`
      : "--";

    return {
      metrics: [
        { label: "Total", value: this.formatSolveResultLabel(solve) },
        { label: "Memo", value: this.convert_sec_to_format(solve.memo_time) },
        { label: "Exec", value: this.convert_sec_to_format(solve.exe_time) },
        { label: "Algs", value: String(groups.edges.length + groups.corners.length + groups.parity.length) },
      ],
      lines: [
        { label: "Edges", value: edgeSummary },
        { label: "Corners", value: cornerSummary },
      ],
    };
  };

  caseObservations = (solve) => observeSolve(solve, (record) => {
    const offsets = this.getTimedMoveOffsets(record);
    let end = 0;
    return (Array.isArray(record.comm_stats) ? record.comm_stats : []).map((comm) => {
      if (!comm) return null;
      const timing = this.getCommTimingSeconds(record, comm, end, offsets);
      const boundary = this.getCommBoundary(comm, end + 1);
      if (boundary.end !== null) end = boundary.end;
      return { ...comm, ...timing, lookup: this.getSolveDetailsCommLookup(comm) };
    });
  });

  getRecentCommHistory = (solves = [], limit = 8, order = "recent") =>
    commHistory(solves.flatMap(this.caseObservations), order, limit);

  getLastSolveEventLabel = (solve) => {
    if (!solve || !Array.isArray(solve.comm_stats) || !solve.comm_stats.length) {
      return null;
    }

    return this.formatCommToken(solve.comm_stats[solve.comm_stats.length - 1]);
  };

  handle_disconnect_cube = async () => {
    const session = this.ganSession;
    const cube = session?.cube || this.state.cube;
    session?.stream?.unsubscribe();

    try {
      await cube?.disconnect?.();
    } catch (error) {
      console.warn("Failed to disconnect cube cleanly", error);
    } finally {
      if (this.ganSession === session) {
        this.ganSession = null;
        this.setSmartCubeConnection({ connected: false, resetMoves: true, connectionNotice: "Cube disconnected." });
      }
    }
  };

  buildSolveRecord = (data, setting, parseError = null) => {
    const solveText = data && data.txt ? data.txt : this.buildFallbackSolveText(setting, parseError);
    const parsedMetrics = this.extractSolveMetricsFromText(solveText);
    const fallbackTotal = parseFloat(setting.TIME_SOLVE || 0);
    const fallbackMemo = parseFloat(setting.MEMO || 0);
    const fallbackExe = Math.max(fallbackTotal - fallbackMemo, 0);
    const recordedScramble = setting.SCRAMBLE || "";
    let solveAnalysis = null;
    const providedCommStats = data && Array.isArray(data.commStats) ? data.commStats : null;
    const providedMoveTimeline = data && Array.isArray(data.moveTimeline) ? data.moveTimeline : null;

    if (!providedCommStats || !providedMoveTimeline) {
      try {
        solveAnalysis = buildSolveAnalysis(solveText, {
          edgeBuffer: setting.EDGES_BUFFER || "UF",
          cornerBuffer: setting.CORNER_BUFFER || "UFR",
        });
      } catch (error) {
        console.warn("Failed to analyze solve text locally", error);
      }
    }

    const moveTimeline = providedMoveTimeline || (solveAnalysis && solveAnalysis.moveTimeline) || [];
    const commStats = this.enrichCommStatsWithTiming(
      providedCommStats || (solveAnalysis && solveAnalysis.commStats) || [],
      moveTimeline
    );

    return {
      id: setting.ATTEMPT_ID || (data && data.id) || this.buildSolveId(),
      date: setting.RECORDING?.startedAt ?? Date.now(),
      recordingContext: setting.RECORDING,
      manualResult: Boolean(setting.RECORDING && !setting.SOLVE),
      updatedAt: Date.now(),
      time_solve:
        parsedMetrics.time_solve !== null && parsedMetrics.time_solve !== undefined
          ? parsedMetrics.time_solve
          : fallbackTotal,
      memo_time: setting.MEMO === null ? null :
        parsedMetrics.memo_time !== null && parsedMetrics.memo_time !== undefined
          ? parsedMetrics.memo_time
          : fallbackMemo,
      exe_time: setting.MEMO === null ? null :
        parsedMetrics.exe_time !== null && parsedMetrics.exe_time !== undefined
          ? parsedMetrics.exe_time
          : fallbackExe,
      txt_solve: solveText,
      link: this.withRecordedScrambleInCubedb(
        data && data.cubedb ? data.cubedb : null,
        recordedScramble,
        setting.SOLVE || null,
        setting.CUBE_OREINTATION || null
      ),
      fluidness:
        parsedMetrics.fluidness !== null && parsedMetrics.fluidness !== undefined
          ? parsedMetrics.fluidness
          : data && data.fluidness !== undefined
            ? data.fluidness
            : null,
      DNF: this.resolveSolveDnf(data, parsedMetrics),
      scramble: recordedScramble,
      solve: (data && data.solve) || (solveAnalysis && solveAnalysis.solve) || setting.SOLVE || "",
      cube_orientation: setting.CUBE_OREINTATION || null,
      comm_stats: commStats,
      move_timeline: moveTimeline,
      parseError,
    };
  };
  getOrientationRotationPrefix = (orientation) => getOrientationData(orientation || "white-green").rotationPrefix;

  orientSolveForCubedb = (recordedSolve, orientation) => {
    const rotationPrefix = this.getOrientationRotationPrefix(orientation);
    if (!recordedSolve || !rotationPrefix) {
      return recordedSolve || "";
    }

    const inverseRotationMap = {
      x: "x'",
      "x'": "x",
      x2: "x2",
      y: "y'",
      "y'": "y",
      y2: "y2",
      z: "z'",
      "z'": "z",
      z2: "z2",
    };
    const rotations = rotationPrefix.split(/\s+/).filter(Boolean);
    const solveTokens = recordedSolve.split(/\s+/).filter(Boolean);
    const transformedSolve = rotations
      .map((rotation) => inverseRotationMap[rotation] || rotation)
      .reverse()
      .reduce((tokens, rotation) => this.applyDisplayRotation(tokens, rotation), solveTokens);

    return `${rotations.join(" ")}\n${transformedSolve.join(" ")}`;
  };

  withRecordedScrambleInCubedb = (link, recordedScramble, recordedSolve = null, orientation = null) => {
    if (!link || !recordedScramble) {
      return link || null;
    }

    const orientedSolve = recordedSolve
      ? this.orientSolveForCubedb(recordedSolve, orientation)
      : null;

    try {
      const url = new URL(link);
      if (!url.hostname.toLowerCase().includes("cubedb.net")) {
        return link;
      }

      url.searchParams.set("scramble", recordedScramble);
      if (orientedSolve) {
        url.searchParams.set("alg", orientedSolve);
      }
      return url.toString();
    } catch (_error) {
      const separator = link.includes("?") ? "&" : "?";
      const encodedScramble = new URLSearchParams({ scramble: recordedScramble }).toString();
      const withScramble = link.includes("scramble=")
        ? link.replace(/([?&]scramble=)[^&]*/i, `$1${encodedScramble.replace(/^scramble=/, "")}`)
        : `${link}${separator}${encodedScramble}`;
      if (!orientedSolve) {
        return withScramble;
      }
      const encodedSolve = new URLSearchParams({ alg: orientedSolve }).toString();
      return withScramble.includes("alg=")
        ? withScramble.replace(/([?&]alg=)[^&]*/i, `$1${encodedSolve.replace(/^alg=/, "")}`)
        : `${withScramble}&${encodedSolve}`;
    }
  };
  runLocalParse = (setting, _reason = null) => {
    let localResult;
    try {
      localResult = buildLocalSolveResult(setting, this.convert_sec_to_format);
    } catch (error) {
      setting.RECORDING.warnings.push("The recorded moves could not be parsed.");
      this.askForAttemptResult(setting, error.message);
      return;
    }
    // A recovered turn or disagreeing snapshot is diagnostic. Keep the
    // parser's result editable in History without blocking the next solve.
    this.setState({
      parsed_solve: localResult,
      parsed_solve_cubedb: localResult.cubedb || null,
      parsed_solve_txt: localResult.txt,
      connectionNotice: null,
    });
    this.safelyStoreSolveResult(localResult, setting);
    this.handle_solve_status("Ready for scrambling");
  };

  newMovesNotation(move, deviceEvent) {
    const timestamp = Date.now();
    const { turns, event } = captureMove(move, deviceEvent, timestamp, this.state.cube_moves.length);
    if (this.state.activeView !== "drill" || this.attempt) this.recordingEvents.push(event);
    this.setState((state) => ({
      cube_moves: [...state.cube_moves, ...turns],
      cube_moves_time: [...state.cube_moves_time, ...turns.map(() => timestamp)],
      solve_status: state.solve_status === "Memo" ? "Solving"
        : state.solve_status === "Ready for scrambling" ? "Scrambling" : state.solve_status,
    }), () => this.handle_moves_to_show(this.state.cube_moves));
  }

  getGanMacStorageKey = (device) => {
    const idPart = device && device.id ? device.id : "unknown-id";
    const namePart = device && device.name ? device.name : "unknown-name";
    return `gan-mac-cache::${idPart}::${namePart}`;
  };

  getCachedGanMac = (device) => {
    try {
      return window.localStorage.getItem(this.getGanMacStorageKey(device));
    } catch (err) {
      console.warn("[gan-web-bluetooth] unable to read cached MAC:", err);
      return null;
    }
  };

  setCachedGanMac = (device, mac) => {
    if (!mac) {
      return;
    }

    try {
      window.localStorage.setItem(this.getGanMacStorageKey(device), mac);
    } catch (err) {
      console.warn("[gan-web-bluetooth] unable to cache MAC:", err);
    }
  };

  normalizeGanMac = (value) => {
    const address = (value || "").trim().toUpperCase();
    return /^(?:[0-9A-F]{2}[:\s-]?){5}[0-9A-F]{2}$/.test(address)
      ? address.match(/[0-9A-F]{2}/g).join(":") : null;
  };

  provideGanMac = (session, device, isFallback) => {
    if (this.ganSession !== session) throw new Error("Connection cancelled.");
    session.device = device;
    if (!isFallback) return this.normalizeGanMac(this.getCachedGanMac(device));

    return new Promise((resolve, reject) => {
      session.answerAddress = (address) => {
        session.answerAddress = null;
        if (address) resolve(address);
        else reject(new DOMException("Connection cancelled.", "AbortError"));
      };
      this.setState({ ganAddressDevice: device.name || "GAN cube" });
    });
  };

  answerGanMac = (address) => {
    this.ganSession?.answerAddress?.(address);
    this.setState({ ganAddressDevice: null });
  };

  async connectGanCubeDirect(scanAllDevices = false) {
    if (this.ganSession || this.state.cube) return false;
    const session = {};
    this.ganSession = session;
    this.setState({ cubeConnecting: true, cubeScanAvailable: false, solve_status: "Connecting...", connectionNotice: null });
    try {
      if (!navigator.bluetooth?.requestDevice) {
        throw new Error("This browser cannot connect to Bluetooth cubes. On Android, open JBLD in Chrome.");
      }
      const cube = await connectGanCube((device, fallback) => this.provideGanMac(session, device, fallback), scanAllDevices);
      session.cube = cube;
      if (this.ganSession !== session) {
        await cube.disconnect();
        return false;
      }
      session.stream = subscribeGanCube(cube, (event) => {
        if (this.ganSession !== session) return;
        if (event.type === "FACELETS") {
          this.setCachedGanMac(session.device || cube.device, cube.deviceMAC);
          this.setSmartCubeConnection({ connected: true, cube });
          this.baseline = { facelets: event.facelets, serial: event.serial, index: 0 };
        } else if (event.type === "MOVE") {
          this.newMovesNotation(event.move, event);
        } else if (event.type === "DISCONNECT") {
          this.ganSession = null;
          this.setSmartCubeConnection({ connected: false, connectionNotice: "Cube disconnected." });
        }
      }, (snapshot) => {
        if (this.ganSession !== session || !this.attempt) return;
        const key = this.attempt.stoppedAt == null ? "startState" : "endState";
        const index = this.state.cube_moves.length;
        if (key === "startState" && index !== this.attempt.firstSolveIndex) return;
        this.attempt[key] = { serial: snapshot.serial, facelets: snapshot.facelets, index };
      });
      await session.stream.ready;
      return this.ganSession === session;
    } catch (error) {
      if (this.ganSession !== session) return false;
      if (error.name === "GanStateTimeout") {
        this.safeRemoveLocalStorageItem(this.getGanMacStorageKey(session.device || session.cube?.device));
      }
      session.stream?.unsubscribe();
      try {
        if (session.cube) await session.cube.disconnect();
        else if (session.device?.gatt?.connected) session.device.gatt.disconnect();
      } catch (disconnectError) {
        console.warn("Failed to close the cube connection", disconnectError);
      }
      if (this.ganSession !== session) return false;
      this.ganSession = null;
      const noSelection = error.name === "NotFoundError" && !session.device && !session.cube;
      const message = noSelection ? "No cube selected."
        : error.name === "NetworkError" ? "Couldn’t connect. Disconnect the cube from other apps, then try again."
        : error.message || "Couldn’t connect to the cube.";
      this.setSmartCubeConnection({ connected: false, connectionNotice: message, cubeScanAvailable: noSelection || scanAllDevices });
      return false;
    }
  }
  componentDidUpdate = (prevProps, prevState) => {
    if (this.homeBackup && ["parse_settings", "algReviewAttemptRecords", "algReviewProgress", "algLibrarySavedFilters",
        "algLibraryPieceType", "algLibraryGroup", "algLibrarySearch", "memoDrillRevision"]
      .some((key) => prevState[key] !== this.state[key])) this.homeDataChanged();
    const leftDrill = prevState.activeView === "drill" && this.state.activeView !== "drill";
    const abandonedTimer = this.state.timerActive && (!this.isLiveTimerView() || prevState.activeView !== this.state.activeView);
    if (!this.state.finishingAttempt && (leftDrill || abandonedTimer)) {
      this.attempt = null;
      this.recordingEvents = [];
      this.baseline = null;
      this.setState({ timerActive: false, cube_moves: [], cube_moves_time: [], moves_to_show: "" });
    }

    if (this.state.activeView === "drill" && this.state.drillTab === "setup" && !this.state.drillSessionActive &&
        isAlgorithmDrill(this.state.drillMode) &&
        (prevState.activeView !== "drill" || prevState.drillTab !== "setup" || prevState.drillSessionActive ||
         prevState.drillMode !== this.state.drillMode || prevState.algReviewPieceType !== this.state.algReviewPieceType ||
         prevState.drillPieceTypes !== this.state.drillPieceTypes)) {
      const load = this.state.drillMode === "alg-review" ? this.loadAlgReviewOptions : this.loadDrillFlowOptions;
      load().catch((error) => {
        console.warn("Failed to load drill options", error);
        this.setState({ drillStatusMessage: "Could not load drill algs" });
      });
    }

    if (prevState.algLibraryPieceType !== this.state.algLibraryPieceType ||
        prevState.algLibraryGroup !== this.state.algLibraryGroup ||
        prevState.algLibrarySearch !== this.state.algLibrarySearch) {
      if (!writeLibraryPreferences(this.getLibraryPreferences())) {
        this.setState({ libraryFilterError: "Filters could not be saved on this device." });
      }
    }
    if (
      this.state.activeView === "alg-library" &&
      (prevState.activeView !== "alg-library" || prevState.algLibraryPieceType !== this.state.algLibraryPieceType)
    ) {
      this.refreshAlgLibraryEntries().catch((error) => {
        console.warn("Failed to refresh alg library entries", error);
        this.setState({
          algLibraryLoadingEntries: false,
          algLibraryNotice:
            error && error.message ? `Alg Library could not be loaded. ${error.message}` : "Alg Library could not be loaded.",
        });
      });
    }

    if (
      this.state.activeView === "alg-library" &&
      prevState.activeView === "alg-library" &&
      (prevState.algLibrarySearch !== this.state.algLibrarySearch ||
        prevState.algLibraryGroup !== this.state.algLibraryGroup)
    ) {
      this.applyAlgLibraryFilters();
    }

  };
  convert_time_to_sec = (time) => {
    let split_time = time.split(":");
    if (split_time.length === 1) {
      return parseFloat(time);
    }
    return parseFloat(split_time[0]) * 60 + parseFloat(split_time[1]);
  };
  convert_sec_to_format = (time) => {
    if (time == null) return "—";
    if (typeof time == "string") {
      return time;
    }
    let time_str;
    let minute = Math.floor(time / 60);
    let sec = (time - minute * 60).toFixed(2);
    if (minute !== 0) {
      if (sec < 10) {
        time_str = `${minute}:0${sec}`;
      } else {
        time_str = `${minute}:${sec}`;
      }
    } else {
      time_str = `${sec}`;
    }
    return time_str;
  };

  calc_average = (arr) => calculateTrimmedAverage(arr);
  calc_mo3 = (arr) => calculateMeanOfThree(arr);

  initialAveragesNoSolves = () => this.initialAverages([]);

  initialAverages = (solveStats) => {
    const { activeSession } = this.ensureSessionStorage();
    const solves = solveStats || (activeSession && activeSession.solves) || [];
    const averages = {
      ...computeSessionAggregateStats(solves, { formatSeconds: this.convert_sec_to_format }),
      ...computeSessionBestStats(solves),
    };
    this.setState({ averages });
    return averages;
  };
  plus_two_last_solve = () => {
    this.updateActiveSessionSolves((solve_stats) => {
      const nextSolves = [...solve_stats];
      const num_solve = nextSolves.length - 1;

      if (num_solve < 0) {
        return nextSolves;
      }

      nextSolves[num_solve] = applySolveResult(nextSolves[num_solve], "plus2");

      return nextSolves;
    });
  };

  delete_solve = (num_solve) => {
    if (!window.confirm("Are you sure you want to delete the solve?")) {
      return;
    }

    this.updateActiveSessionSolves((solve_stats) => {
      const nextSolves = [...solve_stats];
      const nextIndex = nextSolves.length - num_solve - 1;
      nextSolves.splice(nextIndex, 1);
      return nextSolves;
    });
  };
  dnf_last_solve = () => {
    this.updateActiveSessionSolves((solve_stats) => {
      const nextSolves = [...solve_stats];
      const num_solve = nextSolves.length - 1;

      if (num_solve < 0) {
        return nextSolves;
      }

      nextSolves[num_solve] = applySolveResult(nextSolves[num_solve],
        isDnfValue(nextSolves[num_solve].DNF) ? "ok" : "dnf");

      return nextSolves;
    });
  };

  delete_last_solve = () => {
    if (!window.confirm("Are you sure you want to delete last solve?")) {
      return;
    }

    this.updateActiveSessionSolves((solve_stats) => {
      const nextSolves = [...solve_stats];
      nextSolves.splice(nextSolves.length - 1, 1);
      return nextSolves;
    });
  };
  renderTableData = (solve_stats) => {
    let header_elem = (
      <React.Fragment>
        <th key="num">#</th>
        <th key="time">time</th>
        <th key="memo">memo</th>
        {/* <th key="exe">exe</th> */}
        <th key="fluidness">fluid</th>
        <th key="link">link</th>
      </React.Fragment>
    );
    let len = solve_stats.length;
    let rows = [...solve_stats].reverse().map((solve, index) => {
      const {
        DNF,
        exe_time,
        fluidness,
        link,
        memo_time,
        date,
        time_solve,
        txt_solve,
      } = solve; //destructuring
      const isDnf = isDnfValue(DNF);
      return (
        <tr key={date}>
          <td>
            <a
              href="#"
              title="delete solve"
              value={index}
              onClick={() => this.delete_solve(index)}
            >
              <div>{len - index}</div>
            </a>
          </td>
          <td>
            {isDnf
              ? "DNF(" + this.convert_sec_to_format(time_solve) + ")"
              : this.convert_sec_to_format(time_solve)}{" "}
          </td>
          <td>{this.convert_sec_to_format(memo_time)}</td>
          {/* <td>{exe_time}</td> */}
          <td>
            {!isDnf ? fluidness : ""}
            {fluidness && !isDnf ? "%" : ""}
          </td>
          <td>
            <a href={link} target="_blank" title={txt_solve}>
              <div>link</div>
            </a>
          </td>
        </tr>
      );
    });
    let new_table = (
      <React.Fragment>
        <tr>{header_elem}</tr>
        {rows}
      </React.Fragment>
    );

    this.setState({ renderTable: new_table });
  };
  downloadSessionCsv = () => {
    const solves = this.state.solves_stats;
    if (!solves.length) return;
    const csv = sessionCsv(solves, this.state.averages);
    this.downloadBlobFile(new Blob([csv], { type: "text/csv;charset=utf-8" }), "jbld-session.csv");
  };
  calc_best_average = () => this.initialAverages();
  calc_best_average_after_delete = () => this.initialAverages();

  initialStatsFromLocalstorage = () => {
    const { sessions, activeSessionId, activeSession } = this.ensureSessionStorage();
    const solve_stats = activeSession && Array.isArray(activeSession.solves) ? activeSession.solves : [];
    this.initialAverages(solve_stats);
    this.setState({ sessions, activeSessionId, solves_stats: solve_stats });
  };
  addSolveToLocalStorage = (data, setting, parseError = null) => {
    const solveStats = this.buildSolveRecord(data, setting, parseError);

    this.updateActiveSessionSolves((currentSolves) =>
      currentSolves.some((solve) => solve.id === solveStats.id) ? currentSolves : [...currentSolves, solveStats],
      setting.LOCAL_SESSION_ID
    );
    this.markAlgLibraryCommsSeen(solveStats.comm_stats, solveStats.date);
    if (this.hasCloudSync()) {
      this.syncSessionsWithCloud(this.state.activeSessionId).catch((error) => {
        console.warn("Cloud sync after solve save failed", error);
      });
    }
    return solveStats;
  };

  getPracticeLabel = (practiceType = this.state.practiceScrambleType) => {
    return practiceType === "corners" ? "Corners only" : "Edges only";
  };

  cacheRecentPracticeSolves = (practiceSolves) => {
    // Stop serialising as soon as the most recent complete attempts fill the
    // budget. A count alone cannot bound the size of Bluetooth recordings.
    const rows = [];
    let remaining = HISTORY_PREVIEW_CHARS - 2;
    for (let i = practiceSolves.length - 1; i >= 0 && rows.length < PRACTICE_LOCAL_STORAGE_SOLVE_LIMIT; i--) {
      const row = JSON.stringify(practiceSolves[i]);
      remaining -= row.length + (rows.length ? 1 : 0);
      if (remaining < 0) break;
      rows.push(row);
    }
    if (!this.safeSetStorageString("practiceSolves", "[" + rows.reverse().join(",") + "]")) {
      this.safeRemoveLocalStorageItem("practiceSolves");
    }
  };

  clearPracticeRecovery = () => {
    this.practiceRecovery = null;
    this.safeRemoveLocalStorageItem("practiceSolvesPending");
    this.historySaved("practice");
  };

  flushPendingPracticeWrites = async () => {
    if (!this.practiceRecovery) return true;
    // Read after startup so an early attempt cannot replace older history.
    if (this.localPersistenceReady && !this.practiceStorageHydrated) return false;
    const snapshot = this.practiceSolvesCache;
    try {
      await persistPracticeSolvesToDatabase(snapshot);
    } catch (error) {
      this.historySaveFailed("practice", error);
      return false;
    }
    if (snapshot === this.practiceSolvesCache) {
      this.clearPracticeRecovery();
      this.cacheRecentPracticeSolves(snapshot);
      this.homeDataChanged();
    }
    return true;
  };

  persistPracticeSolves = (practiceSolves, { replaceAll = false } = {}) => {
    const nextSolves = Array.isArray(practiceSolves) ? practiceSolves : [];
    this.practiceRecovery = getPracticeRecovery(this.practiceSolvesCache, nextSolves, this.practiceRecovery, {
      hydrated: this.practiceStorageHydrated, replaceAll,
    });
    this.practiceSolvesCache = nextSolves;
    this.setState({ practiceSolves: nextSolves });
    this.stageHistoryChange("practice");
    this.localDatabaseWritePromise = this.localDatabaseWritePromise
      .catch(() => null)
      .then(this.flushPendingPracticeWrites);
    return this.localDatabaseWritePromise;
  };

  addPracticeSolveToLocalStorage = (data, setting, parseError = null) => {
    const practiceType = (setting && setting.PRACTICE_TYPE) || this.state.practiceScrambleType;
    const solveStats = {
      ...this.buildSolveRecord(data, setting, parseError),
      practice_type: practiceType,
      practice_label: this.getPracticeLabel(practiceType),
    };
    const currentSolves = this.practiceSolvesCache;
    if (currentSolves.some((solve) => solve.id === solveStats.id)) return solveStats;
    const nextSolves = [...currentSolves, solveStats];
    this.persistPracticeSolves(nextSolves);
    this.markAlgLibraryCommsSeen(solveStats.comm_stats, solveStats.date);
    return solveStats;
  };

  safelyStoreSolveResult = (result, setting) => {
    try {
      if (setting && setting.PRACTICE_MODE) {
        this.addPracticeSolveToLocalStorage(result, setting);
        return;
      }

      if (this.hasCloudSync()) {
        this.addSolveToLocalStorage(result, setting);
        return;
      }

      if (result && result.session && result.saved_solve) {
        const normalizedSession = this.normalizeServerSession({
          ...result.session,
          solves: [],
        });
        const { sessions, activeSessionId } = this.ensureSessionStorage();
        // The backend uses a default session for local-only IDs. Keep the
        // attempt in the session that was active when the timer started.
        const owner = sessions.find((session) => String(session.id) === String(setting.LOCAL_SESSION_ID))
          || normalizedSession;
        const normalizedSolve = withServerRecording(this.normalizeServerSolve({
          ...result.saved_solve, session_id: owner.id, link: result.cubedb || result.saved_solve.link,
        }), setting);
        const nextSessions = mergeRemoteSessions(sessions, [
          { ...owner, solves: [normalizedSolve] },
        ], { server: true });
        const currentId = activeSessionId ?? owner.id;
        this.persistSessionStorage(nextSessions, currentId);
        this.markAlgLibraryCommsSeen(normalizedSolve.comm_stats, normalizedSolve.date);
        this.setState(
          {
            sessions: nextSessions,
            activeSessionId: currentId,
          },
          this.initialStatsFromLocalstorage
        );
        return;
      }

      this.addSolveToLocalStorage(result, setting);
    } catch (error) {
      console.error("Failed to store solve result from server response", error, result);
      if (setting && setting.PRACTICE_MODE) {
        this.addPracticeSolveToLocalStorage(result, setting, "Server response merge failed");
      } else {
        this.addSolveToLocalStorage(result, setting, "Server response merge failed");
      }
      this.setState({ connectionNotice: null });
    }
  };
  requestCubeSnapshot = () => {
    const cube = this.ganSession?.cube;
    if (!cube?.sendCubeCommand) return;
    // Some transports supply only turn notifications. A missing snapshot
    // must never prevent recording or finishing a solve.
    Promise.resolve().then(() => cube.sendCubeCommand({ type: "REQUEST_FACELETS" })).catch(() => {});
  };

  handle_solve_status = (next_status) => {
    if (next_status === "Parsing didn't succeed") {
      this.setState({ solve_status: next_status });
    }
    if (this.state.solve_status === "Parsing didn't succeed") {
      new Promise((r) => setTimeout(r, 2000)).then(() => {
        this.setState({ solve_status: "Ready for scrambling" });
      });
    }
    if (next_status === "Connect Cube") {
      this.setState({ solve_status: next_status });
      return;
    }
    if (
      this.state.solve_status === "Connect Cube" &&
      next_status === "Connecting..."
    ) {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Connecting..." &&
      next_status === "Connected"
    ) {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Connected" &&
      next_status === "Ready for scrambling"
    ) {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Connecting..." &&
      next_status === "Ready for scrambling"
    ) {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Ready for scrambling" &&
      next_status === "Scrambling"
    ) {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Scrambling" &&
      next_status === "Ready for scrambling"
    ) {
      this.setState({ solve_status: next_status });
    }
    if (this.state.solve_status === "Scrambling" && next_status === "Memo") {
      this.setState({ solve_status: next_status });
    }
    if (this.state.solve_status === "Memo" && next_status === "Solving") {
      this.setState({ solve_status: next_status });
    }
    if (this.state.solve_status === "Solving" && next_status === "Parsing...") {
      this.setState({ solve_status: next_status });
    }
    if (
      this.state.solve_status === "Parsing..." &&
      next_status === "Ready for scrambling"
    ) {
      this.setState({ solve_status: next_status });
    }
  };
  handle_onStart_timer = (startedAt) => {
    if (this.attempt || this.state.solveResultEditor || this.restoringLocalBackup) return false;
    const { activeView, practiceScrambleType, parse_settings, gan } = this.state;
    const activeSessionId = this.state.activeSessionId ?? this.ensureSessionStorage().activeSessionId;
    const practiceType = activeView === "practice" ? practiceScrambleType : null;
    this.attempt = {
      id: this.buildSolveId(),
      startedAt, sessionId: activeSessionId, practiceType, gan,
      serverSessionId: !practiceType && this.isServerSessionId(activeSessionId) ? activeSessionId : null,
      settings: { ...parse_settings, DATE_SOLVE: formatSydneyDateTime(startedAt, { includeYear: true }) },
      plannedScramble: this.getActiveScramble(),
      scrambleType: this.getSolveScrambleTypeFromSettings(),
      firstSolveIndex: this.state.cube_moves.length,
      baseline: this.baseline,
      warnings: [],
    };
    this.requestCubeSnapshot();
    this.setState({ timerActive: true, timeStart: startedAt, timeFinish: null, moves_to_show: "" });
    this.handle_solve_status("Memo");
    return true;
  };
  makeid = (length) => {
    var result = "";
    var characters =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    var charactersLength = characters.length;
    for (var i = 0; i < length; i++) {
      result += characters.charAt(Math.floor(Math.random() * charactersLength));
    }
    return result;
  };
  handle_onStop_timer = (stoppedAt) => {
    const attempt = this.attempt;
    if (!attempt || attempt.stoppedAt != null) return;
    attempt.stoppedAt = stoppedAt;
    this.setState({ finishingAttempt: true });
    this.requestCubeSnapshot();
    // Block only the short wait for the final Bluetooth notification. A
    // stopped attempt owns its original session, settings and scramble.
    this.finishTimer = setTimeout(() => {
      this.attempt = null;
      this.setState({ timerActive: false, finishingAttempt: false });
      if (!Number.isFinite(stoppedAt - attempt.startedAt) || stoppedAt - attempt.startedAt < 350) {
        this.handle_accidental_timer_stop("Very short timer stop ignored.");
        return;
      }
      const setting = finishRecording(
        attempt, this.state.cube_moves, this.state.cube_moves_time, this.recordingEvents, stoppedAt
      );
      this.recordingEvents = [];
      this.baseline = null;
      this.setState({
        timeFinish: setting.RECORDING.finishedAt, cube_moves: [], cube_moves_time: [], moves_to_show: "",
        solve_status: this.state.gan ? "Ready for scrambling" : "Connect Cube",
      });
      if (!setting.SOLVE) {
        this.askForAttemptResult(setting);
      } else {
        this.handle_parse_solve(setting);
      }
      this.handle_scramble(attempt.practiceType ? "practice" : "solve");
    }, attempt.gan ? 400 : 0);
  };

  askForAttemptResult = (setting, parseError = null) => {
    const result = {
      txt: [this.convert_sec_to_format(Number(setting.TIME_SOLVE)), "", "Scramble:", setting.SCRAMBLE].join("\n"),
      commStats: [], moveTimeline: [], DNF: false,
    };
    const solve = this.buildSolveRecord(result, setting, parseError);
    if (!this.writeRecovery("pendingResult", { setting, solve })) {
      this.setState({ connectionNotice: "Save this result before closing the app." });
    }
    this.setState({
      solveResultEditor: {
        solve, result: "", category: "", stage: "", customReason: "", newAttempt: setting,
      },
    });
  };

  handle_export_setting = (settings) => {
    const next = { ...this.state.parse_settings };
    for (const [key, value] of Object.entries(settings)) {
      if (Object.prototype.hasOwnProperty.call(next, key) ||
          ["CUBE_OREINTATION", "SCRAMBLE_TYPE", "PARITY_EDGE_PARTNER"].includes(key)) {
        next[key] = value;
      }
    }
    this.setState({ parse_settings: next });
    this.safeSetJsonStorage("setting", next);
  };
  handle_reset_cube = (message = "Cube state reset to solved.") => {
    if (this.attempt) return;
    this.recordingEvents = [];
    this.baseline = null;
    const nextMessage =
      message && typeof message === "object" && typeof message.preventDefault === "function"
        ? "Cube state reset to solved."
        : message;
    this.setState({
      cube_moves: [],
      cube_moves_time: [],
      moves_to_show: "",
      connectionNotice: nextMessage,
    });
    this.handle_solve_status("Ready for scrambling");
  };
  handle_accidental_timer_stop = (message = "Accidental stop ignored") => {
    this.recordingEvents = [];
    this.baseline = null;
    this.setState({
      cube_moves: [],
      cube_moves_time: [],
      moves_to_show: "",
      connectionNotice: message,
      timeFinish: null,
    });
    this.handle_solve_status("Ready for scrambling");
  };
  recoverUnfinishedResults = () => {
    let keys;
    try {
      keys = Object.keys(localStorage).filter((key) => key.startsWith("pendingParse:") && !this.liveParseKeys.has(key));
    } catch {
      // Storage is disabled. Do not block the in-memory solver.
      return;
    }
    const draft = this.parseJsonStorage("pendingResult", null);
    if (!draft && !keys.length) return;
    const { sessions, activeSessionId } = this.ensureSessionStorage();
    const saved = new Set([...sessions.flatMap((session) => session.solves), ...this.practiceSolvesCache]
      .map((solve) => solve.recordingContext?.attemptId || solve.id));
    if (draft?.setting?.ATTEMPT_ID && draft.solve) {
      if (saved.has(draft.setting.ATTEMPT_ID)) {
        this.safeRemoveLocalStorageItem("pendingResult");
      } else if (!this.state.solveResultEditor && !this.attempt) {
        const setting = draft.setting;
        if (!sessions.some((session) => String(session.id) === String(setting.LOCAL_SESSION_ID))) {
          setting.LOCAL_SESSION_ID = activeSessionId;
        }
        // Older builds left a scored recording awaiting confirmation for
        // warnings alone. Keep its original ID, time and result on upgrade.
        if (setting.SOLVE && !draft.solve.manualResult && !draft.solve.parseError &&
            typeof draft.solve.DNF === "boolean" && setting.RECORDING?.warnings?.length) {
          this.saveNewAttempt(setting, draft.solve);
          saved.add(setting.ATTEMPT_ID);
          this.finishAttemptDraft(setting);
        } else {
          this.setState({ solveResultEditor: { solve: draft.solve, result: "", category: "", stage: "",
            customReason: "", newAttempt: setting } });
        }
      }
    }
    // Never replay a POST on startup. Parse any interrupted request locally.
    for (const key of keys) {
      const setting = this.parseJsonStorage(key, null);
      if (!setting?.ATTEMPT_ID || !setting.RECORDING) continue;
      if (!saved.has(setting.ATTEMPT_ID)) {
        if (!sessions.some((session) => String(session.id) === String(setting.LOCAL_SESSION_ID))) {
          setting.LOCAL_SESSION_ID = activeSessionId;
        }
        this.runLocalParse(setting);
      }
      this.finishAttemptDraft(setting, key);
    }
  };

  handle_parse_solve = (setting) => {
    const key = "pendingParse:" + setting.ATTEMPT_ID;
    if (this.state.remoteParserAvailable !== true || setting.RECORDING.warnings.length ||
        !this.writeRecovery(key, setting)) {
      this.runLocalParse(setting);
      return;
    }
    this.liveParseKeys.add(key);
    const request = this.parseRemotely(setting).then(() => this.finishAttemptDraft(setting, key))
      .finally(() => {
        this.remoteParses.delete(request);
        this.liveParseKeys.delete(key);
      });
    this.remoteParses.add(request);
    return request;
  };

  parseRemotely = async (setting) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${this.getApiOrigin()}/parse`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(setting, (key, value) =>
          ["RECORDING", "ATTEMPT_ID", "LOCAL_SESSION_ID"].includes(key) ? undefined : value),
      });
      if (!response.ok) throw new Error(`Parser returned ${response.status}`);
      const data = await response.json();
      if (!data?.txt && !data?.saved_solve) throw new Error("Missing solve data.");
      const result = data.cubedb ? {
        ...data,
        cubedb: this.withRecordedScrambleInCubedb(data.cubedb, setting.SCRAMBLE, setting.SOLVE, setting.CUBE_OREINTATION),
      } : data;
      this.setState({ parsed_solve: result, parsed_solve_cubedb: result.cubedb || null, parsed_solve_txt: result.txt });
      this.safelyStoreSolveResult(result, setting);
    } catch (error) {
      this.setState({ remoteParserAvailable: false });
      this.runLocalParse(setting);
    } finally {
      clearTimeout(timeout);
    }
  };
  isLiveTimerView = () => {
    return (
      this.state.activeView === "solve" ||
      (this.state.activeView === "practice" && (this.state.practiceTab || "solve") === "solve")
    );
  };

  getSolveScrambleTypeFromSettings = (settings = this.state.parse_settings) => {
    const scrambleType = settings && settings["SCRAMBLE_TYPE"] ? settings["SCRAMBLE_TYPE"] : "3x3";
    return scrambleType === "edges" || scrambleType === "corners" ? "3x3" : scrambleType;
  };

  sanitizeStoredSolveScrambleType = () => {
    const currentType = this.state.parse_settings && this.state.parse_settings["SCRAMBLE_TYPE"];
    const solveScrambleType = this.getSolveScrambleTypeFromSettings(this.state.parse_settings);
    if (currentType === solveScrambleType) {
      return;
    }

    const parse_settings = {
      ...this.state.parse_settings,
      SCRAMBLE_TYPE: solveScrambleType,
    };
    try {
      localStorage.setItem("setting", JSON.stringify(parse_settings));
    } catch (error) {
      console.warn("Failed to sanitize solve scramble type", error);
    }
    this.setState({ parse_settings });
  };

  getActiveScrambleType = (view = this.state.activeView) => {
    return view === "practice"
      ? this.state.practiceScrambleType
      : this.getSolveScrambleTypeFromSettings(this.state.parse_settings);
  };

  getActiveScramble = (view = this.state.activeView) => {
    return view === "practice" ? this.state.practiceScramble || "" : this.state.solveScramble || "";
  };

  handlePracticeScrambleTypeChange = (practiceScrambleType) => {
    this.setState({ practiceScrambleType }, () => this.handle_scramble("practice"));
  };

  handle_scramble = (targetView = this.state.activeView) => {
    const isPracticeScramble = targetView === "practice";
    const scrambleKey = isPracticeScramble ? "practiceScramble" : "solveScramble";
    const lastScrambleKey = isPracticeScramble ? "lastPracticeScramble" : "lastSolveScramble";
    const nextScramble = cubeSolver.scramble(this.getActiveScrambleType(targetView));

    this.setState((prevState) => ({
      last_scramble: prevState[scrambleKey] || prevState.scramble,
      [lastScrambleKey]: prevState[scrambleKey] || "",
      [scrambleKey]: nextScramble,
      scramble: targetView === prevState.activeView ? nextScramble : prevState.scramble,
    }));
  };
  handle_moves_to_show = (cube_moves) => {
    this.handleDrillMoveStream(cube_moves);

    if (this.state.gan) {
      this.setState({ moves_to_show: "" });
    } else if (this.state.solve_status === "Scrambling") {
      this.setState({ moves_to_show: cube_moves.join(" ") });
    } else {
      this.setState({ moves_to_show: "" });
    }
  };
  handle_last_scramble = () => {
    const isPracticeScramble = this.state.activeView === "practice";
    const scrambleKey = isPracticeScramble ? "practiceScramble" : "solveScramble";
    const lastScramble = isPracticeScramble ? this.state.lastPracticeScramble : this.state.lastSolveScramble;
    if (!lastScramble) {
      return;
    }

    this.setState({
      last_scramble: lastScramble,
      [scrambleKey]: lastScramble,
      scramble: lastScramble,
    });
  };
  handle_reset_stats = () => {
    if (window.confirm("Are you sure you want to reset stats?")) {
      this.updateActiveSessionSolves(() => []);
    }
  };
  resetLocalAppData = async () => {
    if (
      !window.confirm(
        "Reset all local JBLD data on this device? This clears sessions, solves, averages, and cached app state."
      )
    ) {
      return;
    }

    try {
      await this.localPersistenceReady;
      await this.homeLoading;
      if (this.homeBackup || this.state.homePinned) await this.disconnectHomeBackup();
    } catch {
      this.setState({ connectionNotice: "Reset cancelled because full history could not be loaded." });
      return;
    }

    const preservedSetting = this.state.parse_settings;
    const freshSession = this.buildSessionRecord("Session 1", []);

    try {
      localStorage.removeItem("sessions");
      localStorage.removeItem("activeSessionId");
      localStorage.removeItem("solves");
      localStorage.removeItem("averages");
      localStorage.removeItem("practiceSolves");
      localStorage.removeItem("pendingResult");
      localStorage.removeItem("setting");
      localStorage.removeItem(LIBRARY_PREFERENCES_KEY);
      localStorage.removeItem(MEMO_REVIEW_KEY);
      localStorage.setItem("setting", JSON.stringify(preservedSetting));
      this.persistSessionStorage([freshSession], freshSession.id);
      const saved = await this.persistPracticeSolves([], { replaceAll: true });
      if (!saved) {
        this.setState({ connectionNotice: "Reset could not finish because practice history could not be cleared from the database." });
        return;
      }
    } catch (error) {
      console.error("Failed to reset local app data", error);
    }

    this.initialAveragesNoSolves();
    this.setState(
        {
          showMenu: false,
          showSettings: false,
          showCommLookup: false,
          showBackupMenu: false,
          showLastSolveDetails: false,
          loadingSolveDetails: false,
          loadingSolveDetailsCommLibrary: false,
          selectedSolveDetails: null,
          selectedSolveCommCard: null,
          solveDetailsLibraryByCase: {},
          activeView: "solve",
          practiceSolves: [],
          practiceScrambleType: "edges",
          practiceTab: "solve",
          algLibrarySearch: "", algLibraryPieceType: "all", algLibraryGroup: "all",
          algLibrarySavedFilters: [], libraryFilterDialog: null, libraryFilterError: "",
          scramble: null,
          solveScramble: null,
          practiceScramble: null,
          last_scramble: null,
          lastSolveScramble: null,
          lastPracticeScramble: null,
        sessionMove: null, undoSessionMove: null,
        sessions: [freshSession],
        activeSessionId: freshSession.id,
        solves_stats: [],
        renderTable: null,
        parsed_solve: null,
        parsed_solve_txt: null,
        parsed_solve_cubedb: null,
        connectionNotice: "Local JBLD data was reset on this device.",
      },
      () => {
        this.handle_scramble();
        this.initialStatsFromLocalstorage();
      }
    );
  };
  formatSummaryValue = (value, empty = "-") => {
    if (value === null || value === undefined || value === "" || value === 10000) {
      return empty;
    }
    return this.convert_sec_to_format(value);
  };
  formatMetricText = (value, suffix = "", empty = "--") => {
    if (value === null || value === undefined || value === "" || value === 10000) {
      return empty;
    }

    if (typeof value === "number") {
      return `${this.convert_sec_to_format(value)}${suffix}`;
    }

    return `${value}${suffix}`;
  };
  copyScramble = () => {
    const activeScramble = this.getActiveScramble();
    if (!activeScramble || !navigator.clipboard) {
      return;
    }

    navigator.clipboard.writeText(activeScramble).catch((error) => {
      console.warn("Failed to copy scramble", error);
    });
  };
  resetBundledAlgLibrary = async () => {
    if (
      !window.confirm(
        "Reset the local alg library to the bundled defaults? This will overwrite any library edits saved on this device."
      )
    ) {
      return;
    }

    this.setState({
      algLibraryImporting: true,
      algLibraryNotice: "Resetting alg library to bundled defaults...",
    });

    try {
      const entries = getBundledAlgLibraryEntries();
      await replaceBundledAlgLibraryEntries(entries, { reset: true });
      await setLocalAppMetaValue("alg_library_seed_version", BUNDLED_ALG_LIBRARY_VERSION);
      const summary = await this.refreshAlgLibrarySummary();
      const totalCount = Array.isArray(summary && summary.counts)
        ? summary.counts.reduce((total, entry) => total + (Number(entry.count) || 0), 0)
        : entries.length;
      if (this.state.activeView === "alg-library") {
        await this.refreshAlgLibraryEntries();
      }

      this.setState({
        algLibraryImporting: false,
        algLibraryNotice: `Reset to ${entries.length} bundled alg library entries. Library now has ${totalCount} saved entries.`,
      });
    } catch (error) {
      console.error("Failed to reset bundled alg library", error);
      const reason =
        error && error.message ? error.message : "The bundled alg library could not be loaded.";
      this.setState({
        algLibraryImporting: false,
        algLibraryNotice: `Bundled alg library reset failed. ${reason}`,
      });
    }
  };

  exportAlgLibrary = async (options = {}) => {
    const { showNotice = true, fileLabel = "", throwOnError = false } = options;
    try {
      await this.waitForAlgLibrary();
      const entries = await waitForBackupStorage(getBackupAlgLibraryEntries());
      const { exportAlgLibraryWorkbook } = await import("./utils/algWorkbookExport");
      const workbook = exportAlgLibraryWorkbook(entries);
      const file = new Blob([workbook.buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const normalizedFileLabel = fileLabel ? `-${fileLabel}` : "";
      const fileName = normalizedFileLabel
        ? workbook.fileName.replace(/\.xlsx$/i, `${normalizedFileLabel}.xlsx`)
        : workbook.fileName;
      this.downloadBlobFile(file, fileName);
      if (showNotice) {
        this.setState({
          algLibraryNotice: `Exported ${workbook.entryCount} alg library entries to ${fileName}.`,
        });
      }
      return { entryCount: workbook.entryCount, fileName };
    } catch (error) {
      this.setState({
        algLibraryNotice:
          error && error.message ? `Export failed. ${error.message}` : "Export failed for the alg library workbook.",
      });
      if (throwOnError) {
        throw error;
      }
      return null;
    }
  };
  desktop_layout = () => {
    const { solveResultEditor, solveResultSaving } = this.state;
    const fullScreenDrill = this.state.activeView === "drill" && this.state.drillSessionActive;
    const commLookupButton = (
      <button type="button" className="icon_button comm_lookup_trigger" aria-label="Look up comms" title="Look up comms"
        aria-haspopup="dialog" onClick={() => this.setState({ showCommLookup: true })}>
        <svg viewBox="1.5 1.5 21 21" aria-hidden="true" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m15.5 15.5 5 5" />
        </svg>
      </button>
    );
    const cubeConnected = Boolean(this.state.cube || this.state.gan);
    const connectCube = () => this.connectGanCubeDirect();
    const saveNotice = (this.historyOpenFailed && this.saveTimers.practice && this.state.practiceStorageNotice)
      || this.state.sessionStorageNotice || this.state.practiceStorageNotice || this.state.libraryStorageNotice;
    const scanAllDevices = this.state.cubeScanAvailable ? () => this.connectGanCubeDirect(true) : undefined;
    const accuracyText = this.state.averages.success || "--";
    const ao5Text = this.formatSummaryValue(this.state.averages.ao5);
    const sessions = [...this.state.sessions].sort(
      (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
    );
    const activeSession = this.getActiveSessionFromList(sessions, this.state.activeSessionId);
    const activeSessionSummary = this.getSessionSummary(activeSession);
    const algLibraryCounts = Array.isArray(this.state.algLibrarySummary.counts)
      ? this.state.algLibrarySummary.counts
      : [];
    const algLibraryRecentEntries = Array.isArray(this.state.algLibrarySummary.recentEntries)
      ? this.state.algLibrarySummary.recentEntries
      : [];
    const algLibraryMemoCounts = Array.isArray(this.state.algLibrarySummary.memoCounts)
      ? this.state.algLibrarySummary.memoCounts
      : [];
    const algLibraryEntries = Array.isArray(this.state.algLibraryEntries) ? this.state.algLibraryEntries : [];
    const algLibraryTotal = algLibraryCounts.reduce(
      (total, entry) => total + (Number(entry.count) || 0),
      0
    );
    const algLibrarySelectedEntry =
      algLibraryEntries.find((entry) => entry.id === this.state.algLibrarySelectedEntryId) || null;
    const algLibraryPieceOptions = [
      { value: "all", label: "All" },
      { value: "edge", label: "Edge" },
      { value: "corner", label: "Corner" },
      { value: "twist", label: "Twist" },
      { value: "flip", label: "Flip" },
      { value: "parity", label: "Parity" },
    ];
    const algLibraryTabs = [
      { value: "search", label: "Explore", icon: "explore" },
      { value: "recents", label: "Recents", icon: "recents" },
      { value: "stats", label: "Stats", icon: "stats" },
      { value: "manage", label: "Manage", icon: "manage" },
    ];
    const { recent: recentSolves, chartTimes, dnfCount, completedCount, best: bestSingle } =
      historyView(this.state.solves_stats);
    const algLibraryGroups = Array.from(
      new Set(
        (Array.isArray(this.state.algLibraryAllEntries) ? this.state.algLibraryAllEntries : [])
          .map((entry) => String(entry.category || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    const latestSolve = recentSolves[0] || null;
    const allPracticeSolves = Array.isArray(this.state.practiceSolves) ? this.state.practiceSolves : [];
    const practiceScope = this.state.activeView === "practice" && this.state.practiceTab === "stats"
      ? this.state.practiceScope || "all" : "all";
    const {
      solves: practiceSolves, recent: recentPracticeSolves, stats: practiceStats, best: practiceBestSingle,
      completedCount: practiceCompletedCount, dnfCount: practiceDnfCount, chartTimes: practiceChartTimes,
      edges: practiceEdgesCount, corners: practiceCornersCount,
    } = historyView(allPracticeSolves, practiceScope);
    const latestPracticeSolve = recentPracticeSolves[0] || null;
    const practiceMemoText = latestPracticeSolve ? this.convert_sec_to_format(latestPracticeSolve.memo_time) : "--";
    const practiceExecText = latestPracticeSolve ? this.convert_sec_to_format(latestPracticeSolve.exe_time) : "--";
    const practiceCountLabel = `${practiceSolves.length} ${practiceSolves.length === 1 ? "attempt" : "attempts"}`;
    const practiceAo5Text = this.formatSummaryValue(practiceStats.ao5, "--");
    const practiceMeanText = this.formatSummaryValue(practiceStats.aoAll, "--");
    const practiceMemoAvgText = this.formatSummaryValue(practiceStats.memo, "--");
    const practiceExecAvgText = this.formatSummaryValue(practiceStats.exe, "--");
    const practiceBestText = practiceBestSingle === null ? "--" : this.convert_sec_to_format(practiceBestSingle);
    const practiceAccuracyText = practiceSolves.length ? `${practiceCompletedCount}/${practiceSolves.length}` : "--";
    const memoText = latestSolve ? this.convert_sec_to_format(latestSolve.memo_time) : "--";
    const execText = latestSolve ? this.convert_sec_to_format(latestSolve.exe_time) : "--";
    const recentCommHistory = this.state.activeView === "alg-library" && this.state.algLibraryTab === "stats"
      ? this.getRecentCommHistory(this.state.solves_stats, 8) : [];
    const algLibraryMatchCounts = this.state.algLibraryRecentMatches.reduce(
      (totals, entry) => ({
        ...totals,
        [entry.status]: (totals[entry.status] || 0) + 1,
      }),
      { match: 0, review: 0, missing: 0 }
    );
    const memoAuditFilteredRows = this.buildMemoAuditRows(
      this.state.memoAuditEntries,
      this.state.memoAuditSearch
    );
    const memoAuditMismatchCount = memoAuditFilteredRows.filter((row) => row.isMismatch).length;
    const memoAuditRows = this.state.memoAuditMismatchesOnly
      ? memoAuditFilteredRows.filter((row) => row.isMismatch)
      : memoAuditFilteredRows;
    const sessionCount = recentSolves.length;
    const solveCountLabel = `${sessionCount} ${sessionCount === 1 ? "solve" : "solves"}`;
    const troubleSolves = (this.state.activeView === "study" ? recentSolves : [])
      .filter(({ time_solve }) => readMeasurement(time_solve) > 0)
      .sort((a, b) => Number(b.time_solve) - Number(a.time_solve))
      .slice(0, 3);
    const buildChartPath = (times) =>
      times.length > 1
        ? (() => {
            const min = Math.min(...times);
            const max = Math.max(...times);
            const spread = Math.max(max - min, 0.01);
            return times
              .map((value, index) => {
                const x = (index / (times.length - 1)) * 100;
                const y = 100 - ((value - min) / spread) * 72 - 14;
                return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
              })
              .join(" ");
          })()
        : "";
    const chartPath = buildChartPath(chartTimes);
    const practiceChartPath = buildChartPath(practiceChartTimes);
    const viewTitles = {
      solve: "Solve", practice: "Practise", drill: "Drill", study: "Study",
      "alg-library": "Alg Library", history: "History", stats: "Stats", sessions: "Sessions",
    };
    const viewTitle = viewTitles[this.state.activeView] || viewTitles.solve;
    const selectedSolveDetailsPool =
      this.state.selectedSolveDetails && this.state.selectedSolveDetails.practice_type
        ? allPracticeSolves
        : activeSession && Array.isArray(activeSession.solves)
          ? activeSession.solves
          : [];
    const selectedSolveDetailsData = this.getSolveDetailsViewData(
      this.state.selectedSolveDetails,
      selectedSolveDetailsPool
    );
    const selectedComm = this.state.selectedSolveCommCard && selectedSolveDetailsData?.reconstructionRows.find(
      (row) => row.sourceIndex === this.state.selectedSolveCommCard.sourceIndex
    );
    const selectedSolveCommLookup = this.getSolveDetailsCommLookup(selectedComm);
    const selectedSolveCommEntry = this.getSolveDetailsLibraryEntry(selectedComm);
    const selectedSolveCommCardData = selectedComm && selectedSolveCommLookup
      ? {
          label: selectedSolveCommLookup.label,
          pieceType: selectedSolveCommLookup.pieceType,
          category: selectedSolveCommEntry ? this.formatAlgLibraryCategory(selectedSolveCommEntry.category) : "",
          memoWord: selectedSolveCommEntry ? selectedSolveCommEntry.memo_word || "" : "",
          description: selectedSolveCommEntry
            ? selectedSolveCommEntry.description || "No description saved yet"
            : "No library entry saved for this comm.",
          preferredAlg: selectedComm.wideMatch?.preferred
            ? selectedComm.displayAlg
            : selectedSolveCommEntry
              ? this.formatAlgLibraryAlg(selectedSolveCommEntry.alg || "", selectedSolveCommEntry.piece_type) || "--"
              : "--",
          usedAlg: selectedComm.displayAlg || "--",
          status: selectedComm.libraryStatus,
          timing: this.formatCommTimingPair(selectedComm) || "--",
        }
      : null;
    const selectedSolveMemoData = selectedSolveDetailsData
      ? this.getSolveDetailsMemoLines(selectedSolveDetailsData)
      : null;
    const lastSolvePanelData = this.getLastSolvePanelData(latestSolve);
    const lastPracticePanelData = this.getLastSolvePanelData(latestPracticeSolve);
    const timerDisplayMs = this.getTimerDisplayMs(
      this.state.activeView === "practice" ? latestPracticeSolve : latestSolve
    );
    let mainView;

    if (this.state.activeView === "drill") {
      const drillOptions = this.getDrillPieceTypeOptions();
      const reviewMode = this.state.drillMode === "alg-review";
      const activeDrillPromptEntry = this.getActiveDrillPromptEntry();
      const activeDrillPrompt = reviewMode
        ? this.buildAlgReviewPromptText(activeDrillPromptEntry)
        : this.buildDrillPromptText(activeDrillPromptEntry);
      const activeReviewEntry = this.state.drillExecutingEntry || activeDrillPromptEntry;
      const currentDrillMoves = Array.isArray(this.state.drillCurrentMoves) ? this.state.drillCurrentMoves.join(" ") : "";
      const nextPrompt = this.buildDrillPromptText(this.state.drillNextEntry);
      const algReviewGroups = Array.isArray(this.state.algReviewGroups) ? this.state.algReviewGroups : [];
      const algReviewRecords = Array.isArray(this.state.algReviewAttemptRecords)
        ? this.state.algReviewAttemptRecords.filter((record) => record && record.mode !== "trace") : [];
      const algReviewRetries = algReviewRecords.reduce((total, record) => total + (Number(record.retries) || 0), 0);
      const algReviewProgress = this.state.algReviewProgress || this.parseJsonStorage("algReviewProgress", null);
      const drillTab = this.state.drillTab || "setup";
      const drillFlowPieceType = this.getDrillFlowPieceType();
      const drillFlowGroups = Array.isArray(this.state.drillFlowGroups) ? this.state.drillFlowGroups : [];
      const drillStatsTypeOptions = this.getDrillStatsTypeOptions();
      const setupGroups = reviewMode ? algReviewGroups : drillFlowGroups;
      const setupPieceType = reviewMode ? this.state.algReviewPieceType : drillFlowPieceType;
      const setupCategory = reviewMode ? this.state.algReviewGroup : this.state.drillFlowGroup;
      const setupEntries = reviewMode ? this.state.algReviewEntries : this.state.drillFlowEntries;
      const setupMode = !this.state.drillSessionActive && drillTab === "setup" ? this.state.drillMode : null;
      const targetGroups = isAlgorithmDrill(setupMode) ? getDrillTargetGroups(setupPieceType, this.state.parse_settings) : [];
      const targetSelection = this.getDrillTargetSelection(setupPieceType, targetGroups);
      const caseCount = isAlgorithmDrill(setupMode) && setupEntries
        ? this.filterDrillSetupEntries(setupEntries, setupPieceType, setupCategory, targetGroups).length : null;
      const recentDrillRecords = this.getRecentDrillAttemptRecords(30);
      const drillStatsEntryMap = new Map();
      [
        ...(Array.isArray(this.state.drillStatsEntries) ? this.state.drillStatsEntries : []),
        ...(Array.isArray(this.state.algLibraryAllEntries) ? this.state.algLibraryAllEntries : []),
        ...(Array.isArray(this.state.algReviewEntries) ? this.state.algReviewEntries : []),
        ...(Array.isArray(this.state.drillFlowEntries) ? this.state.drillFlowEntries : []),
      ].forEach((entry) => {
        if (entry) {
          drillStatsEntryMap.set(this.getAlgReviewEntryKey(entry), entry);
        }
      });
      const drillStatsRecords = drillStatsEntryMap.size ? [...drillStatsEntryMap.values()] : algReviewRecords;
      const filteredDrillStatsRecords = this.filterDrillStatsRecordsByType(
        drillStatsRecords,
        this.state.drillStatsPieceType
      );
      const drillLastSeenCounts = drillTab === "stats" && this.getDrillLastSeenBucketCounts(filteredDrillStatsRecords);
      const drillRustiestRecords = this.getDrillRustiestRecords(filteredDrillStatsRecords, 5);
      const lastReviewEntry = reviewMode ? this.state.drillLastCommEntry : null;
      const lastReviewMoves = reviewMode && Array.isArray(this.state.drillLastCommMoves)
        ? this.state.drillLastCommMoves
        : [];
      const lastReviewLibraryAlg = this.getAlgReviewTargetAlgText(lastReviewEntry);
      const lastReviewComparison = lastReviewEntry
        ? this.compareAlgReviewMoveSequences(lastReviewLibraryAlg, lastReviewMoves)
        : null;
      const lastReviewMatchedLibrary = Boolean(lastReviewComparison && lastReviewComparison.matches);
      const lastReviewPerformedAlg = lastReviewMoves.length ? lastReviewMoves.join(" ") : "--";
      const lastReviewPieceLabel = lastReviewEntry && lastReviewEntry.piece_type
        ? `${lastReviewEntry.piece_type.charAt(0).toUpperCase()}${lastReviewEntry.piece_type.slice(1)}`
        : "";
      const lastReviewCategoryLabel = lastReviewEntry
        ? this.formatAlgLibraryCategory(lastReviewEntry.category || "Unsorted")
        : "";
      const lastReviewMetaLabel = [lastReviewPieceLabel, lastReviewCategoryLabel].filter(Boolean).join(" | ");
      const activeEditorEntry = this.state.algReviewEditorEntry;
      const editorDraft = this.state.algReviewEditorDraft;
      mainView = (
        <section className={`drill_screen view_panel ${this.state.drillSessionActive ? "drill_screen_active" : ""} ${reviewMode ? "drill_screen_review_mode" : ""}`}>
          {this.state.drillSessionActive ? (
            <React.Fragment>
              <div className="drill_top_actions">
                {commLookupButton}
                <button type="button" className="drill_close_button" onClick={this.endDrillSession} aria-label="End drill">
                  ×
                </button>
              </div>
              <article className="drill_prompt_card drill_prompt_card_active">
                <div className="drill_prompt_eyebrow">
                  {reviewMode ? "Alg Review" : this.getActiveDrillPromptLabel()}
                </div>
                <div className="drill_prompt_word">
                  {activeDrillPromptEntry
                    ? activeDrillPrompt
                    : this.state.drillExecutingEntry
                      ? "Finish"
                      : "Done"}
                </div>
                {reviewMode && this.state.algReviewPeekVisible && activeReviewEntry ? (
                  <div className="drill_peek_panel">
                    <div>{activeReviewEntry.case_code || "--"}</div>
                    <span>{activeReviewEntry.description || "No comm notation saved"}</span>
                    <span>{this.getAlgReviewTargetAlgText(activeReviewEntry) || "No alg saved"}</span>
                  </div>
                ) : null}
                <div className="drill_prompt_hint">
                  {this.state.drillStatusMessage || "Turn to start"}
                  {!reviewMode && this.state.drillNextEntry ? ` | Up next: ${nextPrompt}` : ""}
                </div>
              </article>
              <div className="drill_fullscreen_stats">
                <span>{this.state.drillCompletedCount} done</span>
                <span>{this.state.drillSkippedCount} skipped</span>
                <span>{reviewMode ? `${algReviewRetries} retries` : `${this.state.drillReviewEntries.length} review`}</span>
              </div>
              {reviewMode ? (
                <div
                  className={`drill_last_comm_panel ${
                    lastReviewEntry
                      ? lastReviewMatchedLibrary
                        ? "drill_last_comm_panel_match"
                        : "drill_last_comm_panel_mismatch"
                      : "drill_last_comm_panel_empty"
                  }`}
                >
                  {lastReviewEntry ? (
                    <React.Fragment>
                      <div className="drill_last_comm_details">
                        <div className="drill_last_comm_pair">
                          <strong>{lastReviewEntry.case_code || "--"}</strong>
                          <span>{lastReviewMetaLabel}</span>
                        </div>
                        <div className="drill_last_comm_memo">
                          <strong>{lastReviewEntry.memo_word || "--"}</strong>
                          <span>{lastReviewEntry.description || "No comm notation saved"}</span>
                        </div>
                        <div className="drill_last_comm_alg_compare">
                          <button
                            type="button"
                            className="drill_last_comm_promote"
                            aria-label="Use performed alg as library alg"
                            onClick={this.promoteLastAlgReviewAttemptToLibrary}
                            disabled={
                              this.state.algReviewPromotingAlg ||
                              !lastReviewEntry ||
                              !lastReviewMoves.length ||
                              lastReviewPerformedAlg === "--"
                            }
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M7 7h10" />
                              <path d="m14 4 3 3-3 3" />
                              <path d="M17 17H7" />
                              <path d="m10 14-3 3 3 3" />
                            </svg>
                          </button>
                          <div className="drill_last_comm_alg_stack">
                            <span>Library Alg</span>
                            <code>{lastReviewLibraryAlg || "No alg saved"}</code>
                            <code>{lastReviewPerformedAlg}</code>
                            <span>You Did</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="drill_last_comm_edit"
                        aria-label="Edit last comm"
                        onClick={() => this.openAlgReviewEditor(lastReviewEntry)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                      </button>
                    </React.Fragment>
                  ) : (
                    <span>No previous comm</span>
                  )}
                </div>
              ) : (
                <div className="drill_review_strip">
                  {this.state.drillReviewEntries.length
                    ? this.state.drillReviewEntries
                        .map((entry) => `${entry.case_code}${entry.misses > 1 ? ` x${entry.misses}` : ""}`)
                        .join(", ")
                    : "No missed algs"}
                </div>
              )}
              {reviewMode ? (
                <div className="drill_current_moves_bar">
                  <span>Current moves</span>
                  <strong>{currentDrillMoves || "..."}</strong>
                </div>
              ) : null}
              <div className={`drill_prompt_actions ${reviewMode ? "drill_prompt_actions_review" : "drill_prompt_actions_active"}`}>
                {reviewMode ? (
                  <React.Fragment>
                    <button
                      type="button"
                      className="drill_action_button drill_action_button_secondary"
                      onClick={this.backAlgReviewEntry}
                      disabled={(this.state.drillCurrentIndex || 0) <= 0}
                    >
                      Back
                    </button>
                    <button type="button" className="drill_action_button drill_action_button_secondary" onClick={this.retryDrillEntry}>
                      Retry
                    </button>
                    <button type="button" className="drill_action_button drill_action_button_secondary" onClick={this.toggleAlgReviewPeek}>
                      Peek
                    </button>
                    <button
                      type="button"
                      className="drill_action_button drill_action_button_secondary"
                      onClick={() => this.openAlgReviewEditor(activeReviewEntry)}
                      disabled={!activeReviewEntry}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="drill_action_button drill_action_button_secondary"
                      onClick={() => this.advanceDrillSession({ skipped: true })}
                    >
                      Skip
                    </button>
                    <button type="button" className="drill_action_button drill_action_button_secondary"
                      onClick={this.state.focusedReview ? this.endDrillSession : this.pauseDrillSession}>
                      {this.state.focusedReview ? "Finish" : "Pause"}
                    </button>
                  </React.Fragment>
                ) : (
                  <React.Fragment>
                    <button
                      type="button"
                      className="drill_action_button drill_action_button_secondary"
                      onClick={() => this.advanceDrillSession({ skipped: true })}
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      className="drill_action_button drill_action_button_secondary"
                      onClick={() => this.advanceDrillSession({ missed: true })}
                    >
                      Missed
                    </button>
                  </React.Fragment>
                )}
              </div>
            </React.Fragment>
          ) : (
            <React.Fragment>
              {setupMode && (
                <div className="drill_type_picker">
                  <div className="drill_setup_modes" role="group" aria-label="Drill type">
                    {DRILL_TYPES.map(([mode, label]) => (
                      <button key={mode} type="button" aria-pressed={setupMode === mode} onClick={() => this.setDrillMode(mode)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {setupMode === "trace" ? (
                <TracePractice settings={this.state.parse_settings} onReads={this.recordTraceReads}
                  focus={this.state.focusedTrace} onClearFocus={() => this.setState({ focusedTrace: null })} />
              ) : setupMode === "memo" ? (
                <MemoPractice
                  key={this.state.memoDrillRevision}
                  focus={this.state.focusedMemo}
                  onClearFocus={() => this.setState({ focusedMemo: null })}
                  settings={this.state.parse_settings}
                  loadEntries={this.loadAllLibraryEntries}
                  onSaveWord={this.saveMemoDrillWord}
                  onReviewsSaved={this.homeDataChanged}
                  onOpenAudit={this.openMemoAudit}
                  auditOpen={this.state.memoAuditOpen}
                />
              ) : setupMode ? (
                <div className="drill_setup_panel">
                  <div className="drill_setup_grid">
                    <label className="drill_select_label">
                      Alg Type
                      <select
                        className="drill_select"
                        value={reviewMode ? this.state.algReviewPieceType : drillFlowPieceType}
                        onChange={(event) =>
                          reviewMode
                            ? this.setAlgReviewPieceType(event.target.value)
                            : this.setDrillFlowPieceType(event.target.value)
                        }
                      >
                        {drillOptions.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="drill_select_label">
                      Subset
                      <select
                        className="drill_select"
                        value={reviewMode ? this.state.algReviewGroup : this.state.drillFlowGroup}
                        onChange={(event) =>
                          reviewMode
                            ? this.setState({ algReviewGroup: event.target.value })
                            : this.setState({ drillFlowGroup: event.target.value })
                        }
                      >
                        <option value="all">All</option>
                        {setupGroups.map((group) => (
                          <option key={group} value={group}>{group}</option>
                        ))}
                      </select>
                    </label>
                    {targetGroups.length > 0 && (
                      <DrillTargets
                        key={setupPieceType}
                        groups={targetGroups}
                        selectedStickers={targetSelection.selectedStickers}
                        includeInverses={targetSelection.includeInverses}
                        onChange={(selection) => this.setDrillTargets(setupPieceType, selection)}
                        caseCount={caseCount}
                      />
                    )}
                  </div>
                  <label className="drill_select_label drill_last_seen_filter">
                    Last seen more than
                    <span className="drill_number_suffix">
                      <input
                        type="number"
                        className="drill_select drill_number_input"
                        min="0"
                        step="1"
                        value={this.state.drillLastSeenMinimumDays}
                        onChange={(event) =>
                          this.setState({
                            drillLastSeenMinimumDays: Math.max(0, Number(event.target.value) || 0),
                          })
                        }
                      />
                      <span>days ago</span>
                    </span>
                  </label>
                  {!reviewMode && (
                    <div className="drill_prompt_mode_panel">
                      <span className="drill_filter_label">Prompt mode</span>
                      <div className="drill_mode_toggle" role="group" aria-label="Prompt mode">
                        <button
                          type="button"
                          aria-pressed={this.state.drillDisplayMode === "current"}
                          className={`drill_chip ${this.state.drillDisplayMode === "current" ? "drill_chip_active" : ""}`}
                          onClick={() => this.setState({ drillDisplayMode: "current" })}
                        >
                          Current
                        </button>
                        <button
                          type="button"
                          aria-pressed={this.state.drillDisplayMode === "next"}
                          className={`drill_chip ${this.state.drillDisplayMode === "next" ? "drill_chip_active" : ""}`}
                          onClick={() => this.setState({ drillDisplayMode: "next" })}
                        >
                          Think Ahead
                        </button>
                      </div>
                    </div>
                  )}
                  {!this.state.drillLoading && (this.state.drillStatusMessage === "Could not load drill algs" ||
                    (reviewMode && this.state.drillStatusMessage === PAUSED_CASES_MISSING)) ? (
                    <p className="drill_setup_status" role="status">{this.state.drillStatusMessage}</p>
                  ) : null}
                  <div className="drill_setup_actions">
                    <button type="button" className="drill_action_button drill_start_button" onClick={this.startDrillSession} disabled={this.state.drillLoading || caseCount === 0}>
                      {this.state.drillLoading ? "Loading..." : reviewMode ? "Start Alg Review" : "Start Flow"}
                      {!this.state.drillLoading && caseCount !== null && ` · ${caseCount} ${caseCount === 1 ? "case" : "cases"}`}
                    </button>
                    {reviewMode && algReviewProgress ? (
                      <button type="button" className="drill_action_button drill_action_button_secondary" disabled={this.state.drillLoading} onClick={this.resumeAlgReviewProgress}>
                        Resume
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : drillTab === "recents" ? (
                <div className="drill_page_panel">
                  <div className="drill_page_header">
                    <div className="chart_card_title">Recents</div>
                    {recentDrillRecords.length > 0 && <div className="section_meta">{recentDrillRecords.length} attempts</div>}
                  </div>
                  <div className="drill_recent_list">
                    {recentDrillRecords.length ? (
                      recentDrillRecords.map((record) => {
                        if (record.mode === "trace") {
                          return (
                            <article className="practice_pick" key={record.id}>
                              <div>
                                <strong>Trace · {record.sticker} · {record.caseCode}</strong>
                                <span>{record.skipped ? "Skipped" : record.revealed ? "Revealed" :
                                  record.matched ? "First try" : "Corrected"} · {formatSydneyDateTime(record.completedAt)}</span>
                              </div>
                              <div className="practice_pick_actions">
                                <button type="button" onClick={() => this.startFocusedPractice([record], "trace")}>Identify</button>
                              </div>
                            </article>
                          );
                        }
                        const statusLabel = this.formatDrillAttemptStatus(record);
                        const statusKey = record.skipped ? "skipped" : record.matched ? "matched" : "review";
                        const pieceType = record.pieceType || record.piece_type || "";
                        const caseCode = record.caseCode || record.case_code || "--";
                        const memoWord = record.memoWord || record.memo_word || "--";
                        const libraryAlg = this.formatAlgLibraryAlg(record.libraryAlg || record.alg || "", pieceType) || "--";
                        const performedAlg = this.formatAlgLibraryAlg(record.performedAlg || "", pieceType) || "--";
                        const category = record.category || "Unsorted";

                        return this.renderRecentCommCard({
                          cardKey: record.id || `${caseCode}-${record.completedAt}`,
                          className: "drill_recent_card",
                          caseCode,
                          pieceType,
                          category,
                          memoWord,
                          description: record.description || "No comm notation saved",
                          libraryAlg,
                          performedAlg,
                          statusLabel,
                          statusKey,
                          footerLabel: formatSydneyDateTime(record.completedAt),
                        });
                      })
                    ) : (
                      <div className="empty_state_card">
                        <div className="placeholder_text">No drill attempts.</div>
                      </div>
                    )}
                  </div>
                </div>
              ) : drillTab === "stats" ? (
                <div className="drill_page_panel">
                  <div className="drill_page_header">
                    <div className="chart_card_title">Stats</div>
                    <div className="section_meta">
                      {this.state.drillStatsLoading ? "Loading…" : drillLastSeenCounts.total ? `${drillLastSeenCounts.total} algs` : ""}
                    </div>
                  </div>
                  <label className="drill_select_label drill_stats_type_filter">
                    Alg Type
                    <select
                      className="drill_select"
                      value={this.state.drillStatsPieceType || "all"}
                      onChange={(event) => this.setState({ drillStatsPieceType: event.target.value })}
                    >
                      {drillStatsTypeOptions.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  {drillLastSeenCounts.total ? (
                    <React.Fragment>
                      <article className="drill_stats_card">
                        <div className="drill_stats_card_title">Last Seen</div>
                        <div className="drill_last_seen_counts">
                          <div className="drill_last_seen_count">
                            <span>Today</span>
                            <strong>{drillLastSeenCounts.today}</strong>
                          </div>
                          <div className="drill_last_seen_count">
                            <span>This Week</span>
                            <strong>{drillLastSeenCounts.thisWeek}</strong>
                          </div>
                          <div className="drill_last_seen_count">
                            <span>&gt; 1 Week</span>
                            <strong>{drillLastSeenCounts.overWeek}</strong>
                          </div>
                          <div className="drill_last_seen_count">
                            <span>&gt; 1 Month</span>
                            <strong>{drillLastSeenCounts.overMonth}</strong>
                          </div>
                        </div>
                      </article>
                      <div className="drill_rusty_list">
                        {drillRustiestRecords.map((record) => {
                          const caseCode = record.caseCode || record.case_code || "--";
                          const memoWord = record.memoWord || record.memo_word || "--";
                          const pieceType = record.pieceType || record.piece_type || "";

                          return (
                            <article key={record.id || `${pieceType}-${caseCode}`} className="drill_rusty_row">
                              <strong>{caseCode}</strong>
                              <span>{memoWord}</span>
                              <em>{this.formatDrillLastSeenAge(record.lastSeenAgeDays)}</em>
                            </article>
                          );
                        })}
                      </div>
                    </React.Fragment>
                  ) : this.state.drillStatsLoading ? null : (
                    <div className="empty_state_card">
                      <div className="placeholder_text">
                        {drillStatsRecords.length
                          ? "No algs found for this type."
                          : "No library data."}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </React.Fragment>
          )}
          {editorDraft && activeEditorEntry ? (
            <div className="alg_review_editor_overlay">
              <div className="alg_review_editor_card">
                <div className="drill_card_title">Edit {activeEditorEntry.case_code}</div>
                <div className="solve_comm_editor_pair">
                  <input
                    type="text"
                    className="settings_input alg_library_inline_input"
                    placeholder="Category"
                    value={editorDraft.category || ""}
                    onChange={(event) => this.updateAlgReviewEditorDraftField("category", event.target.value)}
                  />
                  <input
                    type="text"
                    className="settings_input alg_library_inline_input"
                    placeholder="Memo"
                    value={editorDraft.memoWord || ""}
                    onChange={(event) => this.updateAlgReviewEditorDraftField("memoWord", event.target.value)}
                  />
                </div>
                <textarea
                  className="settings_textarea alg_library_inline_textarea"
                  placeholder="Description"
                  value={editorDraft.description || ""}
                  onChange={(event) => this.updateAlgReviewEditorDraftField("description", event.target.value)}
                />
                <textarea
                  className="settings_textarea alg_library_inline_textarea"
                  placeholder="Alg"
                  value={editorDraft.alg || ""}
                  onChange={(event) => this.updateAlgReviewEditorDraftField("alg", event.target.value)}
                />
                {this.renderAlternateAlgsEditor({
                  draft: editorDraft || {},
                  pieceType: activeEditorEntry.piece_type,
                  onChange: (alternateAlgs) => this.updateAlgReviewEditorDraftField("alternateAlgs", alternateAlgs),
                  onSelect: this.selectAlgReviewAlternateAlg,
                })}
                <textarea
                  className="settings_textarea alg_library_inline_textarea"
                  placeholder="Notes"
                  value={editorDraft.notes || ""}
                  onChange={(event) => this.updateAlgReviewEditorDraftField("notes", event.target.value)}
                />
                {this.state.algReviewSaveFailed && <span role="alert">Couldn’t save. Your edit is still here.</span>}
                <div className="alg_review_editor_actions">
                  <button type="button" className="drill_action_button drill_action_button_secondary" onClick={this.closeAlgReviewEditor}>
                    Cancel
                  </button>
                  <button type="button" className="drill_action_button" onClick={this.saveAlgReviewEditor} disabled={this.state.algReviewEditorSaving}>
                    {this.state.algReviewEditorSaving ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      );
    } else if (this.state.activeView === "study") {
      mainView = (
        <section className="study_screen view_panel">
          <div className="study_tabs">
            <button type="button" className="study_tab study_tab_active">
              Analytics
            </button>
            <button type="button" className="study_tab">Trouble Algs</button>
            <button type="button" className="study_tab">Library</button>
          </div>
          <div className="study_chart_card">
            <div className="chart_card_header">
              <div>
                <div className="chart_card_title">Execution Performance</div>
                <div className="study_stat_caption">Avg. execution time</div>
              </div>
              <div className="study_hero_stat">{this.formatSummaryValue(this.state.averages.exe)}</div>
            </div>
            {chartPath ? (
              <div className="chart_canvas">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path className="chart_grid" d="M 0 20 L 100 20 M 0 50 L 100 50 M 0 80 L 100 80" />
                  <path className="chart_area" d={`${chartPath} L 100 100 L 0 100 Z`} />
                  <path className="chart_line" d={chartPath} />
                </svg>
              </div>
            ) : (
              <div className="empty_chart_state">Two successful solves needed.</div>
            )}
          </div>
          <div className="study_section_header">
            <div className="chart_card_title">Trouble Algorithms</div>
            <div className="section_meta">From recent solves</div>
          </div>
          <div className="study_problem_list">
            {troubleSolves.length ? (
              troubleSolves.map((solve, index) => (
                <article key={solve.date || index} className="study_problem_card">
                  <div>
                    <div className="study_problem_title">Case #{sessionCount - index}</div>
                    <div className="study_problem_text">{solve.txt_solve ? solve.txt_solve.split("\n")[0] : "Slow recognition pattern"}</div>
                  </div>
                  <div className="study_problem_side">
                    <strong>{this.convert_sec_to_format(solve.time_solve)}</strong>
                    <span>{formatSydneyDateTime(solve.date)}</span>
                  </div>
                </article>
              ))
            ) : (
              <div className="empty_state_card">
                <div className="placeholder_text">No timed solves.</div>
              </div>
            )}
          </div>
          <div className="study_section_header">
            <div className="chart_card_title">Personal Library</div>
            <div className="section_meta">{algLibraryTotal} saved comms</div>
          </div>
          <div className="study_library_grid">
            <article className="study_library_card">
              <div className="study_library_action_row">
                <button
                  type="button"
                  className="study_library_button"
                  onClick={() => this.setState({ activeView: "alg-library" })}
                >
                  Open Alg Library
                </button>
              </div>
              {this.state.algLibraryNotice ? (
                <div className="study_library_notice">{this.state.algLibraryNotice}</div>
              ) : null}
            </article>
            <article className="study_library_card">
              <div className="study_library_title">Recent Library Entries</div>
              <div className="study_library_text">
                {algLibraryCounts.length
                  ? algLibraryCounts
                      .map((entry) => `${entry.piece_type}: ${entry.count}`)
                      .join(" | ")
                  : "No library entries."}
              </div>
              {algLibraryRecentEntries.length ? (
                <div className="study_library_entry_list">
                  {algLibraryRecentEntries.map((entry) => (
                    <div key={entry.id} className="study_library_entry">
                      <div className="study_library_entry_header">
                        <strong>{entry.case_code}</strong>
                        <span>{entry.piece_type}</span>
                      </div>
                      <div className="study_library_entry_alg">{entry.description}</div>
                      {entry.memo_word ? <div className="study_library_entry_alg">Memo: {entry.memo_word}</div> : null}
                      {entry.alg ? <div className="study_library_entry_alg">{entry.alg}</div> : null}
                      {entry.category ? (
                        <div className="study_library_entry_alg">Category: {this.formatAlgLibraryCategory(entry.category)}</div>
                      ) : null}
                      {entry.notes ? <div className="study_library_entry_alg">Notes: {entry.notes}</div> : null}
                      {entry.last_seen_at ? (
                        <div className="study_library_entry_alg">Last seen: {formatSydneyDateTime(entry.last_seen_at)}</div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </article>
          </div>
        </section>
      );
    } else if (this.state.activeView === "alg-library") {
      mainView = (
        <section className="study_screen view_panel alg_library_screen">
          {this.state.algLibraryTab === "stats" ? (
          <div className="stats_breakdown_grid">
            <div className="breakdown_card">
              <span>Total Saved</span>
              <strong>{algLibraryTotal || "--"}</strong>
            </div>
            <div className="breakdown_card">
              <span>Recent Matches</span>
              <strong>
                {algLibraryMatchCounts.match}
              </strong>
            </div>
            <div className="breakdown_card">
              <span>Needs Review</span>
              <strong>
                {algLibraryMatchCounts.review}
              </strong>
            </div>
            <div className="breakdown_card">
              <span>Missing Cases</span>
              <strong>
                {algLibraryMatchCounts.missing}
              </strong>
            </div>
            <div className="breakdown_card">
              <span>Corner Memos</span>
              <strong>
                {(algLibraryMemoCounts.find((entry) => entry.piece_type === "corner") || {}).count || "--"}
              </strong>
            </div>
            <div className="breakdown_card">
              <span>Edge Memos</span>
              <strong>
                {(algLibraryMemoCounts.find((entry) => entry.piece_type === "edge") || {}).count || "--"}
              </strong>
            </div>
          </div>
          ) : null}
          {this.state.algLibraryTab === "manage" ? (
            <div className="library_management">
              <button type="button" className="management_row" onClick={this.exportAlgLibrary}>
                <span>
                  <strong>Export workbook</strong>
                  <small>Excel · All five case types</small>
                </span>
                <span className="management_action">Export</span>
              </button>
              <button
                type="button"
                className="management_row"
                onClick={this.openMemoAudit}
                disabled={this.state.memoAuditLoading}
              >
                <span>
                  <strong>Memo audit</strong>
                  <small>
                    {this.state.memoAuditEntries.length
                      ? `${memoAuditRows.length} rows · ${memoAuditMismatchCount} mismatches`
                      : "Compare edge and corner memo words."}
                  </small>
                </span>
                <span className="management_action">{this.state.memoAuditLoading ? "Opening…" : "Open"}</span>
              </button>
              {this.state.memoAuditNotice ? (
                <div className="study_library_notice" role="status">{this.state.memoAuditNotice}</div>
              ) : null}
              <details className="library_updates">
                <summary>
                  <span>Updated entries</span>
                  <small>{algLibraryRecentEntries.length} recent</small>
                </summary>
                <p>
                  {algLibraryTotal} total comms
                  {algLibraryCounts.map((entry) => ` · ${entry.count} ${entry.piece_type}`)}
                </p>
                {algLibraryRecentEntries.map((entry) => (
                  <div key={entry.id} className="study_library_entry">
                    <div className="study_library_entry_header">
                      <strong>{entry.case_code}</strong>
                      <span>{entry.piece_type}</span>
                    </div>
                    <div className="study_library_entry_alg">
                      {entry.memo_word || "—"}{entry.category ? ` · ${this.formatAlgLibraryCategory(entry.category)}` : ""}
                    </div>
                    {entry.description ? <div className="study_library_entry_alg">{entry.description}</div> : null}
                    {entry.last_seen_at ? (
                      <div className="study_library_entry_alg">Last seen {formatSydneyDateTime(entry.last_seen_at)}</div>
                    ) : null}
                  </div>
                ))}
              </details>
              <button
                type="button"
                className="management_row management_reset"
                onClick={this.resetBundledAlgLibrary}
                disabled={this.state.homePinned || this.state.algLibraryImporting}
              >
                <span>
                  <strong>{this.state.homePinned ? "Phone library protected" : "Restore default library"}</strong>
                  {!this.state.homePinned && <small>Replaces your saved algorithms and edits on this device.</small>}
                </span>
                {!this.state.homePinned && <span className="management_action">{this.state.algLibraryImporting ? "Resetting…" : "Reset"}</span>}
              </button>
              {this.state.algLibraryNotice ? (
                <div className="study_library_notice" role="status">{this.state.algLibraryNotice}</div>
              ) : null}
            </div>
          ) : null}
          {this.state.algLibraryTab === "search" ? (
          <React.Fragment>
          <div className="alg_library_toolbar alg_library_toolbar_flat">
            <label className="alg_library_search_field">
              <span className="visually-hidden">Search library</span>
              <input type="search" className="settings_input alg_library_search" placeholder="Search pair or memo word"
                autoComplete="off" spellCheck="false" value={this.state.algLibrarySearch}
                onChange={(event) => this.setState({ algLibrarySearch: event.target.value })} />
            </label>
            <div className="alg_library_control_grid alg_library_control_grid_compact">
              <label className="alg_library_field">
                <span>Type</span>
                <select
                  className="settings_input alg_library_select"
                  aria-label="Type"
                  value={this.state.algLibraryPieceType}
                  onChange={(event) =>
                    this.setState({
                      algLibraryPieceType: event.target.value,
                      algLibraryGroup: "all",
                    })
                  }
                >
                  {algLibraryPieceOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="alg_library_field">
                <span>Group</span>
                <select
                  className="settings_input alg_library_select"
                  aria-label="Group"
                  value={this.state.algLibraryGroup}
                  onChange={(event) => this.setState({ algLibraryGroup: event.target.value })}
                >
                  <option value="all">All</option>
                  {this.state.algLibraryGroup !== "all" && !algLibraryGroups.includes(this.state.algLibraryGroup) ?
                    <option value={this.state.algLibraryGroup}>{this.formatAlgLibraryCategory(this.state.algLibraryGroup)} (unavailable)</option> : null}
                  {algLibraryGroups.map((group) => (
                    <option key={group} value={group}>
                      {this.formatAlgLibraryCategory(group)}
                    </option>
                  ))}
                </select>
              </label>

            </div>
            <div className="library_filter_actions">
              {this.state.algLibrarySavedFilters.length ? (
                <button type="button" className="text_action" aria-haspopup="dialog"
                  onClick={() => this.setState({ libraryFilterDialog: "list", libraryFilterError: "" })}>
                  Saved filters ({this.state.algLibrarySavedFilters.length})
                </button>
              ) : null}
              <span className="library_result_count" role="status">{this.state.algLibraryLoadingEntries ? "Loading…" : `${algLibraryEntries.length} ${algLibraryEntries.length === 1 ? "case" : "cases"}`}</span>
              <button type="button" className="text_action" onClick={this.openSaveLibraryFilter} aria-haspopup="dialog">Save filters</button>
            </div>
            {this.state.libraryFilterError && !this.state.libraryFilterDialog ? <div className="library_filter_error" role="alert">{this.state.libraryFilterError}</div> : null}
          </div>
          <div className="alg_library_results alg_library_results_flat">
            {this.state.algLibraryLoadingEntries ? null : algLibraryEntries.length ? (
              algLibraryEntries.map((entry) => {
                const isEditing = this.state.algLibraryEditing && algLibrarySelectedEntry && algLibrarySelectedEntry.id === entry.id;
                const pieceLabel = entry.piece_type
                  ? `${entry.piece_type.charAt(0).toUpperCase()}${entry.piece_type.slice(1)}`
                  : "";
                const categoryLabel = this.formatAlgLibraryCategory(entry.category);
                const cardTypeLabel = [pieceLabel, categoryLabel].filter(Boolean).join(" · ");
                const lastSeenLabel = entry.last_seen_at && new Date(entry.last_seen_at).getTime() !== Date.parse(DEFAULT_ALG_LAST_SEEN_AT)
                  ? formatSydneyDateTime(entry.last_seen_at) : "";
                const displayMemoWord = this.getAlgLibraryDisplayMemoWord(entry);
                const isSpecialEntry = this.isAlgLibrarySpecialEntry(entry);

                return (
                  <article
                    key={entry.id}
                    className={`study_library_card alg_library_entry_card ${isEditing ? "alg_library_entry_card_editing" : ""}`}
                  >
                    {isEditing ? (
                      <React.Fragment>
                        <div className="alg_library_card_top">
                          <strong>{entry.case_code}</strong>
                          <span>{cardTypeLabel}</span>
                        </div>
                        <div className="alg_library_card_meta alg_library_card_meta_editing">
                          <label className="library_edit_field"><span>Group</span><input
                            type="text"
                            className="settings_input alg_library_inline_input"
                            placeholder="Category"
                            value={this.state.algLibraryDraft ? this.state.algLibraryDraft.category : ""}
                            onChange={(event) => this.updateAlgLibraryDraftField("category", event.target.value)}
                          /></label>
                          <label className="library_edit_field"><span>Memo word</span><input
                            type="text"
                            className="settings_input alg_library_inline_input"
                            placeholder="Memo"
                            value={this.state.algLibraryDraft ? this.state.algLibraryDraft.memoWord : ""}
                            onChange={(event) => this.updateAlgLibraryDraftField("memoWord", event.target.value)}
                          /></label>
                        </div>
                        <div className="alg_library_card_desc alg_library_card_desc_editing">
                          <label className="library_edit_field"><span>Notation / description</span><textarea
                            className="settings_textarea alg_library_inline_textarea"
                            placeholder="Description"
                            value={this.state.algLibraryDraft ? this.state.algLibraryDraft.description : ""}
                            onChange={(event) => this.updateAlgLibraryDraftField("description", event.target.value)}
                          /></label>
                        </div>
                        <div className="alg_library_card_alg">
                          <label className="library_edit_field"><span>Preferred algorithm</span><textarea
                            className="settings_textarea alg_library_inline_textarea"
                            placeholder="Alg"
                            value={this.state.algLibraryDraft ? this.state.algLibraryDraft.alg : ""}
                            onChange={(event) => this.updateAlgLibraryDraftField("alg", event.target.value)}
                          /></label>

                        </div>
                        {this.renderAlternateAlgsEditor({
                          draft: this.state.algLibraryDraft || {},
                          pieceType: entry.piece_type,
                          onChange: (alternateAlgs) => this.updateAlgLibraryDraftField("alternateAlgs", alternateAlgs),
                          onSelect: (alg) => this.selectAlgLibraryAlternateAlg(alg, entry.piece_type),
                        })}
                        <div className="library_edit_actions">
                          <button type="button" onClick={this.closeAlgLibraryEditor} disabled={this.state.algLibrarySavingEntry}>Cancel</button>
                          <button type="button" className="primary" onClick={this.saveAlgLibraryEntry} disabled={this.state.algLibrarySavingEntry}>
                            {this.state.algLibrarySavingEntry ? "Saving…" : "Save changes"}
                          </button>
                        </div>
                      </React.Fragment>
                    ) : (
                      <React.Fragment>
                        <div className="library_entry_heading">
                          <div className="alg_library_card_pair"><strong>{entry.case_code}</strong></div>
                          <div className="alg_library_card_memo_line">
                            <strong>{isSpecialEntry ? <em className="alg_library_special_label">{displayMemoWord}</em> : displayMemoWord}</strong>
                          </div>
                        </div>
                        <div className="library_entry_meta">
                          <span>{cardTypeLabel}</span>
                          {lastSeenLabel && <span>Seen {lastSeenLabel}</span>}
                        </div>
                        {entry.description && <div className="alg_library_card_notation">{entry.description}</div>}
                        {entry.alg && <div className="alg_library_card_alg_text">{entry.alg}</div>}
                        <button
                          type="button"
                          className="alg_library_icon_button alg_library_icon_button_small alg_library_card_edit_button"
                          onClick={() => this.openAlgLibraryEditorForEntry(entry)}
                          aria-label="Edit entry"
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                          </svg>
                        </button>
                      </React.Fragment>
                    )}
                  </article>
                );
              })
            ) : (
              <div className="empty_state_card">
                <div className="placeholder_text">No matching entries.</div>
              </div>
            )}
          </div>
          </React.Fragment>
          ) : null}
          {this.state.algLibraryTab === "recents" ? (
          <React.Fragment>
          <div className="alg_library_results alg_library_results_flat">
            {this.state.algLibraryRecentMatches.length ? (
              this.state.algLibraryRecentMatches.map((entry) => {
                const preferredAlg = entry.preferredEntry
                  ? this.formatAlgLibraryAlg(
                      entry.preferredEntry.alg || "",
                      entry.preferredEntry.piece_type
                    ) || "--"
                  : "--";
                const usedAlg = this.formatAlgLibraryAlg(entry.algUsed || "", entry.pieceType) || "--";
                const statusLabel = entry.preferredEntry
                  ? entry.status === "match"
                    ? (entry.alternate ? "Saved alternate" : "Matched")
                    : "Different"
                  : "Missing";
                const statusKey = entry.preferredEntry
                  ? entry.status === "match"
                    ? "matched"
                    : "review"
                  : "missing";

                return this.renderRecentCommCard({
                  cardKey: entry.id,
                  className: "alg_library_match_button alg_library_entry_card alg_library_recent_card",
                  onClick: () => {
                      if (entry.preferredEntry) {
                        this.jumpToAlgLibraryEntry(entry.preferredEntry);
                      } else {
                        this.setState({
                          algLibraryTab: "search",
                          algLibraryPieceType: entry.pieceType,
                          algLibrarySearch: entry.caseCode,
                          algLibraryGroup: "all",
                          algLibraryEditing: false,
                        });
                      }
                    },
                  caseCode: entry.caseCode,
                  pieceType: entry.pieceType,
                  category: entry.preferredEntry ? entry.preferredEntry.category || "" : "",
                  memoWord: entry.preferredEntry ? entry.preferredEntry.memo_word || "--" : "--",
                  description: entry.preferredEntry ? entry.preferredEntry.description || "No comm notation saved" : "No library entry saved",
                  libraryAlg: preferredAlg,
                  performedAlg: usedAlg,
                  statusLabel,
                  statusKey,
                  footerLabel: entry.solveDate ? formatSydneyDateTime(entry.solveDate) : "",
                });
              })
            ) : (
              <div className="empty_state_card">
                <div className="placeholder_text">
                  No recent parsed cases.
                </div>
              </div>
            )}
          </div>
          </React.Fragment>
          ) : null}
          {this.state.algLibraryTab === "stats" ? (
          <React.Fragment>
          <div className="study_library_grid">
            <article className="study_library_card">
              <div className="study_library_title">Library Summary</div>
              <div className="study_library_text">
                {algLibraryCounts.length
                  ? algLibraryCounts
                      .map((entry) => `${entry.piece_type}: ${entry.count}`)
                      .join(" | ")
                  : "No library entries."}
              </div>
            </article>
            <article className="study_library_card">
              <div className="study_library_title">Recent Performance</div>
              {recentCommHistory.length ? (
                <div className="stats_comm_list">
                  {recentCommHistory.map((entry) => (
                    <article key={entry.key} className="stats_comm_card">
                      <div className="stats_comm_identity">
                        <div className="stats_comm_title_row">
                          <div className="stats_comm_token">{entry.token}</div>
                          <div className={`stats_comm_phase stats_comm_phase_${entry.phase}`}>{entry.phase}</div>
                        </div>
                        <div className="stats_comm_meta">
                          Seen {entry.count} {entry.count === 1 ? "time" : "times"}
                          {entry.lastSeen ? ` | ${formatSydneyDateTime(entry.lastSeen)}` : ""}
                        </div>
                      </div>
                      <div className="stats_comm_metrics">
                        <div className="stats_comm_metric">
                          <span>Gap ({entry.gapCount})</span>
                          <strong>{this.formatInlineDuration(entry.avgRecog) || "--"}</strong>
                        </div>
                        <div className="stats_comm_metric">
                          <span>Exec ({entry.execCount})</span>
                          <strong>{this.formatInlineDuration(entry.avgExec) || "--"}</strong>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="study_library_text">
                  No parsed comm times.
                </div>
              )}
            </article>
          </div>
          </React.Fragment>
          ) : null}
        </section>
      );
    } else if (this.state.activeView === "history") {
      const openSessions = sessions.filter((session) => !session.archived);
      const undo = this.state.undoSessionMove;
      mainView = (
        <section className="history_screen view_panel">
          <div>
            <div className="history_header">
              <div className="history_session_picker">
                <button
                  type="button"
                  className="history_session_button"
                  onClick={() =>
                    this.setState((state) => ({
                      historySessionMenuOpen: !state.historySessionMenuOpen,
                    }))
                  }
                  aria-expanded={this.state.historySessionMenuOpen}
                >
                  <span>{activeSession ? activeSession.name : "No active session"}</span>
                  <span className="history_session_chevron" aria-hidden="true"></span>
                </button>
                {this.state.historySessionMenuOpen && (
                  <div className="history_session_menu">
                    {openSessions.map((session) => {
                      const summary = this.getSessionSummary(session);
                      const isActive = activeSession && session.id === activeSession.id;

                      return (
                        <button
                          key={session.id}
                          type="button"
                          className={`history_session_option ${isActive ? "history_session_option_active" : ""}`}
                          onClick={() =>
                            this.setState({ historySessionMenuOpen: false }, () =>
                              this.activateSession(session.id)
                            )
                          }
                        >
                          <span>{session.name}</span>
                          <small>{summary.count} {summary.count === 1 ? "solve" : "solves"}</small>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="history_solve_count">{solveCountLabel}</div>
            </div>
            {undo && (
              <div className="session_move_notice" role="status">
                <span>Moved to {undo.name}</span>
                <button type="button" onClick={() => this.moveSessionSolve(undo.solveId, undo.from, undo.to, true)}>Undo</button>
                <button type="button" aria-label="Dismiss move notice" onClick={() => this.setState({ undoSessionMove: null })}>×</button>
              </div>
            )}
            {this.state.sessionMove && <MoveSolveDialog candidate={this.state.sessionMove} sessions={openSessions}
              onMove={this.moveSessionSolve} onClose={() => this.setState({ sessionMove: null })} />}
          </div>
          <div className="history_list">
            {recentSolves.length ? (
              recentSolves.map((solve) => this.renderHistorySolve(solve, activeSession?.solves || [], openSessions.length > 1))
            ) : (
              <div className="empty_state_card">
                <div className="placeholder_text">No solves in this session yet.</div>
              </div>
            )}
          </div>
        </section>
      );
    } else if (this.state.activeView === "stats" || this.state.activeView === "sessions") {
      if (this.state.activeView === "stats") {
        mainView = (
          <section className="stats_screen view_panel">
            <div className="stats_header">
              <div>
                <h2 className="secondary_title">{activeSession ? activeSession.name : "Session stats"}</h2>
              </div>
              <div className="section_meta">{completedCount} completed</div>
            </div>
            <div className="stats_grid">
              <div className="stats_tile">
                <span>Ao5</span>
                <strong>{ao5Text}</strong>
              </div>
              <div className="stats_tile">
                <span>Ao12</span>
                <strong>{this.formatSummaryValue(this.state.averages.ao12)}</strong>
              </div>
              <div className="stats_tile">
                <span>Ao50</span>
                <strong>{this.formatSummaryValue(this.state.averages.ao50)}</strong>
              </div>
              <div className="stats_tile">
                <span>Mean</span>
                <strong>{this.formatSummaryValue(this.state.averages.aoAll)}</strong>
              </div>
            </div>
            <div className="stats_breakdown_grid">
              <div className="breakdown_card">
                <span>Memo Avg</span>
                <strong>{this.formatSummaryValue(this.state.averages.memo)}</strong>
              </div>
              <div className="breakdown_card">
                <span>Exec Avg</span>
                <strong>{this.formatSummaryValue(this.state.averages.exe)}</strong>
              </div>
              <div className="breakdown_card">
                <span>DNFs</span>
                <strong>{dnfCount}</strong>
              </div>
              <div className="breakdown_card">
                <span>Best Ao12</span>
                <strong>{this.formatSummaryValue(this.state.averages.bao12.time)}</strong>
              </div>
            </div>
            <div className="session_best_line">
              <span>Session best</span>
              <strong>{bestSingle === null ? "—" : this.convert_sec_to_format(bestSingle)}</strong>
            </div>
             <div className="chart_card">
               <div className="chart_card_header">
                 <div className="chart_card_title">Session Progress</div>
                 <div className="section_meta">{chartTimes.length ? `Last ${chartTimes.length} successful` : ""}</div>
               </div>
              {chartPath ? (
                <div
                  className="chart_canvas"
                  role="img"
                  aria-label={`Successful solve times from oldest to newest, starting at ${this.convert_sec_to_format(chartTimes[0])} and ending at ${this.convert_sec_to_format(chartTimes[chartTimes.length - 1])}.`}
                >
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <path className="chart_grid" d="M 0 20 L 100 20 M 0 50 L 100 50 M 0 80 L 100 80" />
                    <path className="chart_area" d={`${chartPath} L 100 100 L 0 100 Z`} />
                    <path className="chart_line" d={chartPath} />
                  </svg>
                </div>
              ) : (
                <div className="empty_chart_state">Two successful solves needed.</div>
              )}
            </div>
            <AttemptWindow solves={this.state.solves_stats} onOpen={this.openSolveDetails} />
            <PractiseNext solves={this.state.solves_stats} observe={this.caseObservations}
              records={this.state.algReviewAttemptRecords} onStart={this.startFocusedPractice} />
            <CaseHistory solves={this.state.solves_stats} observe={this.caseObservations} title="Recent Comm History" />
          </section>
        );
      } else {
        const latestSessionTime = latestSolve ? this.formatSolveResultLabel(latestSolve) : "—";
        mainView = (
          <section className="sessions_screen view_panel">
            <div className="section_header">
              <div>
                <span className="secondary_caption">Active session</span>
                <h2 className="secondary_title">{activeSession ? activeSession.name : "3x3 BLD"}</h2>
              </div>
              <button type="button" className="session_create_button" onClick={this.startNewSession}>New session</button>
            </div>
            <dl className="session_measures">
              <div><dt>Solves</dt><dd>{sessionCount}</dd></div>
              <div>
                <dt>Best time</dt>
                <dd>{activeSessionSummary.bestSingle === null ? "—" : this.convert_sec_to_format(activeSessionSummary.bestSingle)}</dd>
              </div>
              <div><dt>Success</dt><dd>{activeSessionSummary.successText}</dd></div>
              <div><dt>Memo avg</dt><dd>{this.formatSummaryValue(this.state.averages.memo)}</dd></div>
            </dl>
            <div className="session_latest">
              <span>Latest attempt{latestSolve ? <small>{formatSydneyDateTime(latestSolve.date)}</small> : null}</span>
              <strong>{latestSessionTime}</strong>
            </div>
            <SessionDirectory sessions={sessions} activeId={this.state.activeSessionId}
              getSummary={this.getSessionSummary} formatResult={this.formatSolveResultLabel}
              onActivate={this.activateSession} onEdit={this.editSession} />
          </section>
        );
      }
    } else if (this.state.activeView === "practice") {
      const practiceTab = this.state.practiceTab || "solve";

      if (practiceTab === "history") {
        mainView = (
          <section className="history_screen view_panel">
            <div className="history_header">
              <div>
                <h2 className="secondary_title">Practise history</h2>
              </div>
              <div className="history_solve_count">{practiceCountLabel}</div>
            </div>
            <div className="history_list">
              {recentPracticeSolves.length ? (
                recentPracticeSolves.map((solve) => this.renderHistorySolve(solve, practiceSolves))
              ) : (
                <div className="empty_state_card">
                  <div className="placeholder_text">No practice solves.</div>
                </div>
              )}
            </div>
          </section>
        );
      } else if (practiceTab === "stats") {
        mainView = (
          <section className="stats_screen view_panel">
            <div className="stats_header">
              <div>
                <h2 className="secondary_title">Practise stats</h2>
              </div>
              <div className="section_meta">{practiceCompletedCount} completed</div>
            </div>
            <PracticeScope value={practiceScope} onChange={(value) => this.setState({ practiceScope: value })} />
            <div className="stats_grid">
              <div className="stats_tile">
                <span>Ao5</span>
                <strong>{practiceAo5Text}</strong>
              </div>
              <div className="stats_tile">
                <span>Mean</span>
                <strong>{practiceMeanText}</strong>
              </div>
              <div className="stats_tile">
                <span>Best</span>
                <strong>{practiceBestText}</strong>
              </div>
              <div className="stats_tile">
                <span>Success</span>
                <strong>{practiceAccuracyText}</strong>
              </div>
            </div>
            <div className="stats_breakdown_grid">
              <div className="breakdown_card">
                <span>Memo Avg</span>
                <strong>{practiceMemoAvgText}</strong>
              </div>
              <div className="breakdown_card">
                <span>Exec Avg</span>
                <strong>{practiceExecAvgText}</strong>
              </div>
              <div className="breakdown_card">
                <span>DNFs</span>
                <strong>{practiceDnfCount}</strong>
              </div>
              <div className="breakdown_card">
                <span>Total</span>
                <strong>{practiceSolves.length}</strong>
              </div>
            </div>
            <div className="chart_card">
              <div className="chart_card_header">
                <div className="chart_card_title">Practise Progress</div>
                <div className="section_meta">{practiceChartTimes.length ? `Last ${practiceChartTimes.length} successful` : ""}</div>
              </div>
              {practiceChartPath ? (
                <div
                  className="chart_canvas"
                  role="img"
                  aria-label={`Successful solve times from oldest to newest, starting at ${this.convert_sec_to_format(practiceChartTimes[0])} and ending at ${this.convert_sec_to_format(practiceChartTimes[practiceChartTimes.length - 1])}.`}
                >
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <path className="chart_grid" d="M 0 20 L 100 20 M 0 50 L 100 50 M 0 80 L 100 80" />
                    <path className="chart_area" d={`${practiceChartPath} L 100 100 L 0 100 Z`} />
                    <path className="chart_line" d={practiceChartPath} />
                  </svg>
                </div>
              ) : (
                <div className="empty_chart_state">Two successful solves needed.</div>
              )}
            </div>
            <AttemptWindow solves={practiceSolves} onOpen={this.openSolveDetails} />
            <PractiseNext solves={practiceSolves} observe={this.caseObservations}
              records={this.state.algReviewAttemptRecords} onStart={this.startFocusedPractice} scope={practiceScope} />
            <CaseHistory solves={practiceSolves} observe={this.caseObservations} title="Practise Comm History" />
          </section>
        );
      } else if (practiceTab === "sessions") {
        mainView = (
          <section className="sessions_screen view_panel">
            <div>
              <span className="secondary_caption">Practise session</span>
              <h2 className="secondary_title">Edges + corners</h2>
            </div>
            <dl className="session_measures">
              <div><dt>Attempts</dt><dd>{practiceSolves.length}</dd></div>
              <div><dt>Best time</dt><dd>{practiceBestText}</dd></div>
              <div><dt>Success</dt><dd>{practiceAccuracyText}</dd></div>
            </dl>
            <dl className="practice_session_rows">
              <div><dt>Edges only</dt><dd>{practiceEdgesCount}</dd></div>
              <div><dt>Corners only</dt><dd>{practiceCornersCount}</dd></div>
              <div>
                <dt>Latest attempt{latestPracticeSolve ? <small>{formatSydneyDateTime(latestPracticeSolve.date)}</small> : null}</dt>
                <dd>{latestPracticeSolve ? this.formatSolveResultLabel(latestPracticeSolve) : "—"}</dd>
              </div>
              <div><dt>Current scramble type</dt><dd>{this.getPracticeLabel()}</dd></div>
            </dl>
          </section>
        );
      } else {
        mainView = (
          <section className="solve_screen practice_screen">
            <div className="practice_selector" role="group" aria-label="Practise scramble type">
              <button
                type="button"
                aria-pressed={this.state.practiceScrambleType === "edges"}
                className={`practice_toggle ${this.state.practiceScrambleType === "edges" ? "practice_toggle_active" : ""}`}
                onClick={() => this.handlePracticeScrambleTypeChange("edges")}
              >
                Edges only
              </button>
              <button
                type="button"
                aria-pressed={this.state.practiceScrambleType === "corners"}
                className={`practice_toggle ${this.state.practiceScrambleType === "corners" ? "practice_toggle_active" : ""}`}
                onClick={() => this.handlePracticeScrambleTypeChange("corners")}
              >
                Corners only
              </button>
            </div>

            <div className="timer_stage">
              <Timer
                scramble={this.getActiveScramble()}
                solve_status={this.state.solve_status}
                displayTimeMs={timerDisplayMs}
                onStart={(timer_start) => this.handle_onStart_timer(timer_start)}
                onStop={(timer_finish) => this.handle_onStop_timer(timer_finish)}
                minStopDelayMs={350} finishing={this.state.finishingAttempt}
                footer={
                  <div className="solve_metrics">
                    <div className="split_metric">
                      <div className="split_metric_label">Memo</div>
                      <div className="split_metric_value">{practiceMemoText}</div>
                    </div>
                    <div className="split_metric_divider"></div>
                    <div className="split_metric">
                      <div className="split_metric_label">Exec</div>
                      <div className="split_metric_value">{practiceExecText}</div>
                    </div>
                    <div className="split_metric_divider"></div>
                    <div className="split_metric">
                      <div className="split_metric_label">Type</div>
                      <div className="split_metric_value split_metric_value_small">{this.getPracticeLabel()}</div>
                    </div>
                    <div className="split_metric_divider"></div>
                    <div className="split_metric">
                      <div className="split_metric_label">Logged</div>
                      <div className="split_metric_value split_metric_value_small">{practiceCountLabel}</div>
                    </div>
                  </div>
                }
              />
            </div>

            <LastSolve practice solve={latestPracticeSolve} summary={lastPracticePanelData} onOpen={this.openSolveDetails}
              loading={!this.practiceStorageHydrated} unavailable={Boolean(this.historyOpenFailed)} />
          </section>
        );
      }
    } else {
      mainView = (
        <section className="solve_screen">
          <div className="timer_stage">
            <Timer
              scramble={this.getActiveScramble()}
              solve_status={this.state.solve_status}
              displayTimeMs={timerDisplayMs}
              onStart={(timer_start) => this.handle_onStart_timer(timer_start)}
              onStop={(timer_finish) => this.handle_onStop_timer(timer_finish)}
              minStopDelayMs={350} finishing={this.state.finishingAttempt}
              footer={
                <div className="solve_metrics">
                  <div className="split_metric">
                    <div className="split_metric_label">Memo</div>
                    <div className="split_metric_value">{memoText}</div>
                  </div>
                  <div className="split_metric_divider"></div>
                  <div className="split_metric">
                    <div className="split_metric_label">Exec</div>
                    <div className="split_metric_value">{execText}</div>
                  </div>
                  <div className="split_metric_divider"></div>
                  <div className="split_metric">
                    <div className="split_metric_label">Ao5</div>
                    <div className="split_metric_value">{ao5Text}</div>
                  </div>
                  <div className="split_metric_divider"></div>
                  <div className="split_metric">
                    <div className="split_metric_label">Accuracy</div>
                    <div className="split_metric_value">{accuracyText}</div>
                  </div>
                </div>
              }
            />
          </div>

          <LastSolve solve={latestSolve} summary={lastSolvePanelData} onOpen={this.openSolveDetails}
            loading={!this.sessionStorageHydrated} unavailable={Boolean(this.historyOpenFailed)} />

        </section>
      );
    }

    return (
      <React.Fragment>
        <div className="application">
          <Helmet id="background_page"></Helmet>
        </div>
        <div className="app_shell">
          <div className={`app_frame ${this.isLiveTimerView() ? "app_frame_solve" : ""}`}>
            <header className="app_header">
              <button
                type="button"
                className="icon_button"
                aria-label="Open menu"
                aria-haspopup="dialog"
                onClick={() => this.setState({ showMenu: true, showBackupMenu: false })}
              >
                <span className="icon_menu">
                  <span></span>
                  <span></span>
                  <span></span>
                </span>
              </button>
              <div className="header_title_group">
                <div className="header_title">{viewTitle}</div>
              </div>
              <div className="header_actions">
                {!fullScreenDrill && commLookupButton}
                {!fullScreenDrill && (
                  <CubeAction connected={cubeConnected} connecting={this.state.cubeConnecting}
                    timerActive={this.state.timerActive} onConnect={connectCube}
                    onReset={() => this.handle_reset_cube(null)} />
                )}
                <button
                type="button"
                className="icon_button"
                aria-label="Open settings" title="Settings"
                aria-haspopup="dialog"
                onClick={() => this.setState({ showSettings: true })}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3.2" />
                  <path d="M19.4 15a1 1 0 0 0 .2 1.1l.1.1a2 2 0 0 1 0 2.8 2 2 0 0 1-2.8 0l-.1-.1a1 1 0 0 0-1.1-.2 1 1 0 0 0-.6.9V20a2 2 0 0 1-4 0v-.2a1 1 0 0 0-.7-.9 1 1 0 0 0-1.1.2l-.1.1a2 2 0 0 1-2.8 0 2 2 0 0 1 0-2.8l.1-.1a1 1 0 0 0 .2-1.1 1 1 0 0 0-.9-.6H4a2 2 0 0 1 0-4h.2a1 1 0 0 0 .9-.7 1 1 0 0 0-.2-1.1l-.1-.1a2 2 0 0 1 0-2.8 2 2 0 0 1 2.8 0l.1.1a1 1 0 0 0 1.1.2h.1a1 1 0 0 0 .6-.9V4a2 2 0 0 1 4 0v.2a1 1 0 0 0 .7.9 1 1 0 0 0 1.1-.2l.1-.1a2 2 0 0 1 2.8 0 2 2 0 0 1 0 2.8l-.1.1a1 1 0 0 0-.2 1.1v.1a1 1 0 0 0 .9.6H20a2 2 0 0 1 0 4h-.2a1 1 0 0 0-.9.7Z" />
                </svg>
              </button>
              </div>
              {(saveNotice || this.state.connectionNotice) && !this.state.showSettings && (
                <div className="connection_notice" role="status">
                  <span>{saveNotice || this.state.connectionNotice}</span>
                  {saveNotice && this.historyOpenFailed && !this.historyOpenFailed.missing && (
                    <button type="button" className="text_action" onClick={this.retryHistory}>Retry</button>
                  )}
                  {!saveNotice && scanAllDevices && <button type="button" className="text_action" onClick={scanAllDevices}>
                    Scan all devices
                  </button>}
                  <button type="button" className="icon_button connection_notice_close" aria-label="Dismiss notice"
                    onClick={this.dismissConnectionNotice}>×</button>
                </div>
              )}
            </header>

            {this.isLiveTimerView() ? (
              <section className="scramble_block" aria-label="Scramble">
                <div className="scramble_bar">
                  <span className="scramble_label">Scramble</span>
                  <button
                  type="button"
                  className="scramble_refresh_button"
                  aria-label="New scramble"
                  onClick={() => this.handle_scramble()}
                >
                  <svg viewBox="2 2 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6v5h-5" />
                    <path d="M4 18v-5h5" />
                    <path d="M19 11a7 7 0 0 0-12-4l-3 3" />
                    <path d="M5 13a7 7 0 0 0 12 4l3-3" />
                  </svg>
                </button>
                </div>
                <button type="button" className="scramble_value scramble_copy" onClick={this.copyScramble}
                  aria-label={`Copy scramble: ${this.getActiveScramble() || ""}`} title="Copy scramble">
                  {this.getActiveScramble()}
                </button>
              </section>
            ) : null}

            <main
              className={`main_view ${
                this.isLiveTimerView() ? "main_view_solve" : "main_view_page"
              }`}
            >
              {mainView}
            </main>

            {this.state.activeView === "alg-library" ? (
              <nav className="bottom_nav" aria-label="Alg Library">
                {algLibraryTabs.map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    className="nav_item"
                    aria-current={this.state.algLibraryTab === tab.value ? "page" : undefined}
                    onClick={() => this.setState({ algLibraryTab: tab.value, algLibraryEditing: false })}
                  >
                    <span className={`nav_icon nav_icon_library nav_icon_library_${tab.icon}`}></span>
                    <span className="nav_label nav_label_library">{tab.label}</span>
                  </button>
                ))}
              </nav>
            ) : this.state.activeView === "practice" ? (
              <nav className="bottom_nav" aria-label="Practise">
                <button
                  type="button"
                  className="nav_item"
                  aria-current={(this.state.practiceTab || "solve") === "solve" ? "page" : undefined}
                  onClick={() => this.setState({ practiceTab: "solve" }, this.handle_scramble)}
                >
                  <span className="nav_icon nav_icon_practice"></span>
                  <span className="nav_label">Practise</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.practiceTab === "history" ? "page" : undefined}
                  onClick={() => this.setState({ practiceTab: "history" })}
                >
                  <span className="nav_icon nav_icon_history"></span>
                  <span className="nav_label">History</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.practiceTab === "stats" ? "page" : undefined}
                  onClick={() => this.setState({ practiceTab: "stats" })}
                >
                  <span className="nav_icon nav_icon_stats"></span>
                  <span className="nav_label">Stats</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.practiceTab === "sessions" ? "page" : undefined}
                  onClick={() => this.setState({ practiceTab: "sessions" })}
                >
                  <span className="nav_icon nav_icon_sessions"></span>
                  <span className="nav_label">Sessions</span>
                </button>
              </nav>
            ) : this.state.activeView === "drill" ? (
              <nav className="bottom_nav" aria-label="Drill">
                <button
                  type="button"
                  className="nav_item"
                  aria-current={(this.state.drillTab || "setup") === "setup" ? "page" : undefined}
                  onClick={() => this.setState({ drillTab: "setup" })}
                >
                  <span className="nav_icon nav_icon_solve"></span>
                  <span className="nav_label">Drill</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.drillTab === "recents" ? "page" : undefined}
                  onClick={() => this.setState({ drillTab: "recents" })}
                >
                  <span className="nav_icon nav_icon_history"></span>
                  <span className="nav_label">Recents</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.drillTab === "stats" ? "page" : undefined}
                  onClick={() => {
                    this.setState({ drillTab: "stats" });
                    if (!this.state.drillStatsEntries.length) {
                      this.loadDrillStatsEntries();
                    }
                  }}
                >
                  <span className="nav_icon nav_icon_stats"></span>
                  <span className="nav_label">Stats</span>
                </button>
              </nav>
            ) : (
              <nav className="bottom_nav" aria-label="Primary">
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.activeView === "solve" ? "page" : undefined}
                  onClick={() => this.setState({ activeView: "solve" }, this.handle_scramble)}
                >
                  <span className="nav_icon nav_icon_solve"></span>
                  <span className="nav_label">Solve</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.activeView === "history" ? "page" : undefined}
                  onClick={() => this.setState({ activeView: "history" })}
                >
                  <span className="nav_icon nav_icon_history"></span>
                  <span className="nav_label">History</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.activeView === "stats" ? "page" : undefined}
                  onClick={() => this.setState({ activeView: "stats" })}
                >
                  <span className="nav_icon nav_icon_stats"></span>
                  <span className="nav_label">Stats</span>
                </button>
                <button
                  type="button"
                  className="nav_item"
                  aria-current={this.state.activeView === "sessions" ? "page" : undefined}
                  onClick={() => this.setState({ activeView: "sessions" })}
                >
                  <span className="nav_icon nav_icon_sessions"></span>
                  <span className="nav_label">Sessions</span>
                </button>
              </nav>
            )}
          </div>
        </div>

        {this.state.showCommLookup && (
          <CommLookup loadEntries={this.loadAllLibraryEntries} onClose={() => this.setState({ showCommLookup: false })} />
        )}
        {this.state.showMenu ? (
          <Dialog title="Menu" className="navigation_drawer" onClose={() => this.setState({ showMenu: false })}>
            <nav className="drawer_destinations" aria-label="App sections">
              {[
                ["solve", "Solve"],
                ["practice", "Practise"],
                ["drill", "Drill"],
                ["alg-library", "Alg Library"],
              ].map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  aria-current={this.state.activeView === view ? "page" : undefined}
                  onClick={() => {
                    const previousView = this.state.activeView;
                    const isTimer = view === "solve" || view === "practice";
                    this.setState({
                      showMenu: false,
                      activeView: view,
                      ...(view === "practice" ? { practiceTab: "solve" } : {}),
                    }, isTimer && previousView !== view ? this.handle_scramble : undefined);
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>
            <div className="drawer_utilities">
              <button type="button" onClick={() => this.setState({ showMenu: false, showSettings: true })}>
                Settings
              </button>
              <button type="button" disabled={this.state.appUpdateBusy} onClick={() => this.setState({ showMenu: false, showBackupMenu: true })}>
                Backup
              </button>
              <button type="button" disabled={this.state.appUpdateBusy || this.state.backupBusy} onClick={this.refreshAppWithoutClearingData}>
                Update app
              </button>
              <div className="app_update_status" role="status">{this.state.appUpdateMessage}</div>
            </div>
            <p className="drawer_version">Last updated {APP_LAST_UPDATED_LABEL}</p>
          </Dialog>
        ) : null}

        {this.state.showBackupMenu ? (
          <Dialog title="Backup" className="preferences_sheet"
            onClose={this.state.backupBusy ? undefined : () => this.setState({ showBackupMenu: false })}>
            <div className="backup_rows">
              <button type="button" disabled={this.state.backupBusy} onClick={this.downloadLocalBackup}>
                {this.historyOpenFailed ? "Save recovery file" : "Export backup"}
              </button>
              <button type="button" disabled={this.state.backupBusy || !this.state.solves_stats.length}
                onClick={this.downloadSessionCsv}>Export session CSV</button>
              <label className="backup_file_picker">
                Restore backup
                <input type="file" disabled={this.state.backupBusy} onChange={(event) => this.importSolveBackup(event, true)} />
              </label>
              <HomeBackupPanel paired={this.state.homePaired} pinned={this.state.homePinned}
                savedAt={this.state.homeSavedAt} message={this.state.homeMessage} busy={this.state.backupBusy}
                pair={this.pairHomeBackup} send={() => this.homeBackup?.run(true)}
                disconnect={() => this.runBackupOperation("Disconnecting…", this.disconnectHomeBackup)} />
              <button type="button" className="backup_reset" disabled={this.state.backupBusy || Boolean(this.historyOpenFailed)} onClick={this.resetLocalAppData}>Reset local data</button>
            </div>
            <div className="backup_status" role="status">
              {this.state.backupMessage}
              {this.historyOpenFailed && !this.state.backupBusy && (
                <div>{this.historyOpenFailed.message} · {this.historyOpenFailed.stage} · {APP_LAST_UPDATED_LABEL}</div>
              )}
            </div>
          </Dialog>
        ) : null}

        {this.state.showSettings ? (
          <Dialog title="Settings" className="preferences_sheet" onClose={() => this.setState({ showSettings: false })}>
            <Setting
              embedded
              cur_setting={this.state.parse_settings}
              export_setting={this.handle_export_setting}
              id={this.state.parse_settings["ID"]}
              cubeConnected={cubeConnected}
              cubeConnecting={this.state.cubeConnecting}
              cubeName={this.state.cube && this.state.cube.deviceName}
              connectionNotice={this.state.connectionNotice}
              onManageCube={connectCube}
              onScanAllDevices={scanAllDevices}
              onDisconnectCube={this.handle_disconnect_cube}
              onResetCube={this.handle_reset_cube}
            />
          </Dialog>
        ) : null}

        {this.state.memoAuditOpen ? (
          <div
            className="solve_modal_backdrop solve_modal_backdrop_top"
            onClick={this.closeMemoAudit}
          >
            <div className="memo_audit_modal" role="dialog" aria-modal="true" aria-label="Memo Audit" onClick={(event) => event.stopPropagation()}>
              <div className="memo_audit_header">
                <div>
                  <div className="solve_modal_title">Memo Audit</div>
                  <div className="section_meta">
                    {this.state.memoAuditLoading
                      ? "Loading"
                      : `${memoAuditRows.length} rows | ${memoAuditMismatchCount} mismatches`}
                  </div>
                </div>
                <button
                  type="button"
                  className="solve_modal_close solve_modal_close_corner memo_audit_close"
                  aria-label="Close memo audit"
                  onClick={this.closeMemoAudit}
                >
                  x
                </button>
              </div>
              <div className="memo_audit_controls">
                <input
                  type="text"
                  className="settings_input memo_audit_search"
                  aria-label="Search memo audit"
                  value={this.state.memoAuditSearch}
                  onChange={(event) =>
                    this.setState({
                      memoAuditSearch: event.target.value,
                      memoAuditEditingCell: null,
                      memoAuditDraftMemo: "",
                    })
                  }
                />
                <label className="memo_audit_checkbox">
                  <input
                    type="checkbox"
                    checked={this.state.memoAuditMismatchesOnly}
                    onChange={(event) =>
                      this.setState({
                        memoAuditMismatchesOnly: event.target.checked,
                        memoAuditEditingCell: null,
                        memoAuditDraftMemo: "",
                      })
                    }
                  />
                  <span>Mismatches Only</span>
                </label>
              </div>
              {this.state.memoAuditNotice ? (
                <div className="study_library_notice">{this.state.memoAuditNotice}</div>
              ) : null}
              {this.state.memoAuditLoading ? (
                <div className="empty_state_card">
                  <div className="placeholder_text">Loading memo audit...</div>
                </div>
              ) : memoAuditRows.length ? (
                <div className="memo_audit_table_wrap">
                  <table className="memo_audit_table">
                    <thead>
                      <tr>
                        <th>Comm</th>
                        <th>Edge Memo</th>
                        <th>Corner Memo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {memoAuditRows.map((row) => (
                        <tr
                          key={row.caseCode}
                          className={row.isMismatch ? "memo_audit_row_mismatch" : ""}
                        >
                          <td className="memo_audit_comm">{row.caseCode}</td>
                          <td>{this.renderMemoAuditMemoCell(row.edgeEntry, "edge")}</td>
                          <td>{this.renderMemoAuditMemoCell(row.cornerEntry, "corner")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty_state_card">
                  <div className="placeholder_text">No memo rows matched.</div>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {this.state.showLastSolveDetails ? (
          <Dialog title="Solve details" className="solve_details_sheet" onClose={this.closeSolveDetailsModal}>
            <div className="solve_details_content">
              {selectedSolveDetailsData ? (
                <React.Fragment>
                  {selectedSolveCommCardData ? (
                    <Dialog title={`${this.formatPieceTypeLabel(selectedSolveCommCardData.pieceType)} ${selectedSolveCommCardData.label}`}
                      className="comm_inspector" onClose={this.closeSolveDetailsCommCard}>
                      {this.state.solveCommEditorDraft && selectedSolveCommEntry ? (
                        <React.Fragment>
                          <div className="solve_comm_editor_grid">
                            <div className="solve_comm_editor_pair">
                              <label className="library_edit_field"><span>Group</span><input
                                type="text"
                                className="settings_input alg_library_inline_input"
                                placeholder="Category"
                                defaultValue={this.state.solveCommEditorDraft.category || ""}
                                onChange={(event) => this.updateSolveCommEditorDraftField("category", event.target.value)}
                              /></label>
                              <label className="library_edit_field"><span>Memo word</span><input
                                type="text"
                                className="settings_input alg_library_inline_input"
                                placeholder="Memo"
                                defaultValue={this.state.solveCommEditorDraft.memoWord || ""}
                                onChange={(event) => this.updateSolveCommEditorDraftField("memoWord", event.target.value)}
                              /></label>
                            </div>
                            <label className="library_edit_field"><span>Notation or description</span><textarea
                              className="settings_textarea alg_library_inline_textarea"
                              placeholder="Description"
                              defaultValue={this.state.solveCommEditorDraft.description || ""}
                              onChange={(event) => this.updateSolveCommEditorDraftField("description", event.target.value)}
                            /></label>
                            <label className="library_edit_field"><span>Algorithm</span><textarea
                              key={`solve-comm-alg-${this.state.solveCommEditorDraft.alg || ""}`}
                              className="settings_textarea alg_library_inline_textarea"
                              placeholder="Alg"
                              defaultValue={this.state.solveCommEditorDraft.alg || ""}
                              onChange={(event) => this.updateSolveCommEditorDraftField("alg", event.target.value)}
                            /></label>
                            {this.renderAlternateAlgsEditor({
                              draft: this.state.solveCommEditorDraft || {},
                              pieceType: selectedSolveCommEntry.piece_type,
                              uncontrolled: true,
                              onChange: (alternateAlgs) =>
                                this.updateSolveCommEditorDraftField("alternateAlgs", alternateAlgs),
                              onSelect: (alg) =>
                                this.selectSolveCommAlternateAlg(alg, selectedSolveCommEntry.piece_type),
                            })}
                            <label className="library_edit_field"><span>Notes</span><textarea
                              className="settings_textarea alg_library_inline_textarea solve_comm_editor_notes"
                              placeholder="Notes"
                              defaultValue={this.state.solveCommEditorDraft.notes || ""}
                              onChange={(event) => this.updateSolveCommEditorDraftField("notes", event.target.value)}
                            /></label>
                          </div>
                          {this.state.solveCommSaveFailed && <span role="alert">Couldn’t save. Your edit is still here.</span>}
                          <button
                            type="button"
                            className="solve_comm_overlay_edit solve_comm_overlay_save"
                            aria-label="Save comm changes"
                            onClick={this.saveSolveDetailsCommEditor}
                            disabled={this.state.solveCommEditorSaving}
                          >
                            {this.state.solveCommEditorSaving ? "Saving…" : "Save changes"}
                          </button>
                        </React.Fragment>
                      ) : (
                        <React.Fragment>
                          {this.renderRecentCommCardContent({
                            showIdentity: false,
                            pieceType: selectedSolveCommCardData.pieceType,
                            category: selectedSolveCommCardData.category,
                            memoWord: selectedSolveCommCardData.memoWord || "--",
                            description: selectedSolveCommCardData.description,
                            libraryAlg: selectedSolveCommCardData.preferredAlg,
                            performedAlg: selectedSolveCommCardData.usedAlg,
                            statusLabel: {
                              match: "Matched", alternate: "Saved alternate", mismatch: "Different", missing: "Missing",
                            }[selectedSolveCommCardData.status] || "",
                            statusKey: ["match", "alternate"].includes(selectedSolveCommCardData.status)
                              ? "matched"
                              : selectedSolveCommCardData.status === "missing"
                                ? "missing"
                                : "review",
                            footerLabel: selectedSolveCommCardData.timing,
                          })}
                          {selectedSolveCommEntry ? (
                            <button
                              type="button"
                              className="solve_comm_overlay_edit"
                              aria-label="Edit comm"
                              onClick={() => this.openSolveDetailsCommEditor(selectedSolveCommEntry)}
                            >
                              Edit algorithm
                            </button>
                          ) : null}
                        </React.Fragment>
                      )}
                    </Dialog>
                  ) : null}
                  <div className="solve_details_header">
                    <div className="solve_details_header_left">
                      <div className="solve_modal_title">{selectedSolveDetailsData.title}</div>
                      <div className="solve_details_split_line">
                        <span className="visually-hidden">Memo </span>{selectedSolveDetailsData.memoTime}
                        <span aria-hidden="true"> | </span>
                        <span className="visually-hidden">Exec </span>{selectedSolveDetailsData.execTime}
                      </div>
                    </div>
                    <div className="solve_details_header_right">
                      <div className="header_utilities">
                        <button type="button" className="icon_button" aria-label="Scramble" title="View scramble"
                          aria-haspopup="dialog" disabled={!selectedSolveDetailsData.scramble}
                          onClick={() => this.setState({ showSolveScramble: true, solveScrambleCopied: false })}>
                          <svg viewBox="-2 -2 25 25" fill="currentColor" aria-hidden="true">
                            {[0.4, 1, 0.7, 0.7, 1, 0.4, 0.7, 0.4, 1].map((opacity, index) => (
                              <rect key={index} x={(index % 3) * 7.5} y={Math.floor(index / 3) * 7.5}
                                width="6" height="6" rx="1.1" opacity={opacity} />
                            ))}
                          </svg>
                        </button>
                        <SolveReplayAction key={this.state.selectedSolveDetails.id || this.state.selectedSolveDetails.date}
                          solve={this.state.selectedSolveDetails} rows={selectedSolveDetailsData.reconstructionRows}
                          loading={this.state.loadingSolveDetailsCommLibrary}
                          orientation={this.state.selectedSolveDetails.cube_orientation || this.state.parse_settings.CUBE_OREINTATION} />
                      </div>
                      <div className="solve_details_date">{selectedSolveDetailsData.date}</div>
                    </div>
                  </div>
                  <div className="solve_details_metrics">
                    {selectedSolveDetailsData.metrics.map((metric) => (
                      <div key={metric.label} className="solve_details_metric">
                        <span>{metric.label}</span>
                        <strong>{metric.value}</strong>
                      </div>
                    ))}
                  </div>
                  {this.state.selectedSolveDetails.recordingContext && (
                    <RecordingSummary solve={this.state.selectedSolveDetails} />
                  )}
                  {isDnfValue(this.state.selectedSolveDetails.DNF) && (
                    <DnfReview key={this.state.selectedSolveDetails.id || this.state.selectedSolveDetails.date}
                      solve={this.state.selectedSolveDetails} onEdit={this.openSolveResultEditor}
                      loadLibrary={() => getAlgLibraryEntries({ limit: 5000 })} />
                  )}
                  <div className="solve_review_columns">
                    <div className="solve_reconstruction_box">
                      {[
                        ["Edges", selectedSolveDetailsData.edgeRows],
                        ["Corners", selectedSolveDetailsData.cornerRows],
                      ].map(([phase, rows]) => rows.length > 0 && (
                        <section className="reconstruction_phase" key={phase} aria-label={phase}>
                          <div className="reconstruction_phase_header">
                            <div className="reconstruction_phase_title">{phase}{this.renderPhaseTime(rows)}</div>
                            <div className="reconstruction_timing_header"><span>Recog</span><span>Exec</span></div>
                          </div>
                          {rows.map((comm, index) => {
                            const label = this.formatSolveDetailsCommLabel(comm);
                            const inspectable = Boolean(this.getSolveDetailsCommLookup(comm));
                            const Row = inspectable ? "button" : "div";
                            const mismatch = comm.libraryStatus === "mismatch";
                            return (
                              <Row key={`${phase}-${comm.comm_index || index}`} className="reconstruction_row"
                                {...(inspectable ? { type: "button", onClick: () => this.openSolveDetailsCommCard(comm), "aria-haspopup": "dialog" } : {})}>
                                <span className={`reconstruction_comm_label${mismatch ? " reconstruction_comm_mismatch" : ""}`}>
                                  {label.primary}{label.secondary && <span className="reconstruction_comm_label_sub">{label.secondary}</span>}
                                </span>
                                <span className="reconstruction_row_main">{comm.displayAlg || "--"}</span>
                                <span className="row_recog">{this.formatCommTimingValue(comm.recogDuration)}</span>
                                <span className="row_exec">{this.formatCommTimingValue(comm.execDuration)}</span>
                              </Row>
                            );
                          })}
                        </section>
                      ))}
                      {!selectedSolveDetailsData.edgeRows.length &&
                      !selectedSolveDetailsData.cornerRows.length ? (
                        <div className="empty_chart_state">No reconstruction</div>
                      ) : null}
                    </div>
                    <div className="solve_memo_column">
                      {selectedSolveMemoData ? (
                        <div className="solve_details_memo_box">
                          <div className="reconstruction_phase_title">Reconstructed memo</div>
                          <div className="solve_details_memo_line">
                            <span>Edges:</span>
                            <strong>{selectedSolveMemoData.edges}</strong>
                          </div>
                          <div className="solve_details_memo_line">
                            <span>Corners:</span>
                            <strong>{selectedSolveMemoData.corners}</strong>
                          </div>
                        </div>
                      ) : null}
                      {this.state.solveRecommendationLoading || this.state.solveRecommendation || this.state.solveRecommendationError ? (
                        <div className="solve_recommendation_box">
                          <div className="reconstruction_phase_title">Recommended Solve</div>
                          {this.state.selectedSolveDetails.recordingContext?.settings ? (
                            <label className="solve_recommendation_note">
                              <input type="checkbox" checked={Boolean(this.state.recommendationUseCurrent)}
                                onChange={this.changeRecommendationSettings} /> Use current settings
                              {!this.state.recommendationUseCurrent && " · Showing as solved"}
                            </label>
                          ) : <div className="solve_recommendation_note">Original settings unavailable · Using current preferences</div>}
                          {this.state.solveRecommendationLoading && !this.state.solveRecommendation ? (
                            <div className="solve_recommendation_status">Calculating…</div>
                          ) : this.state.solveRecommendationError ? (
                            <div className="solve_recommendation_status solve_recommendation_error">
                              {this.state.solveRecommendationError}
                            </div>
                          ) : this.state.solveRecommendation ? (
                            (() => {
                              const recommendation = this.state.solveRecommendation;
                              const formatItems = (items) => Array.isArray(items) && items.length ? items.join(", ") : "--";
                              const renderTargetPairs = (pieceType, pairTargets, fallbackPairs) => {
                                if (!Array.isArray(pairTargets) || !pairTargets.length) {
                                  return <strong>{formatItems(fallbackPairs)}</strong>;
                                }

                                return (
                                  <strong className="solve_recommendation_targets">
                                    {pairTargets.map((pair, pairIndex) => (
                                      <span
                                        key={`${pieceType}-recommendation-pair-${pairIndex}`}
                                        className="solve_recommendation_pair"
                                      >
                                        {pair.map((target, targetIndex) =>
                                          target.isCycleBreak ? (
                                            <span
                                              key={`${pieceType}-cycle-break-${target.cycleBreakIndex}`}
                                              className="solve_recommendation_cycle_break"
                                            >
                                              <select
                                                value={target.sticker}
                                                aria-label={`Change ${pieceType} cycle break ${target.letter}`}
                                                onChange={(event) =>
                                                  this.handleSolveRecommendationCycleBreakChange(
                                                    pieceType,
                                                    target.cycleBreakIndex,
                                                    event.target.value
                                                  )
                                                }
                                              >
                                                {target.choices.map((choice) => (
                                                  <option key={choice.sticker} value={choice.sticker}>
                                                    {choice.letter}
                                                  </option>
                                                ))}
                                              </select>
                                              <span aria-hidden="true">{target.letter}</span>
                                            </span>
                                          ) : (
                                            <span
                                              key={`${pieceType}-target-${pairIndex}-${targetIndex}`}
                                              className="solve_recommendation_target"
                                            >
                                              {target.letter}
                                            </span>
                                          )
                                        )}
                                      </span>
                                    ))}
                                  </strong>
                                );
                              };
                              return (
                                <div className="solve_recommendation_grid">
                                  <div className="solve_recommendation_line">
                                    <span>Edges</span>
                                    {renderTargetPairs("edges", recommendation.edgePairTargets, recommendation.edgePairs)}
                                  </div>
                                  {recommendation.flips?.length > 0 && <div className="solve_recommendation_line">
                                    <span>Flips</span>
                                    <strong>{formatItems(recommendation.flips)}</strong>
                                  </div>}
                                  <div className="solve_recommendation_line">
                                    <span>Corners</span>
                                    {renderTargetPairs("corners", recommendation.cornerPairTargets, recommendation.cornerPairs)}
                                  </div>
                                  {recommendation.twists?.length > 0 && <div className="solve_recommendation_line">
                                    <span>Twists</span>
                                    <strong>{formatItems(recommendation.twists)}</strong>
                                  </div>}
                                  {recommendation.parity && <div className="solve_recommendation_line">
                                    <span>Parity</span>
                                    <strong>{recommendation.parity.target}{recommendation.parity.edgePartner && ` · UF ↔ ${recommendation.parity.edgePartner}`}</strong>
                                  </div>}
                                  {recommendation.solved === false ? (
                                    <div className="solve_recommendation_note solve_recommendation_error">
                                      Incomplete trace
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })()
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <PractiseNext selected={this.state.selectedSolveDetails} solves={selectedSolveDetailsPool}
                    records={this.state.algReviewAttemptRecords} observe={this.caseObservations} onStart={this.startFocusedPractice} />
                  <div className="solve_details_footer">
                    <button
                      type="button"
                      className="study_library_button solve_details_action solve_details_action_danger"
                      onClick={this.deleteSelectedSolve}
                    >
                      Delete Solve
                    </button>
                  </div>
                </React.Fragment>
              ) : null}
            </div>
          </Dialog>
        ) : null}
        {this.state.libraryFilterDialog ? (
          <Dialog title={this.state.libraryFilterDialog === "save" ? "Save library filters" : "Saved filters"}
            onClose={() => this.setState({ libraryFilterDialog: null, libraryFilterError: "" })}>
            {this.state.libraryFilterDialog === "save" ? (
              <form onSubmit={this.saveLibraryFilter}>
                <p className="library_filter_summary">{this.describeLibraryFilters(this.getLibraryFilters())}</p>
                <label className="dialog_field">Name
                  <input type="text" maxLength={60} required autoFocus value={this.state.libraryFilterName}
                    onChange={(event) => this.setState({ libraryFilterName: event.target.value, libraryFilterError: "" })} />
                </label>
                {this.state.algLibrarySavedFilters.some((entry) => entry.name.toLowerCase() === this.state.libraryFilterName.trim().toLowerCase()) ?
                  <p className="library_replace_hint">Saving will update the filter with this name.</p> : null}
                {this.state.libraryFilterError ? <p className="library_filter_error" role="alert">{this.state.libraryFilterError}</p> : null}
                <div className="dialog_actions"><button type="button" onClick={() => this.setState({ libraryFilterDialog: null })}>Cancel</button><button type="submit" className="primary">Save filter</button></div>
              </form>
            ) : (
              <React.Fragment>
                {this.state.algLibrarySavedFilters.length ? <ul className="library_saved_filters">
                  {this.state.algLibrarySavedFilters.map((entry) => <li key={entry.id}>
                    <button type="button" className={`library_saved_filter ${sameLibraryFilters(entry.filters, this.getLibraryFilters()) ? "library_saved_filter_active" : ""}`}
                      onClick={() => this.applySavedLibraryFilter(entry)}><strong>{entry.name}</strong><span>{this.describeLibraryFilters(entry.filters)}</span></button>
                    <button type="button" className="library_delete_filter" aria-label={`Delete saved filter ${entry.name}`} onClick={() => this.deleteSavedLibraryFilter(entry.id)}>×</button>
                  </li>)}
                </ul> : <p className="library_filter_summary">No saved filters yet.</p>}
                {this.state.libraryFilterError ? <p className="library_filter_error" role="alert">{this.state.libraryFilterError}</p> : null}
              </React.Fragment>
            )}
          </Dialog>
        ) : null}
        {this.state.showSolveScramble && selectedSolveDetailsData ? (
          <Dialog title="Scramble" onClose={() => this.setState({ showSolveScramble: false })}>
            <div className="dialog_scramble">{selectedSolveDetailsData.scramble}</div>
            <div className="dialog_actions"><button type="button" className="primary" onClick={this.copySelectedSolveScramble}>Copy scramble</button></div>
            <div className="dialog_feedback" role="status">{this.state.solveScrambleCopied || ""}</div>
          </Dialog>
        ) : null}
        {this.state.ganAddressDevice && (
          <Dialog title="Cube Bluetooth address" onClose={() => this.answerGanMac(null)}>
            <form onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.address;
              const address = this.normalizeGanMac(input.value);
              if (address) this.answerGanMac(address);
              else {
                input.setCustomValidity("Enter the 12 hexadecimal digits of the cube’s Bluetooth address.");
                input.reportValidity();
              }
            }}>
              <p className="dialog_description">{this.state.ganAddressDevice}</p>
              <label className="dialog_field">Bluetooth address
                <input name="address" autoFocus required autoComplete="off" spellCheck={false}
                  placeholder="AA:BB:CC:DD:EE:FF" onChange={(event) => event.target.setCustomValidity("")} />
              </label>
              <div className="dialog_actions">
                <button type="button" onClick={() => this.answerGanMac(null)}>Cancel</button>
                <button type="submit" className="primary">Connect</button>
              </div>
            </form>
          </Dialog>
        )}
        {solveResultEditor ? (
          <Dialog title="Solve result"
            onClose={solveResultEditor.newAttempt || solveResultSaving ? undefined : () => this.setState({ solveResultEditor: null })}>
            <form onSubmit={this.saveSolveResultEditor}>
              <p className="dialog_description">{this.formatSolveResultLabel(solveResultEditor.solve)}</p>
              {solveResultEditor.newAttempt && <p className="dialog_description">
                {solveResultEditor.solve.manualResult ? "No solve turns were recorded. " : ""}
                {solveResultEditor.newAttempt.RECORDING.warnings.join(" ")} Choose the result to save this time.
              </p>}
              {solveResultEditor.suggestion && solveResultEditor.result === "dnf" &&
                solveResultEditor.category === solveResultEditor.suggestion.category &&
                (!solveResultEditor.suggestion.stage || solveResultEditor.stage === solveResultEditor.suggestion.stage) &&
                <p className="dialog_description">Save to confirm {solveResultEditor.suggestion.label}. The recording stays unchanged.</p>}
              <fieldset className="result_choices" disabled={solveResultSaving}>
                <legend className="visually-hidden">Result</legend>
                {[["ok", "OK"], ["plus2", "+2"], ["dnf", "DNF"]].map(([value, label]) => (
                  <label key={value}><input type="radio" name="solve-result" value={value}
                    checked={solveResultEditor.result === value}
                    onChange={() => this.updateSolveResultEditor({ result: value })} /><span>{label}</span></label>
                ))}
              </fieldset>
              {solveResultEditor.result === "dnf" && (
                <label className="dialog_field">DNF reason
                  <select aria-label="DNF reason" value={solveResultEditor.category} disabled={solveResultSaving}
                    onChange={(e) => this.updateSolveResultEditor({ category: e.target.value, stage: e.target.value ? solveResultEditor.stage : "" })}>
                    <option value="">No reason recorded</option>
                    <option>Forgot Memo</option>
                    <option>Wrong Exec</option>
                    {solveResultEditor.customReason && <option>{solveResultEditor.customReason}</option>}
                  </select>
                </label>
              )}
              {solveResultEditor.result === "dnf" && solveResultEditor.category && solveResultEditor.category !== solveResultEditor.customReason && (
                <label className="dialog_field">Stage
                  <select aria-label="Stage" value={solveResultEditor.stage} disabled={solveResultSaving}
                    onChange={(e) => this.updateSolveResultEditor({ stage: e.target.value })}>
                    <option value="">Not specified</option>
                    {["Edge", "Corner", "Parity", "Flip", "Twist"].map((stage) => <option key={stage}>{stage}</option>)}
                  </select>
                </label>
              )}
              <div className="dialog_actions">
                <button type="button" disabled={solveResultSaving} onClick={() => {
                  if (solveResultEditor.newAttempt) this.safeRemoveLocalStorageItem("pendingResult");
                  this.setState({ solveResultEditor: null });
                }}>{solveResultEditor.newAttempt ? "Discard attempt" : "Cancel"}</button>
                <button type="submit" className="primary" disabled={solveResultSaving || !solveResultEditor.result}>{solveResultSaving ? "Saving…" : "Save"}</button>
              </div>
            </form>
          </Dialog>
        ) : null}
      </React.Fragment>
    );
  };
  render() {
    return <React.Fragment>{this.desktop_layout()}</React.Fragment>;
  }

  GiikerCube = () => {
    const this_App = this;
    var _device = null;

    var GiikerCube = (function () {
      var _server = null;
      var _chrct = null;

      var UUID_SUFFIX = "-0000-1000-8000-00805f9b34fb";

      var SERVICE_UUID_DATA = "0000aadb" + UUID_SUFFIX;
      var CHRCT_UUID_DATA = "0000aadc" + UUID_SUFFIX;

      var SERVICE_UUID_RW = "0000aaaa" + UUID_SUFFIX;
      var CHRCT_UUID_READ = "0000aaab" + UUID_SUFFIX;
      var CHRCT_UUID_WRITE = "0000aaac" + UUID_SUFFIX;

      var deviceName;

      function init(device) {
        deviceName = device.name.startsWith("Gi") ? "Giiker" : "Mi Smart";
        return device.gatt
          .connect()
          .then(function (server) {
            this_App.handle_solve_status("Ready for scrambling");
            _server = server;
            return server.getPrimaryService(SERVICE_UUID_DATA);
          })
          .then(function (service) {
            return service.getCharacteristic(CHRCT_UUID_DATA);
          })
          .then(function (chrct) {
            _chrct = chrct;
            return _chrct.startNotifications();
          })
          .then(function () {
            return _chrct.readValue();
          })
          .then(function (value) {
            // var initState = parseState(value);
            // if (initState[0] != kernel.getProp("giiSolved", SOLVED_FACELET)) {
            // console.log("here");
            // }

            // 	var rst = kernel.getProp('giiRST');
            // if (rst == 'a' || rst == 'p' && confirm(CONFIRM_GIIRST)) {
            // giikerutil.markSolved();
            // }
            // }
            return _chrct.addEventListener(
              "characteristicvaluechanged",
              onStateChanged
            );
          });
      }

      function onStateChanged(event) {
        var value = event.target.value;
        parseState(value);
      }

      /* var cFacelet = [
        [26, 15, 29],
        [20, 8, 9],
        [18, 38, 6],
        [24, 27, 44],
        [51, 35, 17],
        [45, 11, 2],
        [47, 0, 36],
        [53, 42, 33],
      ];

      var eFacelet = [
        [25, 28],
        [23, 12],
        [19, 7],
        [21, 41],
        [32, 16],
        [5, 10],
        [3, 37],
        [30, 43],
        [52, 34],
        [48, 14],
        [46, 1],
        [50, 39],
      ];
      */
      function toHexVal(value) {
        var raw = [];
        for (var i = 0; i < 20; i++) {
          raw.push(value.getUint8(i));
        }
        if (raw[18] === 0xa7) {
          // decrypt
          var key = [
            176, 81, 104, 224, 86, 137, 237, 119, 38, 26, 193, 161, 210, 126,
            150, 81, 93, 13, 236, 249, 89, 235, 88, 24, 113, 81, 214, 131, 130,
            199, 2, 169, 39, 165, 171, 41,
          ];
          var k1 = (raw[19] >> 4) & 0xf;
          var k2 = raw[19] & 0xf;
          for (i = 0; i < 18; i++) {
            raw[i] += key[i + k1] + key[i + k2];
          }
          raw = raw.slice(0, 18);
        }
        var valhex = [];
        for (i = 0; i < raw.length; i++) {
          valhex.push((raw[i] >> 4) & 0xf);
          valhex.push(raw[i] & 0xf);
        }
        return valhex;
      }

      function parseState(value) {
        // var timestamp = Date.now();

        var valhex = toHexVal(value);
        var eo = [];
        for (var i = 0; i < 3; i++) {
          for (var mask = 8; mask !== 0; mask >>= 1) {
            eo.push(valhex[i + 28] & mask ? 1 : 0);
          }
        }

        // var cc = new mathlib.CubieCube();
        // var coMask = [-1, 1, -1, 1, 1, -1, 1, -1];
        // for (var i = 0; i < 8; i++) {
        // cc.ca[i] =
        // (valhex[i] - 1) | ((3 + valhex[i + 8] * coMask[i]) % 3 << 3);
        // }
        // for (var i = 0; i < 12; i++) {
        // cc.ea[i] = ((valhex[i + 16] - 1) << 1) | eo[i];
        // }
        // var facelet = cc.toFaceCube(cFacelet, eFacelet);

        var moves = valhex.slice(32, 40);
        var prevMoves = [];
        let new_moves = [];
        let new_moves_time = [];
        for (i = 0; i < moves.length; i += 2) {
          // console.log(
          // "BDLURF".charAt(moves[i] - 1) + " 2'".charAt((moves[i + 1] - 1) % 7)
          // );
          prevMoves.push(
            "BDLURF".charAt(moves[i] - 1) + " 2'".charAt((moves[i + 1] - 1) % 7)
          );
        }
        // prevMoves.reverse();

        if (this_App.state.giiker_prev_moves.length === 0) {
          this_App.setState({ giiker_prev_moves: prevMoves });
        } else {
          let last_moves = [...this_App.state.giiker_prev_moves];
          // console.log("last moves 1", last_moves);
          // console.log("prev_moves", prevMoves);

          for (i = 0; i < 4; i++) {
            let move = prevMoves[i];
            last_moves.unshift(move);
            // console.log("last moves", last_moves);
            // console.log("last_moves_slice", last_moves.slice(0, 4).join(" "));
            // console.log("prevmoves", prevMoves.join(" "));

            if (last_moves.slice(0, 4).join(" ") === prevMoves.join(" ")) {
              // console.log(move);
              new_moves.push(move);
              new_moves_time.push(Date.now());
              break;
            }
          }

          let cube_moves = [...this_App.state.cube_moves];
          let cube_moves_time = [...this_App.state.cube_moves_time];
          if (cube_moves.length === 0) {
            this_App.handle_solve_status("Scrambling");
          }
          if (this_App.state.solve_status === "Memo") {
            this_App.handle_solve_status("Solving");
          }
          for (i = 0; i < new_moves.length; i++) {
            cube_moves.push(new_moves[i]);
            cube_moves_time.push(Date.now());
          }
          this_App.setState({ cube_moves: cube_moves });
          this_App.setState({ cube_moves_time: cube_moves_time });
          this_App.setState({ giiker_prev_moves: prevMoves });
          this_App.handle_moves_to_show(cube_moves);
        }

        // if (DEBUG) {
        // var hexstr = [];
        // for (var i = 0; i < 40; i++) {
        // hexstr.push("0123456789abcdef".charAt(valhex[i]));
        // }
        // console.log("[giiker]", "Raw Data: ", valhex.join(""));
        // console.log('[giiker]', "Current State: ", facelet);
        // console.log('[giiker]', "A Valid Generator: ", scramble_333.genFacelet(facelet));
        // console.log(
        // "[giiker]",
        //  "Previous Moves: ",
        //  prevMoves.reverse().join(" ")
        // );
        // }
        // callback(facelet, prevMoves, timestamp, deviceName);
        // return [facelet, prevMoves];
      }

      function getBatteryLevel() {
        var _service;
        var _read;
        var _resolve;
        var listener = function (event) {
          _resolve([event.target.value.getUint8(1), deviceName]);
          _read.removeEventListener("characteristicvaluechanged", listener);
          _read.stopNotifications();
        };
        return _server
          .getPrimaryService(SERVICE_UUID_RW)
          .then(function (service) {
            _service = service;
            return service.getCharacteristic(CHRCT_UUID_READ);
          })
          .then(function (chrct) {
            _read = chrct;
            return _read.startNotifications();
          })
          .then(function () {
            return _read.addEventListener(
              "characteristicvaluechanged",
              listener
            );
          })
          .then(function () {
            return _service.getCharacteristic(CHRCT_UUID_WRITE);
          })
          .then(function (chrct) {
            chrct.writeValue(new Uint8Array([0xb5]).buffer);
            return new Promise(function (resolve) {
              _resolve = resolve;
            });
          });
      }

      return {
        init: init,
        opservs: [SERVICE_UUID_DATA, SERVICE_UUID_RW],
        getBatteryLevel: getBatteryLevel,
      };
    })();

    var GanCube = (function () {
      var _server;
      var _service_data;
      var _service_meta;
      var _chrct_f2;
      var _chrct_f5;
      var _chrct_f6;
      var _chrct_f7;

      var UUID_SUFFIX = "-0000-1000-8000-00805f9b34fb";
      var SERVICE_UUID_META = "0000180a" + UUID_SUFFIX;
      var CHRCT_UUID_VERSION = "00002a28" + UUID_SUFFIX;
      var CHRCT_UUID_HARDWARE = "00002a23" + UUID_SUFFIX;
      var SERVICE_UUID_DATA = "0000fff0" + UUID_SUFFIX;
      var CHRCT_UUID_F2 = "0000fff2" + UUID_SUFFIX; // cube state, (54 - 6) facelets, 3 bit per facelet
      // var CHRCT_UUID_F3 = "0000fff3" + UUID_SUFFIX; // prev moves
      var CHRCT_UUID_F5 = "0000fff5" + UUID_SUFFIX; // gyro state, move counter, pre moves
      var CHRCT_UUID_F6 = "0000fff6" + UUID_SUFFIX; // move counter, time offsets between premoves
      var CHRCT_UUID_F7 = "0000fff7" + UUID_SUFFIX;

      var decoder = null;

      var KEYS = [
        "NoRgnAHANATADDWJYwMxQOxiiEcfYgSK6Hpr4TYCs0IG1OEAbDszALpA",
        "NoNg7ANATFIQnARmogLBRUCs0oAYN8U5J45EQBmFADg0oJAOSlUQF0g",
      ];

      function getKey(version, value) {
        var key = KEYS[(version >> 8) & 0xff];
        if (!key) {
          return;
        }
        key = JSON.parse(LZString.decompressFromEncodedURIComponent(key));
        for (var i = 0; i < 6; i++) {
          key[i] = (key[i] + value.getUint8(5 - i)) & 0xff;
        }
        return key;
      }

      function decode(value) {
        var ret = [];
        for (var i = 0; i < value.byteLength; i++) {
          ret[i] = value.getUint8(i);
        }
        if (decoder == null) {
          return ret;
        }
        if (ret.length > 16) {
          ret = ret
            .slice(0, ret.length - 16)
            .concat(decoder.decrypt(ret.slice(ret.length - 16)));
        }
        decoder.decrypt(ret);
        return ret;
      }

      function checkHardware(server) {
        return server
          .getPrimaryService(SERVICE_UUID_META)
          .then(function (service_meta) {
            _service_meta = service_meta;
            return service_meta.getCharacteristic(CHRCT_UUID_VERSION);
          })
          .then(function (chrct) {
            return chrct.readValue();
          })
          .then(function (value) {
            var version =
              (value.getUint8(0) << 16) |
              (value.getUint8(1) << 8) |
              value.getUint8(2);
            // DEBUG && console.log('[gancube] version', JSON.stringify(version));
            decoder = null;
            if (version > 0x010007 && (version & 0xfffe00) === 0x010000) {
              return _service_meta
                .getCharacteristic(CHRCT_UUID_HARDWARE)
                .then(function (chrct) {
                  return chrct.readValue();
                })
                .then(function (value) {
                  var key = getKey(version, value);
                  if (!key) {
                    // logohint.push('Not support your Gan cube');
                    return;
                  }
                  // DEBUG && console.log('[gancube] key', JSON.stringify(key));
                  decoder = new aes128(key);
                });
            } else {
              //not support
              console.log('Gan not supported');
              //logohint.push('Not support your Gan cube');
            }
          })
          .catch(function (err) {
            // If the meta service/characteristic is not available, continue without decoder/encryption.
            console.warn('[gancube] checkHardware failed or meta service not present, continuing without meta:', err);
            decoder = null;
            try {
              this_App.setState({ connectionNotice: 'GAN meta service not present — continuing without meta.' });
            } catch (e) {}
            return Promise.resolve();
          });
      }

      function init(device) {
        return device.gatt
          .connect()
          .then(function (server) {
            _server = server;
            return checkHardware(server);
          })
          .then(function () {
            // Try to get the known GAN data service first, but if it's missing
            // attempt to discover the characteristics across all available services.
            return _server
              .getPrimaryService(SERVICE_UUID_DATA)
              .then(function (service_data) {
                _service_data = service_data;
                return Promise.resolve();
              })
              .catch(function (err) {
                console.warn('[gancube] primary data service not found directly:', err);
                // Try to find a service that exposes the GAN characteristics
                return _server.getPrimaryServices().then(function (services) {
                  var found = false;
                  var seq = Promise.resolve();
                  services.forEach(function (s) {
                    seq = seq.then(function () {
                      if (found) return Promise.resolve();
                      return s.getCharacteristic(CHRCT_UUID_F2).then(function (chr) {
                        _service_data = s;
                        _chrct_f2 = chr;
                        found = true;
                      }).catch(function () {
                        return Promise.resolve();
                      });
                    });
                  });
                  return seq.then(function () {
                    if (found) return Promise.resolve();
                    return Promise.reject(new Error('GAN data characteristics not found on any service'));
                  });
                });
              });
          })
          .then(function () {
            // Ensure we have f2 characteristic. If it wasn't set during discovery,
            // try to obtain it from the chosen service.
            if (!_chrct_f2) {
              return _service_data.getCharacteristic(CHRCT_UUID_F2).then(function (chr) {
                _chrct_f2 = chr;
                return Promise.resolve();
              });
            }
            return Promise.resolve();
          })
          .then(function () {
            // Get remaining characteristics if available; ignore individual failures.
            return _service_data.getCharacteristic(CHRCT_UUID_F5)
              .then(function (chr) {
                _chrct_f5 = chr;
              })
              .catch(function () {
                console.warn('[gancube] CHRCT_UUID_F5 not available on selected service');
              })
              .then(function () {
                return _service_data.getCharacteristic(CHRCT_UUID_F6)
                  .then(function (chr) {
                    _chrct_f6 = chr;
                  })
                  .catch(function () {
                    console.warn('[gancube] CHRCT_UUID_F6 not available on selected service');
                  });
              })
              .then(function () {
                return _service_data.getCharacteristic(CHRCT_UUID_F7)
                  .then(function (chr) {
                    _chrct_f7 = chr;
                  })
                  .catch(function () {
                    console.warn('[gancube] CHRCT_UUID_F7 not available on selected service');
                  });
              });
          })
          .then(function () {
            // Connected and (partially) initialized
            this_App.handle_solve_status("Ready for scrambling");
            this_App.setState({ gan: true });
            return loopRead();
          })
          .catch(function (err) {
            console.warn('[gancube] init failed or required characteristics not found:', err);
            try {
              this_App.setState({ connectionNotice: 'GAN data characteristics not found - BLE unavailable for this device.' });
            } catch (e) {}
            try {
              connectBridge();
            } catch (e) {
              console.error('[gancube] failed to start bridge fallback', e);
            }
            return Promise.resolve();
          });
      }

      var prevMoves;
      // var prevCubie = new mathlib.CubieCube();
      // var curCubie = new mathlib.CubieCube();
      var latestFacelet;
      var timestamp;
      var prevTimestamp = 0;
      var moveCnt = -1;
      var prevMoveCnt = -1;
      var movesFromLastCheck = 1000;

      function checkState() {
        if (movesFromLastCheck < 50) {
          return new Promise(function (resolve) {
            resolve(false);
          });
        }
        return _chrct_f2.readValue().then(function (value) {
          value = decode(value);
          var state = [];
          for (var i = 0; i < value.length - 2; i += 3) {
            var face =
              (value[i ^ 1] << 16) |
              (value[(i + 1) ^ 1] << 8) |
              value[(i + 2) ^ 1];
            for (var j = 21; j >= 0; j -= 3) {
              state.push("URFDLB".charAt((face >> j) & 0x7));
              if (j === 12) {
                state.push("URFDLB".charAt(i / 3));
              }
            }
          }
          latestFacelet = state.join("");
          movesFromLastCheck = 0;
          return new Promise(function (resolve) {
            resolve(true);
          });
        });
      }

      function loopRead() {
        if (!_device) {
          return;
        }
        return _chrct_f5
          .readValue()
          .then(function (value) {
            value = decode(value);
            // timestamp = $.now();
            moveCnt = value[12];
            if (moveCnt === prevMoveCnt) {
              return;
            }
            prevMoves = [];
            for (var i = 0; i < 6; i++) {
              var m = value[13 + i];
              // console.log("URFDLB".charAt(~~(m / 3)) + " 2'".charAt(m % 3));
              prevMoves.unshift(
                "URFDLB".charAt(~~(m / 3)) + " 2'".charAt(m % 3)
              );
            }
            var f6val;
            return _chrct_f6
              .readValue()
              .then(function (value) {
                value = decode(value);
                f6val = value;
                return checkState();
              })
              .then(function (isUpdated) {
                if (isUpdated && prevMoveCnt == -1) {
                  // callback(latestFacelet, prevMoves, timestamp, 'Gan 356i');
                  // prevCubie.fromFacelet(latestFacelet);
                  prevMoveCnt = moveCnt;
                  // if (latestFacelet != kernel.getProp('giiSolved', mathlib.SOLVED_FACELET)) {
                  // var rst = kernel.getProp('giiRST');
                  // if (rst == 'a' || rst == 'p' && confirm(CONFIRM_GIIRST)) {
                  // giikerutil.markSolved();
                  // }
                  // }
                  // return;
                }

                var timeOffs = [];
                for (var i = 0; i < 9; i++) {
                  var off = f6val[i * 2 + 1] | (f6val[i * 2 + 2] << 8);
                  timeOffs.unshift(~~(off / 0.95));
                }

                var moveDiff = (moveCnt - prevMoveCnt) & 0xff;
                prevMoveCnt = moveCnt;
                movesFromLastCheck += moveDiff;
                if (moveDiff > 6) {
                  movesFromLastCheck = 50;
                  moveDiff = 6;
                }
                var _timestamp = prevTimestamp;
                for (var i = moveDiff - 1; i >= 0; i--) {
                  _timestamp += timeOffs[i];
                }
                if (Math.abs(_timestamp - timestamp) > 2000) {
                  console.log(
                    "[gancube]",
                    "time adjust",
                    timestamp - _timestamp,
                    "@",
                    timestamp
                  );
                  prevTimestamp += timestamp - _timestamp;
                }

                let moves = {
                  0: "U",
                  1: "U2",
                  2: "U'",
                  3: "R",
                  4: "R2",
                  5: "R'",
                  6: "F",
                  7: "F2",
                  8: "F'",
                  9: "D",
                  10: "D2",
                  11: "D'",
                  12: "L",
                  13: "L2",
                  14: "L'",
                  15: "B",
                  16: "B2",
                  17: "B'",
                };
                const cube_moves_new = [...this_App.state.cube_moves];
                const cube_moves_time_new = [...this_App.state.cube_moves_time];
                for (var i = moveDiff - 1; i >= 0; i--) {
                  if (cube_moves_new.length === 0) {
                    this_App.handle_solve_status("Scrambling");
                  }
                  if (this_App.state.solve_status == "Memo") {
                    this_App.handle_solve_status("Solving");
                  }
                  var m =
                    "URFDLB".indexOf(prevMoves[i][0]) * 3 +
                    " 2'".indexOf(prevMoves[i][1]);
                  cube_moves_new.push(moves[m]);
                  cube_moves_time_new.push(Date.now());
                  this_App.setState({ cube_moves: cube_moves_new });
                  this_App.setState({ cube_moves_time: cube_moves_time_new });
                  this_App.handle_moves_to_show(cube_moves_new);
                  // mathlib.CubieCube.EdgeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
                  // mathlib.CubieCube.CornMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
                  prevTimestamp += timeOffs[i];
                  // callback(curCubie.toFaceCube(), prevMoves.slice(i), prevTimestamp, 'Gan 356i');
                  // var tmp = curCubie;
                  // curCubie = prevCubie;
                  // prevCubie = tmp;
                }
                // if (isUpdated && prevCubie.toFaceCube() != latestFacelet) {
                // console.log('[gancube]', 'Cube state check error');
                // console.log('[gancube]', 'calc', prevCubie.toFaceCube());
                // console.log('[gancube]', 'read', latestFacelet);
                // prevCubie.fromFacelet(latestFacelet);
                // }
              });
          })
          .then(loopRead);
      }

      function getBatteryLevel() {
        return _chrct_f7.readValue().then(function (value) {
          value = decode(value);
          return new Promise(function (resolve) {
            resolve([value[7], "Gan 356i"]);
          });
        });
      }

      var aes128 = (function () {
        var Sbox = [
          99, 124, 119, 123, 242, 107, 111, 197, 48, 1, 103, 43, 254, 215, 171,
          118, 202, 130, 201, 125, 250, 89, 71, 240, 173, 212, 162, 175, 156,
          164, 114, 192, 183, 253, 147, 38, 54, 63, 247, 204, 52, 165, 229, 241,
          113, 216, 49, 21, 4, 199, 35, 195, 24, 150, 5, 154, 7, 18, 128, 226,
          235, 39, 178, 117, 9, 131, 44, 26, 27, 110, 90, 160, 82, 59, 214, 179,
          41, 227, 47, 132, 83, 209, 0, 237, 32, 252, 177, 91, 106, 203, 190,
          57, 74, 76, 88, 207, 208, 239, 170, 251, 67, 77, 51, 133, 69, 249, 2,
          127, 80, 60, 159, 168, 81, 163, 64, 143, 146, 157, 56, 245, 188, 182,
          218, 33, 16, 255, 243, 210, 205, 12, 19, 236, 95, 151, 68, 23, 196,
          167, 126, 61, 100, 93, 25, 115, 96, 129, 79, 220, 34, 42, 144, 136,
          70, 238, 184, 20, 222, 94, 11, 219, 224, 50, 58, 10, 73, 6, 36, 92,
          194, 211, 172, 98, 145, 149, 228, 121, 231, 200, 55, 109, 141, 213,
          78, 169, 108, 86, 244, 234, 101, 122, 174, 8, 186, 120, 37, 46, 28,
          166, 180, 198, 232, 221, 116, 31, 75, 189, 139, 138, 112, 62, 181,
          102, 72, 3, 246, 14, 97, 53, 87, 185, 134, 193, 29, 158, 225, 248,
          152, 17, 105, 217, 142, 148, 155, 30, 135, 233, 206, 85, 40, 223, 140,
          161, 137, 13, 191, 230, 66, 104, 65, 153, 45, 15, 176, 84, 187, 22,
        ];
        var SboxI = [];
        var ShiftTabI = [0, 13, 10, 7, 4, 1, 14, 11, 8, 5, 2, 15, 12, 9, 6, 3];
        var xtime = [];

        function addRoundKey(state, rkey) {
          for (var i = 0; i < 16; i++) {
            state[i] ^= rkey[i];
          }
        }

        function shiftSubAdd(state, rkey) {
          var state0 = state.slice();
          for (var i = 0; i < 16; i++) {
            state[i] = SboxI[state0[ShiftTabI[i]]] ^ rkey[i];
          }
        }

        function mixColumnsInv(state) {
          for (var i = 0; i < 16; i += 4) {
            var s0 = state[i + 0];
            var s1 = state[i + 1];
            var s2 = state[i + 2];
            var s3 = state[i + 3];
            var h = s0 ^ s1 ^ s2 ^ s3;
            var xh = xtime[h];
            var h1 = xtime[xtime[xh ^ s0 ^ s2]] ^ h;
            var h2 = xtime[xtime[xh ^ s1 ^ s3]] ^ h;
            state[i + 0] ^= h1 ^ xtime[s0 ^ s1];
            state[i + 1] ^= h2 ^ xtime[s1 ^ s2];
            state[i + 2] ^= h1 ^ xtime[s2 ^ s3];
            state[i + 3] ^= h2 ^ xtime[s3 ^ s0];
          }
        }

        function init() {
          if (xtime.length != 0) {
            return;
          }
          for (var i = 0; i < 256; i++) {
            SboxI[Sbox[i]] = i;
          }
          for (var i = 0; i < 128; i++) {
            xtime[i] = i << 1;
            xtime[128 + i] = (i << 1) ^ 0x1b;
          }
        }

        function AES128(key) {
          init();
          var exKey = key.slice();
          var Rcon = 1;
          for (var i = 16; i < 176; i += 4) {
            var tmp = exKey.slice(i - 4, i);
            if (i % 16 == 0) {
              tmp = [
                Sbox[tmp[1]] ^ Rcon,
                Sbox[tmp[2]],
                Sbox[tmp[3]],
                Sbox[tmp[0]],
              ];
              Rcon = xtime[Rcon];
            }
            for (var j = 0; j < 4; j++) {
              exKey[i + j] = exKey[i + j - 16] ^ tmp[j];
            }
          }
          this.key = exKey;
        }

        AES128.prototype.decrypt = function (block) {
          addRoundKey(block, this.key.slice(160, 176));
          for (var i = 144; i >= 16; i -= 16) {
            shiftSubAdd(block, this.key.slice(i, i + 16));
            mixColumnsInv(block);
          }
          shiftSubAdd(block, this.key.slice(0, 16));
          return block;
        };

        return AES128;
      })();

      return {
        init: init,
        opservs: [SERVICE_UUID_DATA, SERVICE_UUID_META],
        getBatteryLevel: getBatteryLevel,
      };
    })();
    var GoCube = (function () {
      var _server;
      var _service;
      var _read;
      var _write;

      var UUID_SUFFIX = "-b5a3-f393-e0a9-e50e24dcca9e";
      var SERVICE_UUID = "6e400001" + UUID_SUFFIX;
      var CHRCT_UUID_WRITE = "6e400002" + UUID_SUFFIX;
      var CHRCT_UUID_READ = "6e400003" + UUID_SUFFIX;

      var WRITE_BATTERY = 50;
      var WRITE_STATE = 51;

      function init(device) {
        return device.gatt
          .connect()
          .then(function (server) {
            this_App.handle_solve_status("Ready for scrambling");
            _server = server;
            return server.getPrimaryService(SERVICE_UUID);
          })
          .then(function (service) {
            _service = service;
            return _service.getCharacteristic(CHRCT_UUID_WRITE);
          })
          .then(function (chrct) {
            _write = chrct;
            return _service.getCharacteristic(CHRCT_UUID_READ);
          })
          .then(function (chrct) {
            _read = chrct;
            return _read.startNotifications();
          })
          .then(function () {
            return _read.addEventListener(
              "characteristicvaluechanged",
              onStateChanged
            );
          })
          .then(function () {
            return _write.writeValue(new Uint8Array([WRITE_STATE]).buffer);
          });
      }

      function onStateChanged(event) {
        var value = event.target.value;
        parseData(value);
      }
      function reset_cube() {
        return _write
          .writeValue(new Uint8Array([WRITE_STATE]).buffer)
          .then(console.log("finish"));
      }
      function toHexVal(value) {
        var valhex = [];
        for (var i = 0; i < value.byteLength; i++) {
          valhex.push((value.getUint8(i) >> 4) & 0xf);
          valhex.push(value.getUint8(i) & 0xf);
        }
        return valhex;
      }

      var axisPerm = [5, 2, 0, 3, 1, 4];
      var facePerm = [0, 1, 2, 5, 8, 7, 6, 3];
      var faceOffset = [0, 0, 6, 2, 0, 0];
      var curBatteryLevel = -1;
      var batteryResolveList = [];
      var moveCntFree = 100;

      function parseData(value) {
        if (value.byteLength < 4) {
          return;
        }
        if (
          value.getUint8(0) != 0x2a ||
          value.getUint8(value.byteLength - 2) != 0x0d ||
          value.getUint8(value.byteLength - 1) != 0x0a
        ) {
          return;
        }
        var msgType = value.getUint8(2);
        var msgLen = value.byteLength - 6;
        if (msgType == 1) {
          // move
          // console.log(toHexVal(value));
          for (var i = 0; i < msgLen; i += 2) {
            var axis = axisPerm[value.getUint8(3 + i) >> 1];
            var power = [0, 2][value.getUint8(3 + i) & 1];
            var m = axis * 3 + power;

            const cube_moves_new = [...this_App.state.cube_moves];
            const cube_moves_time_new = [...this_App.state.cube_moves_time];
            if (cube_moves_new.length === 0) {
              this_App.handle_solve_status("Scrambling");
            }
            if (this_App.state.solve_status == "Memo") {
              this_App.handle_solve_status("Solving");
            }
            cube_moves_new.push("URFDLB".charAt(axis) + " 2'".charAt(power));
            cube_moves_time_new.push(Date.now());
            this_App.setState({ cube_moves: cube_moves_new });
            this_App.setState({ cube_moves_time: cube_moves_time_new });
            this_App.handle_moves_to_show(cube_moves_new);

            // console.log(this_App.state.cube_moves.join(" "));
            // document.getElementById("moves_print").textContent = this.state.cube_moves.join(' ')
          }
        } else if (msgType === 2) {
          // cube state
          var facelet = [];
          for (var a = 0; a < 6; a++) {
            var axis = axisPerm[a] * 9;
            var aoff = faceOffset[a];
            facelet[axis + 4] = "BFUDRL".charAt(value.getUint8(3 + a * 9));
            for (var i = 0; i < 8; i++) {
              facelet[axis + facePerm[(i + aoff) % 8]] = "BFUDRL".charAt(
                value.getUint8(3 + a * 9 + i + 1)
              );
            }
          }
          var newFacelet = facelet.join("");
          // if (newFacelet != curFacelet) {
          //     console.log('facelet', newFacelet);
          //
          // }
        } else if (msgType === 3) {
          // quaternion
        } else if (msgType === 5) {
          // battery level
          console.log("battery level", toHexVal(value));
          curBatteryLevel = value.getUint8(3);
          while (batteryResolveList.length !== 0) {
            batteryResolveList.shift()(curBatteryLevel);
          }
        } else if (msgType === 7) {
          // offline stats
          console.log("offline stats", toHexVal(value));
        } else if (msgType === 8) {
          // cube type
          console.log("cube type", toHexVal(value));
        }
      }

      function getBatteryLevel() {
        _write.writeValue(new Uint8Array([WRITE_BATTERY]).buffer);
        return new Promise(function (resolve) {
          batteryResolveList.push(resolve);
        });
      }

      return {
        init: init,
        opservs: [SERVICE_UUID],
        getBatteryLevel: getBatteryLevel,
        reset_cube: reset_cube,
      };
    })();
    var MoyuCube = (function () {
      var _server;
      var _service;
      var _read;
      var _write;
      var _turn;
      var _gyro;
      var _debug;

      var faces_state = { D: 0, L: 0, B: 0, R: 0, F: 0, U: 0 };
      var faces_dict = { 0: "D", 1: "L", 2: "B", 3: "R", 4: "F", 5: "U" };

      var UUID_SUFFIX = "-0000-1000-8000-00805f9b34fb";
      var SERVICE_UUID = "00001000" + UUID_SUFFIX;
      var TURN_CHRCT = "00001003" + UUID_SUFFIX;
      var GYRO_CHRCT = "00001004" + UUID_SUFFIX;
      var DEBUG_CHRCT = "00001005" + UUID_SUFFIX;
      var WRITE_CHRCT = "00001001" + UUID_SUFFIX;
      var READ_CHRCT = "00001002" + UUID_SUFFIX;

      function init(device) {
        return device.gatt
          .connect()
          .then(function (server) {
            _server = server;
            return _server.getPrimaryService(SERVICE_UUID);
          })
          .then(function (service) {
            _service = service;
            return _service.getCharacteristic(WRITE_CHRCT);
          })
          .then(function (chrct) {
            _write = chrct;
            return _service.getCharacteristic(TURN_CHRCT);
          })
          .then(function (chrct) {
            _turn = chrct;
            return _turn.startNotifications();
          })
          .then(function () {
            return _turn.addEventListener(
              "characteristicvaluechanged",
              onStateChangedTurn
            );
          })
          .then(function (chrct) {
            _gyro = chrct;
            return _service.getCharacteristic(GYRO_CHRCT);
          })
          .then(function (chrct) {
            _gyro = chrct;
            return _gyro.startNotifications();
          })
          .then(function () {
            return _gyro.addEventListener(
              "characteristicvaluechanged",
              onStateChangedGyro
            );
          })
          .then(function (chrct) {
            _read = chrct;
            return _service.getCharacteristic(READ_CHRCT);
          })
          .then(function (chrct) {
            _read = chrct;
            return _read.startNotifications();
          })
          .then(function () {
            this_App.handle_solve_status("Ready for scrambling");
            return _read.addEventListener(
              "characteristicvaluechanged",
              onStateChangedRead
            );
          })

          .then(function (chrct) {
            _debug = chrct;
            return _service.getCharacteristic(DEBUG_CHRCT);
          })
          .then(function (chrct) {
            _debug = chrct;
            return _debug.startNotifications();
          })
          .then(function () {
            return _debug.addEventListener(
              "characteristicvaluechanged",
              onStateChangedDebug
            );
          })

          .then(function () {
            // var write_value = new Uint8Array([10 | 1 << 4 | 0 << 5]).buffer;
            // _write.
            // return _write.writeValue(write_value).then(console.log("finish"));
            // var write_value = new Uint8Array([10 | (0 << 4) | (1 << 5)]).buffer;
            // console.log(write_value);
            // return _write.writeValue(write_value).then(console.log("finish"));
          });
      }
      function onStateChanged(event) {
        var value = event.target.value;
        parseData(value);
      }
      function onStateChangedTurn(event) {
        var value = event.target.value;
        // console.log("turn");
        parseTurns(value);
      }
      function onStateChangedRead(event) {
        var value = event.target.value;
        console.log("read");
        var array = new Uint8Array(value.buffer);
        console.log(array);
      }
      function onStateChangedGyro(event) {
        var value = event.target.value;
        // console.log("gyro");
        // console.log(value);
      }
      function onStateChangedDebug(event) {
        var value = event.target.value;
        // console.log("debug");
        // console.log(value);
      }

      // function reset_cube() {
      //   return _write
      //     .writeValue(new Uint8Array([WRITE_STATE]).buffer)
      //     .then(console.log("finish"));
      // }
      function newMoves(face_turned) {
        const cube_moves_new = [...this_App.state.cube_moves];
        const cube_moves_time_new = [...this_App.state.cube_moves_time];
        if (cube_moves_new.length === 0) {
          this_App.handle_solve_status("Scrambling");
        }
        if (this_App.state.solve_status == "Memo") {
          this_App.handle_solve_status("Solving");
        }
        var move_applied;
        if (faces_state[face_turned] == 90) {
          move_applied = face_turned;
          faces_state[face_turned] = 0;
        } else if (faces_state[face_turned] == -90) {
          move_applied = face_turned + "'";
          faces_state[face_turned] = 0;
        }
        cube_moves_new.push(move_applied);
        cube_moves_time_new.push(Date.now());
        this_App.setState({ cube_moves: cube_moves_new });
        this_App.setState({ cube_moves_time: cube_moves_time_new });
        this_App.handle_moves_to_show(cube_moves_new);
      }

      function parseTurns(value) {
        var array = new Uint8Array(value.buffer);
        var number_of_turns = array[0];
        var face_turned;
        var turn_direction;
        for (var i = 0; i < number_of_turns; i++) {
          face_turned = faces_dict[array[5 + i * 6]];
          turn_direction = array[6 + i * 6] == 220 ? -10 : 10;
          faces_state[face_turned] += turn_direction;
          if (faces_state[face_turned] % 90 == 0) {
            newMoves(face_turned);
          }
        }
      }

      function parseData(value) {
        const cube_moves_new = [...this_App.state.cube_moves];
        const cube_moves_time_new = [...this_App.state.cube_moves_time];
        if (cube_moves_new.length === 0) {
          this_App.handle_solve_status("Scrambling");
        }
        if (this_App.state.solve_status == "Memo") {
          this_App.handle_solve_status("Solving");
        }
        // cube_moves_new.push("URFDLB".charAt(axis) + " 2'".charAt(power));
        cube_moves_time_new.push(Date.now());
        this_App.setState({ cube_moves: cube_moves_new });
        this_App.setState({ cube_moves_time: cube_moves_time_new });
        this_App.handle_moves_to_show(cube_moves_new);

        // console.log(this_App.state.cube_moves.join(" "));
        // document.getElementById("moves_print").textContent = this.state.cube_moves.join(' ')
      }

      return {
        init: init,
        opservs: [SERVICE_UUID],
        // reset_cube: reset_cube,
      };
    })();
    function init() {
      return this_App.connectGanCubeDirect();
    }

    function newMovesNotation(move) {
      console.log("[jbld] newMovesNotation", move);
        const cube_moves_new = [...this_App.state.cube_moves];
        const cube_moves_time_new = [...this_App.state.cube_moves_time];

        if (cube_moves_new.length === 0) {
          this_App.handle_solve_status("Scrambling");
        }
        if (this_App.state.solve_status == "Memo") {
          this_App.handle_solve_status("Solving");
        }

        cube_moves_new.push(move);
        cube_moves_time_new.push(Date.now());

        this_App.setState({ cube_moves: cube_moves_new });
        this_App.setState({ cube_moves_time: cube_moves_time_new });
        this_App.handle_moves_to_show(cube_moves_new);
    }

    function connectBridge() {
        const ws = new WebSocket(`ws://host.docker.internal:17433`);

        ws.onmessage = (e) => {
          console.log("[bridge] raw", e.data);

          let msg;
          try {
            msg = JSON.parse(e.data);
          } catch {
            console.log("[bridge] non-json message");
            return;
          }

          console.log("[bridge] parsed", msg);

          if (msg.type === "move") {
            console.log("[bridge] applying move", msg.move);
            newMovesNotation(msg.move); // no R2 expansion for now
          }
        };


        console.log("[bridge] trying", `ws://${window.location.hostname}:17433`);
        ws.onopen = () => console.log("[bridge] connected");
        ws.onclose = () => console.log("[bridge] closed");
        ws.onerror = (e) => console.log("[bridge] error", e);


        ws.onopen = () => {
          console.log("[bridge] connected");
          this_App.handle_solve_status("Connected");
        };

        ws.onmessage = (e) => {
          const msg = JSON.parse(e.data);
          if (msg.type === "move") {
            const m = msg.move;

            // Handle double turns like "R2" by pushing twice
            if (m && m.endsWith("2")) {
              const base = m.slice(0, -1); // "R", "U'", etc (usually no prime with 2, but safe)
              newMovesNotation(base);
              newMovesNotation(base);
            } else {
              newMovesNotation(m);
            }
          }
        };

        ws.onclose = () => console.log("[bridge] closed");
        ws.onerror = (err) => console.log("[bridge] error", err);

        return ws;
    }

    init();
  };
}
export default App;
