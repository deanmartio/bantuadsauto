import { useState, useCallback, useEffect, useRef } from 'react';
import Header from './components/Header';
import TopFields from './components/TopFields';
import AdTable from './components/AdTable';
import ReviewScreen from './components/ReviewScreen';
import SuccessScreen from './components/SuccessScreen';
import { fieldId, getIssues } from './utils/validation';
import { useFolderChecks } from './utils/folderService';
import SidePanel from './components/SidePanel';
import { Icon } from './components/ui';
import { generateExportZip, bytesToBase64, getSubmissionSummary } from './utils/zipGenerator';
import { submitToKawanBantu } from './utils/submitService';
import { newItem } from './utils/driveUtils';

const STORAGE_KEY = 'bantuads_form_draft';
// Set for as long as this browser tab lives (it survives a reload, not a new tab or visit).
const TAB_KEY = 'bantuads_tab_open';
let nextId = 1;

function createEmptyRow() {
  return {
    id: nextId++,
    adName: '',
    campaignLink: '',
    // One list of links: Drive files/folders and existing IG/FB posts, in any mix (see driveUtils).
    items: [],
    primaryText: '',
    headline: '',
  };
}

// Bring drafts saved by older versions of the form up to the current row shape.
function migrateRow(row) {
  // Before Nov 2026 a card was either Drive files ("creatives") or posts ("postLinks"), never both.
  if (!row.items) {
    const { source, creatives, postLinks, postLink, postCollab, ...rest } = row;
    const items = source === 'post'
      ? (postLinks || [postLink || '']).map((link, i) => ({ ...newItem(), link: link || '', collab: Boolean(postCollab?.[i]) }))
      : (creatives || [newItem()]).map(c => ({ ...newItem(), ...c }));
    row = { ...rest, items: items.filter(i => i.link.trim()) };
  }
  // Drafts from before multi-variant primary text/headline was removed.
  if (row.primaryTexts || row.headlines) {
    const { primaryTexts, headlines, ...rest } = row;
    row = {
      ...rest,
      primaryText: row.primaryText ?? primaryTexts?.find(t => t.trim()) ?? '',
      headline: row.headline ?? headlines?.find(h => h.trim()) ?? '',
    };
  }
  return { primaryText: '', headline: '', ...row };
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // A form that was already sent only stays in edit mode in the tab it was sent from.
    // Coming back later (new tab, new visit) means a new submission, so start blank;
    // otherwise sending would replace the earlier submission in the tracker.
    if (parsed.sentAs && !sessionStorage.getItem(TAB_KEY)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    if (parsed.adRows?.length) {
      let rows = parsed.adRows.map(migrateRow);
      // Versions before Dec 2026 could give two cards the same id when "Tambah Iklan" was
      // clicked quickly. Cards sharing an id confuse the screen: some are not drawn at all,
      // yet still count (a lone card numbered 18, with 17 "belum lengkap" ads nobody can see).
      // Cards with nothing typed in them carry no work, so drop them while any card has content.
      const filled = rows.filter(r => !isBlankRow(r));
      if (filled.length) rows = filled;
      else rows = rows.slice(0, 1);
      // Fresh, unique ids every load; they only live in this browser.
      parsed.adRows = rows.map((r, i) => ({ ...r, id: i + 1 }));
      nextId = rows.length + 1;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isBlankRow(row) {
  return !row.adName?.trim() && !row.campaignLink?.trim() && !(row.items || []).some(i => i.link?.trim())
    && !row.primaryText?.trim() && !row.headline?.trim();
}

function saveDraft(ngoName, igHandle, adRows, sentAs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ngoName, igHandle, adRows, sentAs }));
  } catch { /* quota exceeded — fail silently */ }
}

