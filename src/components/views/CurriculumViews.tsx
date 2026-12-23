import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  ScanText,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import type {
  ClassLevel,
  CurriculumDocument,
  CurriculumTopic,
  ExtractionJob,
  MenuId,
  Subject,
} from '../../types';
import { PdfPagePreview } from '../PdfPagePreview';

async function downloadWithAuth(url: string, schoolId: number, fallbackFilename: string) {
  const res = await authFetch(url, { headers: { 'x-school-id': String(schoolId) } });
  if (!res.ok) throw new Error('Download failed');
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function CurriculumUploadView({
  schoolId,
  documents,
  nerdcAssetAvailable,
  onRefresh,
  onNavigate,
}: {
  schoolId: number;
  documents: CurriculumDocument[];
  nerdcAssetAvailable: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (menu: MenuId) => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState('School Scheme');
  const [uploading, setUploading] = useState(false);
  const [importingNerdc, setImportingNerdc] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<CurriculumDocument | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    const oversized = selected.filter((f) => f.size > 30 * 1024 * 1024);
    if (oversized.length > 0) {
      setFeedback(
        `File "${oversized[0].name}" exceeds the 30 MB per-file upload limit. Split large PDFs under 30 MB or use the built-in NERDC importer.`,
      );
      setFiles(selected.filter((f) => f.size <= 30 * 1024 * 1024));
      return;
    }
    setFeedback(null);
    setFiles(selected);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (files.length === 0) return;
    setUploading(true);
    setFeedback(null);
    try {
      const formData = new FormData();
      for (const f of files) formData.append('files', f);
      if (title.trim()) formData.append('title', title.trim());
      formData.append('docType', docType);
      formData.append('autoExtract', 'true');

      const res = await authFetch('/api/curriculum/documents/upload', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: formData,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      setFiles([]);
      setTitle('');
      setFeedback('Curriculum PDF uploaded and automatic extraction started.');
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleImportNerdc = async () => {
    setImportingNerdc(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/curriculum/documents/import-nerdc', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setFeedback('2025 NERDC Scheme of Work (477 pages) attached and full extraction pipeline started.');
      await onRefresh();
      onNavigate('pdf_extraction');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to import NERDC PDF');
    } finally {
      setImportingNerdc(false);
    }
  };

  const handleReprocess = async (docId: number, forceOcr = false) => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/curriculum/documents/${docId}/extract`, {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ forceOcr }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Failed to queue reprocessing');
      }
      setFeedback('Reprocessing job queued. Track progress on the PDF Extraction monitor.');
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to queue reprocessing');
    }
  };

  const handleDelete = async (docId: number) => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/curriculum/documents/${docId}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Failed to delete document');
      }
      if (previewDoc?.id === docId) setPreviewDoc(null);
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to delete document');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Curriculum PDF Upload &amp; Library</h1>
          <p className="text-xs text-slate-500">
            Upload NERDC schemes, school schemes of work, or subject PDFs. Every page is extracted and OCR-checked.
          </p>
        </div>
        {nerdcAssetAvailable && (
          <button
            type="button"
            disabled={importingNerdc}
            onClick={() => void handleImportNerdc()}
            className="px-4 py-2 rounded-lg bg-[#15803D] hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {importingNerdc ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Import &amp; Extract NERDC Scheme (2025 · 477 Pages)
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-[#0B1F3A] font-medium">
          {feedback}
        </div>
      )}

      <form onSubmit={handleUpload} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Document Type</label>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="NERDC Scheme">NERDC Scheme of Work</option>
              <option value="School Scheme">School Scheme of Work</option>
              <option value="Subject Curriculum">Subject-Specific Curriculum</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Document Title (Optional)</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. SS1-SS3 Science Curriculum 2025"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Select PDF File(s) *</label>
            <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-400 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
              <Upload className="w-4 h-4 text-[#0284C7]" />
              <span>{files.length > 0 ? `${files.length} PDF(s) selected` : 'Choose PDF document(s)'}</span>
              <input type="file" accept="application/pdf,.pdf" multiple onChange={handleFileChange} className="hidden" />
            </label>
          </div>
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-slate-500">
            Supports single or multi-PDF batch uploads up to 30 MB per file.
          </span>
          <button
            type="submit"
            disabled={uploading || files.length === 0}
            className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {uploading ? 'Uploading & Queuing...' : 'Upload & Start Extraction'}
          </button>
        </div>
      </form>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className={`${previewDoc ? 'lg:col-span-6' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0B1F3A]">Uploaded Curriculum Documents ({documents.length})</h2>
          </div>
          {documents.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              <FileText className="w-8 h-8 mx-auto mb-2 text-slate-400" />
              No curriculum PDFs uploaded yet. Upload a PDF above or import the 2025 NERDC Scheme.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {documents.map((d) => (
                <div key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-[#0B1F3A] truncate">{d.title}</p>
                    <p className="text-xs text-slate-500 font-mono">
                      {d.docType} · {d.pageCount} pages · {(d.fileSize / 1024 / 1024).toFixed(2)} MB ·{' '}
                      <span
                        className={
                          d.status === 'extracted'
                            ? 'text-[#15803D] font-semibold'
                            : d.status === 'failed'
                              ? 'text-red-600 font-semibold'
                              : 'text-[#0284C7] font-semibold'
                        }
                      >
                        {d.status.toUpperCase()}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewDoc(d);
                        setPreviewPage(1);
                      }}
                      className="px-2.5 py-1.5 rounded border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReprocess(d.id, false)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Reprocess
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(d.id)}
                      className="px-2.5 py-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {previewDoc && (
          <div className="lg:col-span-6 h-[600px]">
            <PdfPagePreview
              documentId={previewDoc.id}
              schoolId={schoolId}
              pageNumber={previewPage}
              onPageChange={setPreviewPage}
              title={previewDoc.title}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function PdfExtractionView({
  schoolId,
  documents,
  jobs,
  onRefresh,
  onNavigate,
}: {
  schoolId: number;
  documents: CurriculumDocument[];
  jobs: ExtractionJob[];
  onRefresh: () => Promise<void>;
  onNavigate: (menu: MenuId) => void;
}) {
  const [selectedDocId, setSelectedDocId] = useState<number>(documents[0]?.id ?? 0);
  const [startPage, setStartPage] = useState<number>(1);
  const [endPage, setEndPage] = useState<number>(10);
  const [forceOcr, setForceOcr] = useState<boolean>(true);
  const [running, setRunning] = useState(false);
  const [extractFeedback, setExtractFeedback] = useState<string | null>(null);

  const hasActiveJob = jobs.some((j) => j.status === 'running' || j.status === 'queued');

  useEffect(() => {
    if (!hasActiveJob) return;
    const timer = setInterval(() => {
      void onRefresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasActiveJob, onRefresh]);

  const handleTargetedExtract = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDocId) return;
    setRunning(true);
    setExtractFeedback(null);
    try {
      const res = await authFetch(`/api/curriculum/documents/${selectedDocId}/extract`, {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ forceOcr, startPage, endPage }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Failed to launch targeted OCR');
      }
      await onRefresh();
    } catch (err) {
      setExtractFeedback(err instanceof Error ? err.message : 'Failed to launch targeted OCR');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">PDF Extraction &amp; OCR Pipeline Monitor</h1>
          <p className="text-xs text-slate-500">
            Tracks page-by-page parsing, AI OCR for scanned or multi-strand pages, duplicate detection, and review flags.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${hasActiveJob ? 'animate-spin text-[#0284C7]' : ''}`} />
            Refresh Status
          </button>
          <button
            type="button"
            onClick={() => onNavigate('curriculum_review')}
            className="px-3.5 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
          >
            Review Extracted Topics →
          </button>
        </div>
      </div>

      {extractFeedback && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{extractFeedback}</div>
      )}

      {documents.length > 0 && (
        <form onSubmit={handleTargetedExtract} className="bg-white border border-slate-200 rounded-xl p-4 grid md:grid-cols-5 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Targeted Document</label>
            <select
              value={selectedDocId || documents[0]?.id}
              onChange={(e) => setSelectedDocId(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.pageCount} pp)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Start Page</label>
            <input
              type="number"
              min={1}
              value={startPage}
              onChange={(e) => setStartPage(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">End Page</label>
            <input
              type="number"
              min={1}
              value={endPage}
              onChange={(e) => setEndPage(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={forceOcr}
                onChange={(e) => setForceOcr(e.target.checked)}
              />
              Force Visual AI OCR
            </label>
            <button
              type="submit"
              disabled={running}
              className="px-3 py-2 rounded-lg bg-[#0284C7] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ScanText className="w-3.5 h-3.5" /> Run Page Range OCR
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {jobs.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            No extraction jobs recorded yet. Start by uploading or importing a curriculum PDF.
          </div>
        ) : (
          jobs.map((job) => {
            const pct = job.totalPages > 0 ? Math.min(100, Math.round((job.processedPages / job.totalPages) * 100)) : 0;
            return (
              <div key={job.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-sm text-[#0B1F3A]">{job.documentTitle}</p>
                    <p className="text-xs text-slate-500">
                      {job.currentStage || job.status} · Started {new Date(job.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold uppercase ${
                      job.status === 'completed'
                        ? 'text-[#15803D]'
                        : job.status === 'failed'
                          ? 'text-red-600'
                          : 'text-[#0284C7]'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>

                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      job.status === 'completed'
                        ? 'bg-[#15803D]'
                        : job.status === 'failed'
                          ? 'bg-red-500'
                          : 'bg-[#0284C7]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums pt-1">
                  <div>
                    <span className="text-slate-500 block font-sans">Pages Read</span>
                    <span className="font-bold text-[#0B1F3A]">
                      {job.processedPages} / {job.totalPages} ({pct}%)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">AI OCR Pages</span>
                    <span className="font-bold text-[#0284C7]">{job.ocrPagesCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Topics Extracted</span>
                    <span className="font-bold text-[#15803D]">{job.extractedTopicsCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Flagged for Review</span>
                    <span className="font-bold text-amber-700">{job.flaggedCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Duplicates Flagged</span>
                    <span className="font-bold text-slate-700">{job.duplicatesCount}</span>
                  </div>
                </div>
                {job.errorMessage && (
                  <p className="text-xs text-red-600 bg-red-50 p-2 rounded border border-red-200">{job.errorMessage}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function CurriculumReviewView({
  schoolId,
  classes,
  subjects,
  canApprove,
  onSubjectsRefresh,
}: {
  schoolId: number;
  classes: ClassLevel[];
  subjects: Subject[];
  canApprove: boolean;
  onSubjectsRefresh: () => Promise<void>;
}) {
  const [topics, setTopics] = useState<CurriculumTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterClassId, setFilterClassId] = useState('');
  const [filterSubjectId, setFilterSubjectId] = useState('');
  const [filterTerm, setFilterTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('pending');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeTopic, setActiveTopic] = useState<CurriculumTopic | null>(null);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [saving, setSaving] = useState(false);
  const [runningOcr, setRunningOcr] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Editable fields for activeTopic
  const [editTopicTitle, setEditTopicTitle] = useState('');
  const [editContentBreakdown, setEditContentBreakdown] = useState('');
  const [editWeekLabel, setEditWeekLabel] = useState('');
  const [editClassId, setEditClassId] = useState<number>(0);
  const [editSubjectId, setEditSubjectId] = useState<number>(0);
  const [editTerm, setEditTerm] = useState('First Term');

  const loadTopics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterClassId) qs.set('classId', filterClassId);
      if (filterSubjectId) qs.set('subjectId', filterSubjectId);
      if (filterTerm) qs.set('term', filterTerm);
      if (filterStatus) qs.set('approvalStatus', filterStatus);
      if (onlyNeedsReview) qs.set('needsReview', 'true');
      if (search.trim()) qs.set('search', search.trim());

      const res = await authFetch(`/api/curriculum/topics?${qs.toString()}`, {
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Failed to load curriculum topics');
      }
      const data = (await res.json()) as { topics?: CurriculumTopic[] };
      const list = data.topics ?? [];
      setTopics(list);
      if (list.length > 0 && (!activeTopic || !list.some((t) => t.id === activeTopic.id))) {
        selectTopic(list[0]);
      } else if (list.length === 0) {
        setActiveTopic(null);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to load curriculum topics');
    } finally {
      setLoading(false);
    }
  };

  const selectTopic = (t: CurriculumTopic) => {
    setActiveTopic(t);
    setEditTopicTitle(t.topicTitle);
    setEditContentBreakdown(t.contentBreakdown ?? '');
    setEditWeekLabel(t.weekLabel ?? '');
    setEditClassId(t.classId);
    setEditSubjectId(t.subjectId);
    setEditTerm(t.term);
    setPreviewPage(t.sourcePageNumber ?? 1);
  };

  useEffect(() => {
    void loadTopics();
  }, [schoolId, filterClassId, filterSubjectId, filterTerm, filterStatus, onlyNeedsReview]);

  const handleSaveTopic = async (nextStatus?: 'approved' | 'rejected' | 'pending') => {
    if (!activeTopic) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/curriculum/topics/${activeTopic.id}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          classId: editClassId,
          subjectId: editSubjectId,
          term: editTerm,
          weekLabel: editWeekLabel,
          topicTitle: editTopicTitle,
          contentBreakdown: editContentBreakdown,
          approvalStatus: nextStatus,
        }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Update failed');
      setFeedback(nextStatus ? `Topic marked as ${nextStatus}.` : 'Topic edits saved.');
      await loadTopics();
      await onSubjectsRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkAction = async (action: 'approve' | 'reject' | 'delete', scopeMode: 'selected' | 'filter') => {
    setFeedback(null);
    const payload: Record<string, unknown> = { action };
    if (scopeMode === 'selected') {
      if (selectedIds.length === 0) return;
      payload['topicIds'] = selectedIds;
    } else {
      if (!filterSubjectId && !filterClassId) {
        setFeedback('Select at least a Class or Subject filter to approve an entire subject/term.');
        return;
      }
      if (filterClassId) payload['classId'] = Number(filterClassId);
      if (filterSubjectId) payload['subjectId'] = Number(filterSubjectId);
      if (filterTerm) payload['term'] = filterTerm;
    }

    try {
      const res = await authFetch('/api/curriculum/topics/bulk-action', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Bulk action failed');
      }
      setSelectedIds([]);
      setFeedback(`Bulk ${action} completed.`);
      await loadTopics();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Bulk action failed');
    }
  };

  const handleRunOcrOnCurrentPage = async () => {
    if (!activeTopic?.documentId) return;
    setRunningOcr(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/curriculum/documents/${activeTopic.documentId}/ocr-page`, {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ pageNumber: previewPage }),
      });
      const data = (await res.json()) as { rows?: Array<{ topicTitle: string; contentBreakdown: string }>; error?: string };
      if (!res.ok) throw new Error(data.error || 'OCR failed');
      const firstMatch = data.rows?.[0];
      if (firstMatch) {
        setEditTopicTitle(firstMatch.topicTitle);
        setEditContentBreakdown(firstMatch.contentBreakdown);
        setFeedback(`AI OCR extracted ${data.rows?.length} topic(s) from Page ${previewPage}. Review and click Save.`);
      } else {
        setFeedback(`AI OCR ran on Page ${previewPage} but found no table rows on this page.`);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'OCR request failed');
    } finally {
      setRunningOcr(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Curriculum Extraction Review &amp; Approval</h1>
          <p className="text-xs text-slate-500">
            Inspect original PDF pages side-by-side, fix OCR text, and approve official topics for question generation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() =>
              void downloadWithAuth(
                `/api/curriculum/export?format=pdf&classId=${filterClassId}&subjectId=${filterSubjectId}&term=${encodeURIComponent(filterTerm)}&approvalStatus=${filterStatus}`,
                schoolId,
                'curriculum-scheme.pdf',
              ).catch((err) => setFeedback(err instanceof Error ? err.message : 'Export failed'))
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadWithAuth(
                `/api/curriculum/export?format=docx&classId=${filterClassId}&subjectId=${filterSubjectId}&term=${encodeURIComponent(filterTerm)}&approvalStatus=${filterStatus}`,
                schoolId,
                'curriculum-scheme.docx',
              ).catch((err) => setFeedback(err instanceof Error ? err.message : 'Export failed'))
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Word
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap gap-2.5 items-center text-xs">
        <select
          value={filterClassId}
          onChange={(e) => setFilterClassId(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={filterSubjectId}
          onChange={(e) => setFilterSubjectId(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white max-w-[200px]"
        >
          <option value="">All Subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={filterTerm}
          onChange={(e) => setFilterTerm(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Terms</option>
          <option value="First Term">First Term</option>
          <option value="Second Term">Second Term</option>
          <option value="Third Term">Third Term</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Statuses</option>
          <option value="pending">Pending Review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium px-2">
          <input
            type="checkbox"
            checked={onlyNeedsReview}
            onChange={(e) => setOnlyNeedsReview(e.target.checked)}
          />
          Flagged Only
        </label>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void loadTopics();
          }}
          placeholder="Search topic..."
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg flex-1 min-w-[150px]"
        />
        <button
          type="button"
          onClick={() => void loadTopics()}
          className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold cursor-pointer"
        >
          Filter
        </button>
      </div>

      {canApprove && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2 text-xs">
          <span className="font-mono text-slate-700">
            {topics.length} topics loaded · {selectedIds.length} selected
          </span>
          <div className="flex flex-wrap gap-2">
            {selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleBulkAction('approve', 'selected')}
                  className="px-2.5 py-1 rounded bg-[#15803D] text-white font-semibold cursor-pointer"
                >
                  Approve Selected ({selectedIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkAction('reject', 'selected')}
                  className="px-2.5 py-1 rounded border border-red-300 bg-white text-red-600 font-semibold cursor-pointer"
                >
                  Reject Selected
                </button>
              </>
            )}
            {(filterSubjectId || filterClassId) && (
              <button
                type="button"
                onClick={() => void handleBulkAction('approve', 'filter')}
                className="px-3 py-1 rounded bg-[#0284C7] text-white font-semibold cursor-pointer"
              >
                Approve Entire Filtered Subject / Term
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-[#0B1F3A]">{feedback}</div>
      )}

      {/* Split-Pane Side-by-Side Review Workspace */}
      <div className="grid lg:grid-cols-12 gap-4">
        {/* Left List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[720px]">
          <div className="px-3 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={topics.length > 0 && selectedIds.length === topics.length}
                onChange={(e) => setSelectedIds(e.target.checked ? topics.map((t) => t.id) : [])}
              />
              Extracted Topics Queue
            </label>
            <span className="font-mono text-slate-500">{topics.length} items</span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading topics...</div>
            ) : topics.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No extracted topics match your current filter.
              </div>
            ) : (
              topics.map((t) => (
                <div
                  key={t.id}
                  onClick={() => selectTopic(t)}
                  className={`p-3 cursor-pointer transition-colors ${
                    activeTopic?.id === t.id ? 'bg-sky-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(t.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id),
                        )
                      }
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#0284C7] truncate">
                          {t.className} · {t.subjectName} · {t.term}
                        </span>
                        <span
                          className={`font-semibold uppercase shrink-0 ${
                            t.approvalStatus === 'approved'
                              ? 'text-[#15803D]'
                              : t.approvalStatus === 'rejected'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {t.approvalStatus}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#0B1F3A] line-clamp-2">
                        {t.weekLabel ? `${t.weekLabel}: ` : ''}
                        {t.topicTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono">
                        {t.sourcePageNumber && <span>PDF p.{t.sourcePageNumber}</span>}
                        <span>· {t.extractionMethod.toUpperCase()}</span>
                        {t.needsReview && (
                          <span className="text-amber-700 font-sans font-semibold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" /> {t.reviewReason || 'Needs review'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Side-by-Side Editor + PDF Page Preview */}
        <div className="lg:col-span-7 space-y-4">
          {!activeTopic ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
              Select an extracted topic on the left to inspect its source PDF page and edit/approve it.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <h2 className="text-sm font-bold text-[#0B1F3A]">Edit Extracted Curriculum Record</h2>
                  <div className="flex items-center gap-2">
                    {activeTopic.documentId && (
                      <button
                        type="button"
                        disabled={runningOcr}
                        onClick={() => void handleRunOcrOnCurrentPage()}
                        className="px-2.5 py-1 rounded border border-sky-300 bg-sky-50 text-[#0284C7] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {runningOcr ? <Loader2 className="w-3 h-3 animate-spin" /> : <ScanText className="w-3 h-3" />}
                        Re-OCR Page {previewPage}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Class</label>
                    <select
                      value={editClassId}
                      onChange={(e) => setEditClassId(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Subject</label>
                    <select
                      value={editSubjectId}
                      onChange={(e) => setEditSubjectId(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Term</label>
                    <select
                      value={editTerm}
                      onChange={(e) => setEditTerm(e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="First Term">First Term</option>
                      <option value="Second Term">Second Term</option>
                      <option value="Third Term">Third Term</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Week Label</label>
                    <input
                      type="text"
                      value={editWeekLabel}
                      onChange={(e) => setEditWeekLabel(e.target.value)}
                      placeholder="Week 1"
                      className="w-full px-2 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Topic Title</label>
                  <input
                    type="text"
                    value={editTopicTitle}
                    onChange={(e) => setEditTopicTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-medium"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Subtopics &amp; Content Breakdown (Original Wording)
                  </label>
                  <textarea
                    rows={4}
                    value={editContentBreakdown}
                    onChange={(e) => setEditContentBreakdown(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg leading-relaxed"
                  />
                </div>

                {activeTopic.subtopics.length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-slate-700">Extracted Strands / Subtopics:</p>
                    {activeTopic.subtopics.map((st, idx) => (
                      <p key={idx} className="text-slate-600">
                        • {st.strand ? <strong>{st.strand}: </strong> : null}
                        {st.title}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveTopic()}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    Save Edits
                  </button>
                  {canApprove && (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveTopic('rejected')}
                        className="px-3.5 py-2 rounded-lg border border-red-200 text-red-600 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveTopic('approved')}
                        className="px-4 py-2 rounded-lg bg-[#15803D] hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Save &amp; Approve
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activeTopic.documentId && (
                <div className="h-[460px]">
                  <PdfPagePreview
                    documentId={activeTopic.documentId}
                    schoolId={schoolId}
                    pageNumber={previewPage}
                    onPageChange={setPreviewPage}
                    title={`Original Source Document · PDF Page ${previewPage}`}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
