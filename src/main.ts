import './styles.css';
import { loadAllState, registerOnStateSaved, state } from './state';
import { STORAGE_KEYS } from './storage';
import { initResizers } from './modules/resizers';
import {
  closeDriveMenu,
  closeSettingsMenu,
  initUiChrome,
  setUiHooks,
  showBanner,
  showCompactStatus,
  switchBankSubTab,
  switchTab,
  toggleApiKeyVisibility,
  toggleDriveMenu,
  toggleEditorPane,
  toggleSettingsMenu,
  toggleTheme,
  updateBadges,
} from './modules/ui';
import {
  adjustLiveZoom,
  renderAllVisibleTikz,
  renderLivePreviewNow,
  renderTikzByHash,
  setEditorReader,
  toggleLiveSolutions,
} from './modules/latexPreview';
import {
  applyAllStagingToBank,
  clearStagingQueue,
  DEFAULT_GEMINI_MODEL,
  dismissDuplicateFlag,
  handleStagingFiles,
  moveBankToStaging,
  onToggleIdIssuesCheckbox,
  onToggleOnlyDupsCheckbox,
  quickScanId6Issues,
  readDroppedFilesRecursive,
  removeStagingDuplicates,
  removeStagingItem,
  renderStaging,
  runAiAudit,
  saveApiKey,
  saveModel,
  scanStagingDuplicates,
  setStagingFilterMode,
  showAllStagingItems,
  showMoreStagingItems,
  stopDuplicateScan,
  updateStagingSuggestedId,
} from './modules/aiAudit';
import {
  backupBankJson,
  clearBank,
  copyPreviewedQuestion,
  deleteBankItem,
  exportAllGrouped,
  exportSelectedCart,
  handleFiles,
  importFromPaste,
  loadSampleData,
  renderBank,
  restoreBankJson,
  selectBankPreview,
  sendPreviewedToEditor,
  sendPreviewedToStaging,
  setActiveGroup,
  setBankEditorBridge,
  setBankPreviewMode,
  showAllBankItems,
  showMoreBankItems,
  toggleSelect,
} from './modules/bank';
import {
  addMatrixRow,
  compilePdfOnline,
  exportAnswerKeyCsv,
  exportAnswerKeyLatex,
  exportAnswerKeyXlsx,
  exportBubbleSheetTex,
  exportExamsBundleZip,
  exportGeneratedExams,
  extractMatrixFromFile,
  generateExams,
  loadMatrixJson,
  removeMatrixRow,
  renderGeneratedExams,
  renderMatrix,
  saveMatrixJson,
  updateMatrixCell,
} from './modules/matrix';
import {
  clearProjectFileSearch,
  closeAllEditorTabs,
  closeEditorLint,
  closeEditorTab,
  closeFileContextMenu,
  closeProjectImageModal,
  collapseAllProjectFolders,
  compileEditorLatex,
  createNewProjectFile,
  deleteProjectFile,
  deleteProjectFolder,
  downloadActiveFile,
  downloadPreviewedImage,
  downloadProjectFileByPath,
  downloadProjectZip,
  duplicateProjectFile,
  expandAllProjectFolders,
  getEditorSnapshot,
  initEditorShortcuts,
  initFilePaneEnhancements,
  insertEditorSnippet,
  insertInputRef,
  insertPreviewedImageTex,
  insertRawTexIntoEditor,
  jumpEditorToLine,
  jumpToFileAndLine,
  loadActiveFileIntoEditor,
  loadSampleIntoEditor,
  onTexBackendChange,
  onTexCompilerChange,
  openEditorSearch,
  openFileContextMenu,
  openFileInEditor,
  openFolderContextMenu,
  refreshLocalBridgeIndicator,
  renameProjectFile,
  renderProjectFileList,
  resetEditorCache,
  resetProjectToNew,
  runEditorLint,
  selectProjectFile,
  setMainFile,
  setPreviewMode,
  toggleEditorComment,
  toggleProjectFolder,
  updateCursorInfo,
  uploadProjectFiles,
} from './modules/editor';
import {
  initDriveSync,
  saveGDriveAutoSync,
  saveGDriveLiveSync,
  scheduleDriveAutoSync,
  setDriveHooks,
  signInGoogleDrive,
  signOutGoogleDrive,
  syncPullFromDrive,
  syncPushToDrive,
} from './modules/drive';
import {
  closeSimilarModal,
  copySimilarGenerated,
  insertSimilarBankItem,
  insertSimilarToEditor,
  openSimilarModal,
  renderSimilarBankSearch,
  runGenerateSimilarAi,
  saveSimilarToBank,
  setSimilarEditorBridge,
  switchSimilarModalTab,
  viewSimilarBankItem,
} from './modules/similar';
import {
  applyTemplateToEditor,
  copyActiveTemplate,
  filterTemplates,
  previewTemplate,
  renderTemplates,
  setTemplateAppliedHook,
  useActiveTemplate,
} from './modules/templates';
import {
  addTrendId6ToMatrix,
  initAutoToanMathPanel,
  loadAutoToanMathExamsOnly,
  loadAutoToanMathStats,
  openAutoToanMathExamInEditor,
  saveAutoToanMathRepo,
  setAutoToanMathEditorBridge,
  syncFromAutoToanMath,
  toggleAutoToanMathExams,
} from './modules/autoToanMath';
import {
  closeTikzModal,
  copyTikzSnippetById,
  filterTikzCategory,
  insertTikzSnippetById,
  openTikzModal,
  renderTikzGallery,
  setTikzInsertHandler,
} from './modules/tikzSnippets';
import {
  closeOcrModal,
  copyOcrOutput,
  handleOcrFile,
  importOcrToBank,
  initOcrPasteListener,
  insertOcrToEditor,
  openOcrModal,
  renderOcrPreview,
  runOcrConvert,
  setOcrHooks,
} from './modules/ocrImport';
import {
  applyLegacyMapAndDownloadTex,
  applyLegacyMapToBank,
  clearLegacyMap,
  exportLegacyMapJson,
  extractLegacyIdsFromBank,
  handleLegacyMapFile,
  handleLegacyTexUpload,
  loadSavedLegacyMap,
  parseLegacyMapText,
  removeLegacyMapRow,
  renderLegacyMapTable,
  setId6MigrateHook,
  updateLegacyMapRow,
} from './modules/id6Migrate';
import {
  closeFolderScanPanel,
  forgetSavedFolder,
  handleFallbackScanInput,
  importSelectedScannedFiles,
  initFolderScanner,
  openScannedFileInEditor,
  pickAndScanFolder,
  renderFolderScanList,
  rescanSavedFolder,
  selectAllScannedFiles,
  setFolderScannerHooks,
  stopFolderScan,
  toggleScannedFile,
} from './modules/folderScanner';

