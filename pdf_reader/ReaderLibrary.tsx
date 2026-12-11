import { ArrowRight, BookOpen, FileText, HardDrive, Loader2, Trash2, Upload } from 'lucide-react';
import type { LibraryDocument } from './library';

type Props = {
  documents: LibraryDocument[];
  loading: boolean;
  onUpload: () => void;
  onOpen: (document: LibraryDocument) => void;
  onRemove: (document: LibraryDocument) => void;
};

const percent = (document: LibraryDocument) => Math.round(document.page / document.total * 100);
const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default function ReaderLibrary({ documents, loading, onUpload, onOpen, onRemove }: Props) {
  const recent = documents[0];
  return <div className="reader-library">
    <div className="reader-library-heading">
      <div><span className="reader-eyebrow">YOUR READING SPACE</span><h1>Your library</h1><p>A quiet place to pick up where you left off.</p></div>
      <button className="reader-primary-button" onClick={onUpload}><Upload size={16} /> Upload PDF</button>
    </div>
    {recent && <section className="reader-continue" aria-label="Continue reading">
      <div className="reader-document-symbol" aria-hidden="true"><BookOpen size={38} strokeWidth={1.2} /></div>
      <div className="reader-continue-details"><span className="reader-eyebrow">CONTINUE READING</span><h2 title={recent.name}>{recent.name.replace(/\.pdf$/i, '')}</h2><p>Page {recent.page} of {recent.total} <span>·</span> {percent(recent)}% read</p><progress value={recent.page} max={recent.total} aria-label="Last document progress" /></div>
      <button className="reader-button" onClick={() => onOpen(recent)}>Continue reading <ArrowRight size={16} /></button>
    </section>}
    <section className="reader-recent" aria-labelledby="reader-recent-title">
      <div className="reader-library-section-heading"><h2 id="reader-recent-title">Recently opened <span>{documents.length || ''}</span></h2><span>Stored on this device</span></div>
      {loading ? <div className="reader-library-empty" role="status"><Loader2 size={24} className="reader-spin" /><p>Opening your library…</p></div> : documents.length ? <ul className="reader-document-list">{documents.map(document => <li key={document.key}>
        <button className="reader-document-entry" onClick={() => onOpen(document)} aria-label={`Read ${document.name}`}>
          <span className="reader-file-symbol"><FileText size={23} strokeWidth={1.4} /></span>
          <span className="reader-file-details"><strong title={document.name}>{document.name}</strong><small>{document.total} pages <span>·</span> {size(document.size)} <span>·</span> Last read page {document.page}</small></span>
          <span className="reader-library-progress"><span>{percent(document)}% read</span><progress value={document.page} max={document.total} aria-label={`${document.name} progress`} /></span>
          <time dateTime={new Date(document.lastOpened).toISOString()}>{new Date(document.lastOpened).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
          <ArrowRight size={16} className="reader-entry-arrow" />
        </button>
        <button className="reader-icon-button reader-remove-document" aria-label={`Remove ${document.name} from library`} title="Remove local copy from library" onClick={() => onRemove(document)}><Trash2 size={15} /></button>
      </li>)}</ul> : <div className="reader-library-empty"><BookOpen size={36} strokeWidth={1.2} /><h2>Your next chapter starts here</h2><p>Add a PDF to read it as a book.<br />Your place and bookmarks will be remembered.</p></div>}
      <button className="reader-upload-zone" onClick={onUpload}><span><Upload size={20} /></span><strong>Drop a PDF here, or browse files</strong><small>Books, papers, and everything in between.</small></button>
    </section>
    <p className="reader-library-note"><HardDrive size={14} /> Your documents stay in this browser, on this device.</p>
  </div>;
}