export default function App() {
  const [draft] = useState(() => {
    const d = loadDraft();
    try { sessionStorage.setItem(TAB_KEY, '1'); } catch { /* storage blocked */ }
    return d;
  });
  const [confirmNew, setConfirmNew] = useState(false); // "Buat Submission Baru" asked once before clearing
  const [confirmReset, setConfirmReset] = useState(false); // "Reset Form" asked once before clearing
  const [screen, setScreen] = useState('form');
  const [ngoName, setNgoName] = useState(draft?.ngoName ?? '');
  const [igHandle, setIgHandle] = useState(draft?.igHandle ?? ''); // NGO's Instagram, as typed
  const [adRows, setAdRows] = useState(() => draft?.adRows ?? [createEmptyRow()]);
  const [exportedFiles, setExportedFiles] = useState(null); // { zipFilename, xlsxFilename, pyFilename }
  const [submission, setSubmission] = useState(null); // { submissionId, receivedAt } after "Kirim ke KawanBantu"
  const lastZipRef = useRef(null); // the ZIP already downloaded, reused when re-sending after a failure
  const [showIssues, setShowIssues] = useState(false); // field-level errors appear after the first "Lanjut" attempt
  // Submission this draft was already sent as. Editing and re-sending replaces it in the tracker.
  const [sentAs, setSentAs] = useState(draft?.sentAs ?? null);
  const [collapsedIds, setCollapsedIds] = useState(() => new Set());
  const [activeRowId, setActiveRowId] = useState(null); // the card being edited; the side panel follows it

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  // Auto-save draft on every change
  useEffect(() => {
    saveDraft(ngoName, igHandle, adRows, sentAs);
  }, [ngoName, igHandle, adRows, sentAs]);

  function handleTopChange(field, value) {
    if (field === 'ngoName') setNgoName(value);
    if (field === 'igHandle') setIgHandle(value);
  }

  const handleUpdateRow = useCallback((index, updatedRow) => {
    setAdRows(prev => prev.map((r, i) => i === index ? updatedRow : r));
  }, []);

  // Ticked on the review screen: @kawanbantu is invited as collaborator on this Instagram post.
  const setCollab = useCallback((rowId, itemIndex, value) => {
    setAdRows(prev => prev.map(r => r.id !== rowId ? r : {
      ...r,
      items: r.items.map((item, i) => i === itemIndex ? { ...item, collab: value } : item),
    }));
  }, []);

  const handleDeleteRow = useCallback((index) => {
    setAdRows(prev => prev.filter((_, i) => i !== index));
  }, []);

  const handleAddRow = useCallback(() => {
    // Never reuse an id that is already on screen, however fast the button is pressed.
    nextId = Math.max(nextId, ...adRows.map(r => r.id + 1));
    const row = createEmptyRow();
    setAdRows(prev => [...prev, row]);
    setActiveRowId(row.id);
    requestAnimationFrame(() => document.getElementById(`kartu-${row.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [adRows]);

  useFolderChecks(); // folder answers change the list of problems below
  const issues = getIssues(ngoName, adRows, igHandle);
  const igIssue = issues.find(i => i.id === fieldId.igHandle());
  const hasErrors = issues.length > 0;

  const currentRowId = adRows.some(r => r.id === activeRowId) ? activeRowId : adRows[0]?.id;

  // Ledger line clicked: open that card, bring it into view, make it the active one.
  function jumpToRow(rowId) {
    setActiveRowId(rowId);
    if (collapsedIds.has(rowId)) toggleCollapse(rowId);
    requestAnimationFrame(() => document.getElementById(`kartu-${rowId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function toggleCollapse(rowId) {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
      return next;
    });
  }

  // Open the ad that holds the field (if collapsed), then scroll to it and focus it.
  function jumpTo(issue) {
    if (issue.rowId != null && collapsedIds.has(issue.rowId)) toggleCollapse(issue.rowId);
    requestAnimationFrame(() => {
      const el = issue.id && document.getElementById(issue.id);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus({ preventScroll: true });
    });
  }

  function handleContinue() {
    if (hasErrors) {
      setShowIssues(true);
      jumpTo(issues[0]);
      return;
    }
    setScreen('review');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleExport() {
    const { blob: zipBlob, filename: zipFilename, xlsxFilename, pyFilename } = await generateExportZip(ngoName, adRows, igHandle);

    triggerDownload(zipBlob, zipFilename);

    setExportedFiles({ zipFilename, xlsxFilename, pyFilename });
    setSubmission(null);
    setScreen('success');
  }

  // Always does both: downloads the ZIP (the NGO's backup copy) and sends it to KawanBantu.
  // A retry re-sends the same ZIP without downloading it again. Throws a user-readable error.
  // onStage reports progress to the review screen: 'prepare' -> 'upload' -> 'done'.
  async function handleSubmit({ retry = false, onStage = () => {} } = {}) {
    let zip = retry ? lastZipRef.current : null;
    if (!zip) {
      onStage('prepare');
      zip = await generateExportZip(ngoName, adRows, igHandle);
      lastZipRef.current = zip;
      triggerDownload(zip.blob, zip.filename);
    }
    onStage('upload', zip.bytes.length);
    setExportedFiles({ zipFilename: zip.filename, xlsxFilename: zip.xlsxFilename, pyFilename: zip.pyFilename });
    const result = await submitToKawanBantu({
      ngoName: ngoName.trim(),
      submissionDate: zip.submissionDate,
      adCount: zip.adCount,
      mode: zip.mode,
      postLinks: zip.postLinks,
      zipName: zip.filename.replace(/[/\\:*?"<>|]/g, '_'), // same characters a browser download would replace
      zipBase64: bytesToBase64(zip.bytes),
      replacesSubmissionId: sentAs?.submissionId || undefined,
    });
    onStage('done');
    lastZipRef.current = null;
    const sent = { submissionId: result.submissionId, receivedAt: result.receivedAt, replaced: sentAs?.submissionId || null };
    setSubmission(sent);
    setSentAs(sent); // the draft stays, so the NGO can still edit and re-send
    setScreen('success');
  }

  // Sending failed but the ZIP is already downloaded: the NGO sends it via WhatsApp instead.
  function handleContinueWithoutSend() {
    lastZipRef.current = null;
    setSubmission(null);
    setScreen('success');
  }

  async function handleReDownload() {
    const { blob: zipBlob, filename: zipFilename } = await generateExportZip(ngoName, adRows, igHandle);
    triggerDownload(zipBlob, zipFilename);
  }

  function handleStartOver() {
    nextId = 1;
    setNgoName('');
    setIgHandle('');
    setAdRows([createEmptyRow()]);
    setExportedFiles(null);
    setSubmission(null);
    setSentAs(null);
    setShowIssues(false);
    setCollapsedIds(new Set());
    setConfirmNew(false);
    setConfirmReset(false);
    setActiveRowId(null);
    localStorage.removeItem(STORAGE_KEY);
    setScreen('form');
  }

  const totalAds = getSubmissionSummary(adRows).adCount;

  return (
    <div className="min-h-screen bg-paper">
      <Header screen={screen} />

      <main className="max-w-7xl mx-auto px-4 sm:px-8 pt-6 pb-16">
        {screen === 'form' && (
          <>
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_420px] lg:gap-9 items-start">
              <div className="flex flex-col gap-6 min-w-0">
                <div className="max-w-3xl">
                  <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                    <h1 className="text-[2rem] sm:text-[2.5rem] leading-[1.05] font-extrabold text-ink tracking-[-0.035em]">Submission Iklan</h1>
                    {!confirmReset && (
                      <button type="button" onClick={() => setConfirmReset(true)} className="btn-ghost !py-2 !px-3 text-sm">
                        <Icon name="reset" /> Reset Form
                      </button>
                    )}
                  </div>
                  <p className="text-[15px] text-ink-soft mt-3 leading-relaxed max-w-xl">
                    Satu iklan untuk satu cerita; setiap video, gambar atau postingan di dalamnya jadi 1 iklan di Meta.
                  </p>
                  {confirmReset && (
                    <div className="leaf mt-4 px-5 py-4" role="alertdialog" aria-label="Reset form">
                      <p className="text-sm text-ink leading-relaxed">
                        Semua isi form dihapus dan kembali seperti awal. Submission yang sudah terkirim tetap aman di tim KawanBantu.
                      </p>
                      <div className="flex flex-wrap gap-2 mt-2.5">
                        <button type="button" onClick={handleStartOver} className="btn-primary !py-2 !px-4 text-sm">
                          Ya, reset form
                        </button>
                        <button type="button" onClick={() => setConfirmReset(false)} className="btn-ghost !py-2 !px-4 text-sm">
                          Batal
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {sentAs && (
                  <div className="leaf flex items-start gap-3 px-5 py-4" role="status">
                    <Icon name="info" className="w-5 h-5 text-plum-deep mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-ink leading-relaxed">
                        Kamu sedang mengedit submission <span className="font-mono font-medium">{sentAs.submissionId}</span> yang sudah terkirim.
                        Kalau dikirim lagi, versi baru ini yang dipakai tim KawanBantu.
                      </p>
                      {confirmNew ? (
                        <div className="mt-3 border-t border-line pt-3">
                          <p className="text-sm text-ink leading-relaxed">
                            Form akan dikosongkan. Submission <span className="font-mono">{sentAs.submissionId}</span> tetap aman di tim KawanBantu.
                          </p>
                          <div className="flex flex-wrap gap-2 mt-2.5">
                            <button type="button" onClick={handleStartOver} className="btn-primary !py-2 !px-4 text-sm">
                              Ya, kosongkan form
                            </button>
                            <button type="button" onClick={() => setConfirmNew(false)} className="btn-ghost !py-2 !px-4 text-sm">
                              Batal
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2.5">
                          <p className="text-[13px] text-ink-soft">Mau kirim kampanye lain?</p>
                          <button type="button" onClick={() => setConfirmNew(true)} className="btn-secondary !py-2 !px-4 text-sm mt-2">
                            <Icon name="plus" /> Buat Submission Baru
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <TopFields
                  ngoName={ngoName}
                  igHandle={igHandle}
                  onChange={handleTopChange}
                  error={showIssues && !ngoName.trim() ? 'Nama NGO wajib diisi.' : null}
                  igError={showIssues && igIssue ? igIssue.message : null}
                />
                <AdTable
                  adRows={adRows}
                  issues={issues}
                  showIssues={showIssues}
                  collapsedIds={collapsedIds}
                  activeRowId={currentRowId}
                  onActivate={setActiveRowId}
                  onToggleCollapse={toggleCollapse}
                  onUpdate={handleUpdateRow}
                  onDelete={handleDeleteRow}
                  onAdd={handleAddRow}
                />
              </div>
              <aside className="lg:sticky lg:top-5 lg:flex lg:flex-col lg:max-h-[calc(100vh-2.5rem)]" aria-label="Pratinjau, rincian iklan dan kirim">
                <SidePanel
                  ngoName={ngoName}
                  adRows={adRows}
                  activeRowId={currentRowId}
                  onJump={jumpToRow}
                  ads={totalAds}
                  issues={issues}
                  showIssues={showIssues && hasErrors}
                  onContinue={handleContinue}
                  onJumpIssue={jumpTo}
                />
              </aside>
            </div>
          </>
        )}

        {screen === 'review' && (
          <ReviewScreen
            ngoName={ngoName}
            igHandle={igHandle}
            adRows={adRows}
            onBack={() => setScreen('form')}
            onExport={handleExport}
            onSubmit={handleSubmit}
            onContinueWithoutSend={handleContinueWithoutSend}
            onSetCollab={setCollab}
          />
        )}

        {screen === 'success' && (
          <SuccessScreen
            ngoName={ngoName}
            igHandle={igHandle}
            exportedFiles={exportedFiles}
            submission={submission}
            onStartOver={handleStartOver}
            onEdit={() => { setShowIssues(false); setScreen('form'); }}
            onReDownload={handleReDownload}
          />
        )}
      </main>
    </div>
  );
}