// ===== Wire cross-module hooks cleanly (no circular imports) =====
registerOnStateSaved(scheduleDriveAutoSync);
setEditorReader(getEditorSnapshot);
setBankEditorBridge(insertRawTexIntoEditor);
setSimilarEditorBridge(insertRawTexIntoEditor);
setAutoToanMathEditorBridge((files) => uploadProjectFiles(files, false));
setTikzInsertHandler(insertEditorSnippet);
setOcrHooks({
  onInsertEditor: insertRawTexIntoEditor,
  onBankUpdated: renderBank,
});
setId6MigrateHook(renderBank);
setFolderScannerHooks({
  onBankUpdated: renderBank,
  onOpenInEditor: (projFile) => {
    const f = new File([projFile.content], projFile.path.split('/').pop() || 'scan.tex', {
      type: 'text/plain',
    });
    void uploadProjectFiles([f], false).then(() => switchTab('editor'));
  },
});
setTemplateAppliedHook(() => {
  resetEditorCache();
  renderProjectFileList();
  loadActiveFileIntoEditor();
});
setUiHooks({
  onRenderBank: renderBank,
  onRenderStaging: renderStaging,
  onRenderMigrate: () => void renderLegacyMapTable(),
  onRenderMatrix: renderMatrix,
  onRenderTemplates: renderTemplates,
  onEnterEditor: () => {
    updateCursorInfo();
    renderLivePreviewNow();
  },
});
setDriveHooks({
  onDataPulled: () => {
    resetEditorCache();
    renderBank();
    renderStaging();
    renderMatrix();
    renderProjectFileList();
    loadActiveFileIntoEditor();
  },
});

// ===== PWA Install Prompt =====
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e as BeforeInstallPromptEvent;
  document.getElementById('btn-install-pwa')?.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.getElementById('btn-install-pwa')?.classList.add('hidden');
  showBanner(
    'success',
    'Đã cài đặt <b>DangMath</b> thành ứng dụng desktop! Bạn có thể mở trực tiếp từ Desktop / Start Menu.'
  );
});

async function triggerPwaInstall(): Promise<void> {
  if (!deferredInstallPrompt) {
    alert(
      'Trình duyệt chưa bật hộp thoại cài nhanh (có thể bạn đang mở trong Google Sites hoặc đã cài sẵn).\n\nCách cài trực tiếp:\n1. Mở thẳng đường link GitHub Pages / Netlify bằng Chrome hoặc Edge.\n2. Bấm biểu tượng màn hình có mũi tên tải xuống (Install) ở góc phải thanh địa chỉ.'
    );
    return;
  }
  await deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  if (outcome === 'accepted') {
    deferredInstallPrompt = null;
    document.getElementById('btn-install-pwa')?.classList.add('hidden');
  }
}

// ===== Expose handlers for HTML inline event attributes =====
Object.assign(window, {
  switchTab,
  switchBankSubTab,
  toggleEditorPane,
  toggleSettingsMenu,
  closeSettingsMenu,
  toggleDriveMenu,
  closeDriveMenu,
  toggleApiKeyVisibility,
  toggleTheme,
  triggerPwaInstall,
  saveApiKey,
  saveModel,

  // Bank
  handleFiles,
  importFromPaste,
  loadSampleData,
  clearBank,
  backupBankJson,
  restoreBankJson: (file: File | null) => restoreBankJson(file, renderMatrix),
  renderBank,
  setActiveGroup,
  selectBankPreview,
  setBankPreviewMode,
  copyPreviewedQuestion,
  sendPreviewedToEditor,
  sendPreviewedToStaging,
  deleteBankItem,
  toggleSelect,
  showMoreBankItems,
  showAllBankItems,
  exportAllGrouped,
  exportSelectedCart,

  // AI Audit & Duplicate
  handleStagingFiles,
  clearStagingQueue,
  moveBankToStaging: () => moveBankToStaging(renderBank),
  applyAllStagingToBank: () => applyAllStagingToBank(renderBank),
  runAiAudit,
  quickScanId6Issues,
  setStagingFilterMode,
  onToggleIdIssuesCheckbox,
  onToggleOnlyDupsCheckbox,
  scanStagingDuplicates,
  stopDuplicateScan,
  showMoreStagingItems,
  showAllStagingItems,
  dismissDuplicateFlag,
  removeStagingDuplicates,
  removeStagingItem,
  updateStagingSuggestedId,
  renderStaging,

  // Matrix & Exam Shuffler
  extractMatrixFromFile,
  addMatrixRow,
  saveMatrixJson,
  loadMatrixJson,
  updateMatrixCell,
  removeMatrixRow,
  generateExams,
  renderGeneratedExams,
  exportGeneratedExams,
  exportAnswerKeyCsv,
  exportAnswerKeyLatex,
  exportAnswerKeyXlsx,
  exportBubbleSheetTex,
  exportExamsBundleZip,
  compilePdfOnline,

  // CodeMirror 6 Editor, Linter & Project ZIP
  compileEditorLatex,
  runEditorLint,
  closeEditorLint,
  onTexCompilerChange,
  onTexBackendChange,
  jumpToFileAndLine,
  insertEditorSnippet,
  toggleEditorComment,
  openEditorSearch,
  loadSampleIntoEditor,
  openFileInEditor,
  downloadActiveFile,
  downloadProjectZip,
  renderProjectFileList,
  createNewProjectFile,
  uploadProjectFiles,
  selectProjectFile,
  setMainFile,
  deleteProjectFile,
  deleteProjectFolder,
  renameProjectFile,
  duplicateProjectFile,
  downloadProjectFileByPath,
  insertInputRef,
  expandAllProjectFolders,
  collapseAllProjectFolders,
  clearProjectFileSearch,
  resetProjectToNew,
  openFileContextMenu,
  openFolderContextMenu,
  closeFileContextMenu,
  closeProjectImageModal,
  insertPreviewedImageTex,
  downloadPreviewedImage,
  toggleProjectFolder,
  closeEditorTab,
  closeAllEditorTabs,
  setPreviewMode,
  adjustLiveZoom,
  toggleLiveSolutions,
  jumpEditorToLine,
  renderTikzByHash,
  renderAllVisibleTikz,

  // TikZ Snippet Gallery
  openTikzModal,
  closeTikzModal,
  filterTikzCategory,
  renderTikzGallery,
  insertTikzSnippetById,
  copyTikzSnippetById,

  // Image/PDF -> LaTeX OCR
  openOcrModal,
  closeOcrModal,
  handleOcrFile,
  runOcrConvert,
  renderOcrPreview,
  insertOcrToEditor,
  importOcrToBank,
  copyOcrOutput,

  // Legacy ID6 -> New ID6 Migration
  parseLegacyMapText,
  handleLegacyMapFile,
  handleLegacyTexUpload,
  extractLegacyIdsFromBank,
  updateLegacyMapRow,
  removeLegacyMapRow,
  exportLegacyMapJson,
  clearLegacyMap,
  applyLegacyMapToBank,
  applyLegacyMapAndDownloadTex,

  // Google Drive
  signInGoogleDrive,
  signOutGoogleDrive,
  syncPushToDrive,
  syncPullFromDrive,
  saveGDriveAutoSync,
  saveGDriveLiveSync,

  // Similar Modal
  openSimilarModal,
  closeSimilarModal,
  switchSimilarModalTab,
  runGenerateSimilarAi,
  copySimilarGenerated,
  insertSimilarToEditor,
  saveSimilarToBank,
  renderSimilarBankSearch,
  insertSimilarBankItem,
  viewSimilarBankItem,

  // Templates
  filterTemplates,
  previewTemplate,
  copyActiveTemplate,
  useActiveTemplate,
  applyTemplateToEditor,

  // auto-toanmath Sync & Trends
  saveAutoToanMathRepo,
  syncFromAutoToanMath,
  toggleAutoToanMathExams,
  loadAutoToanMathExamsOnly,
  openAutoToanMathExamInEditor,
  loadAutoToanMathStats,
  addTrendId6ToMatrix,

  // Folder Scanner (.tex)
  pickAndScanFolder,
  rescanSavedFolder,
  forgetSavedFolder,
  stopFolderScan,
  closeFolderScanPanel,
  handleFallbackScanInput,
  renderFolderScanList,
  toggleScannedFile,
  selectAllScannedFiles,
  importSelectedScannedFiles,
  openScannedFileInEditor,
});

// ===== Bootstrap Application =====
async function bootstrap(): Promise<void> {
  initUiChrome();
  initResizers();
  initEditorShortcuts();
  initFilePaneEnhancements();
  initAutoToanMathPanel();
  initOcrPasteListener();
  loadSavedLegacyMap();
  void initFolderScanner();

  await loadAllState();

  const savedKey = localStorage.getItem(STORAGE_KEYS.apiKey) || '';
  const apiKeyEl = document.getElementById('gemini-api-key') as HTMLInputElement | null;
  if (apiKeyEl && savedKey) apiKeyEl.value = savedKey;

  const modelSelect = document.getElementById('gemini-model') as HTMLSelectElement | null;
  if (modelSelect) {
    const savedModel = localStorage.getItem(STORAGE_KEYS.model);
    const validModels = Array.from(modelSelect.options).map((o) => o.value);
    const activeModel = savedModel && validModels.includes(savedModel) ? savedModel : DEFAULT_GEMINI_MODEL;
    modelSelect.value = activeModel;
    localStorage.setItem(STORAGE_KEYS.model, activeModel);
  }

  updateBadges();
  renderMatrix();
  renderBank();
  renderStaging();
  renderProjectFileList();
  loadActiveFileIntoEditor();
  void refreshLocalBridgeIndicator();
  initDriveSync();

  const dz = document.getElementById('drop-zone');
  if (dz) {
    ['dragenter', 'dragover'].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.add('border-indigo-500', 'bg-indigo-100/50');
      })
    );
    ['dragleave', 'drop'].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.remove('border-indigo-500', 'bg-indigo-100/50');
      })
    );
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('border-indigo-500', 'bg-indigo-100/50');
      void readDroppedFilesRecursive(e.dataTransfer).then((files) => {
        if (files.length) void handleFiles(files);
      });
    });
  }

  const aiDz = document.getElementById('ai-drop-zone');
  if (aiDz) {
    aiDz.addEventListener('dragover', (e) => {
      e.preventDefault();
      aiDz.classList.add('border-amber-500');
    });
    aiDz.addEventListener('dragleave', () => aiDz.classList.remove('border-amber-500'));
    aiDz.addEventListener('drop', (e) => {
      e.preventDefault();
      aiDz.classList.remove('border-amber-500');
      void readDroppedFilesRecursive(e.dataTransfer).then((files) => {
        if (files.length) void handleStagingFiles(files);
      });
    });
  }

  switchTab('editor');

  if (state.bank.length > 0 || state.staging.length > 0) {
    showCompactStatus(`Đã khôi phục ${state.bank.length} câu hỏi`);
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Không thể đăng ký Service Worker:', err);
      });
    });
  }
}

void bootstrap();
