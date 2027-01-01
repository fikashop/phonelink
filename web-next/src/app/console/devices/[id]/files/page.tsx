'use client';

import React, { use, useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Folder } from 'lucide-react';
import { useConsole } from '@/lib/console';
import { b64ToBytes, bytesToB64, formatBytes, joinPath, parentPath } from '@/lib/format';
import { Modal } from '@/components/ui';

const FS_ROOT = '/storage/emulated/0';

interface FileEntry { name: string; path: string; size?: number; modified?: number; }
interface Listing { path: string; dirs: FileEntry[]; files: FileEntry[]; }

export default function DeviceFilesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { sendCommand, sendCommandBinary, runCommand, toast } = useConsole();
  const [path, setPath] = useState(FS_ROOT);
  const [listing, setListing] = useState<Listing | null>(null);
  const [status, setStatus] = useState('');
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ title: string; imageSrc?: string; text?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (target: string = path) => {
    setStatus('Loading…');
    try {
      const data = await sendCommand(id, 'fs_list', { path: target });
      setPath(data.path || target);
      setListing(data);
      setStatus(`${data.path || target} · ${(data.dirs || []).length} folders, ${(data.files || []).length} files`);
    } catch (e: any) {
      setStatus(`Failed to list directory: ${e.message}`);
      toast(`Files: ${e.message}`, 'error');
    }
  }, [id, path, sendCommand, toast]);

  useEffect(() => { void refresh(FS_ROOT); /* initial load */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const makeFolder = async () => {
    const name = window.prompt('New folder name:');
    if (!name) return;
    const data = await runCommand(id, 'fs_mkdir', { path: joinPath(path, name) });
    if (data) void refresh();
  };

  const renameEntry = async (entryPath: string, currentName: string) => {
    const next = window.prompt('Rename to:', currentName);
    if (!next || next === currentName) return;
    if (next.includes('/')) { toast('Name cannot contain "/"', 'error'); return; }
    const data = await runCommand(id, 'fs_rename', { path: entryPath, newName: next });
    if (data) void refresh();
  };

  const deleteEntry = async (entryPath: string, name: string) => {
    if (!window.confirm(`Delete ${name} on the phone? This cannot be undone.`)) return;
    const data = await runCommand(id, 'fs_delete', { path: entryPath });
    if (data !== null) void refresh();
  };

  const previewEntry = async (entryPath: string, name: string) => {
    const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
    try {
      if (imageExts.has(ext)) {
        const mime = ext === 'jpg' ? 'jpeg' : ext;
        const parts: Uint8Array[] = [];
        try {
          await sendCommandBinary(id, 'fs_chunk_bin', { path: entryPath }, (chunk) => parts.push(chunk));
        } catch (e) {
          if (parts.length) throw e;
          // Older phone APK without fs_chunk_bin: legacy one-shot fetch.
          const data = await sendCommand(id, 'fs_chunk', { path: entryPath, start: 0, length: 3 * 1024 * 1024 }, { timeoutMs: 120000 });
          setPreview({ title: name, imageSrc: `data:image/${mime};base64,${data.b64}` });
          return;
        }
        const blob = new Blob(parts as BlobPart[], { type: `image/${mime}` });
        setPreview({ title: name, imageSrc: URL.createObjectURL(blob) });
      } else {
        const data = await sendCommand(id, 'fs_read', { path: entryPath, maxBytes: 128 * 1024 });
        setPreview({ title: name, text: data.truncated ? `${data.text}\n\n[truncated]` : data.text });
      }
    } catch (e: any) {
      toast(`Preview failed: ${e.message}`, 'error');
    }
  };

  const downloadEntry = async (entryPath: string, name: string) => {
    // Binary streaming: the device sends raw 64KiB frames until the final
    // frame; the timeout renews per chunk, so slow links stall the
    // download instead of killing it at an absolute deadline.
    const parts: Uint8Array[] = [];
    let offset = 0;
    try {
      try {
        await sendCommandBinary(id, 'fs_chunk_bin', { path: entryPath }, (chunk, meta) => {
          parts.push(chunk);
          offset += chunk.byteLength;
          setStatus(`Downloading ${name}… ${formatBytes(offset)}${meta?.total ? ` / ${formatBytes(meta.total)}` : ''}`);
        });
      } catch (e) {
        if (offset > 0) throw e;
        // Older phone APK without fs_chunk_bin: legacy chunked base64 loop.
        for (let guard = 0; guard < 10000; guard += 1) {
          const data = await sendCommand(id, 'fs_chunk', { path: entryPath, start: offset, length: 512 * 1024 }, { timeoutMs: 60000 });
          if (!data.size || !data.b64) break;
          parts.push(b64ToBytes(data.b64));
          offset += data.size;
          setStatus(`Downloading ${name}… ${formatBytes(offset)}${data.total ? ` / ${formatBytes(data.total)}` : ''}`);
          if (data.total != null && offset >= data.total) break;
        }
      }
      const blob = new Blob(parts as BlobPart[], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setStatus(`Downloaded ${name} (${formatBytes(blob.size)})`);
      toast(`Downloaded ${name}`, 'ok');
    } catch (e: any) {
      toast(`Download failed: ${e.message}`, 'error');
      setStatus(`Download failed: ${e.message}`);
    }
  };

  const uploadFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    if (uploading) { toast('Upload already in progress', 'warn'); return; }
    const files = [...fileList];
    setUploading(true);
    const chunkSize = 256 * 1024;
    try {
      for (const file of files) {
        const buffer = new Uint8Array(await file.arrayBuffer());
        const chunks = Math.max(1, Math.ceil(buffer.length / chunkSize));
        const target = joinPath(path, file.name);
        for (let i = 0; i < chunks; i += 1) {
          const slice = buffer.subarray(i * chunkSize, Math.min(buffer.length, (i + 1) * chunkSize));
          setStatus(`Uploading ${file.name}… ${i + 1}/${chunks} (${formatBytes(buffer.length)})`);
          await sendCommand(id, 'fs_write', { path: target, b64: bytesToB64(slice), append: i > 0 }, { timeoutMs: 60000 });
        }
      }
      toast(`Uploaded ${files.length} file(s)`, 'ok');
      void refresh();
    } catch (e: any) {
      toast(`Upload failed: ${e.message}`, 'error');
      setStatus(`Upload failed: ${e.message}`);
    } finally {
      setUploading(false);
    }
  };

  const crumbs: { label: string; path: string }[] = [{ label: 'Internal storage', path: FS_ROOT }];
  if (path && path !== FS_ROOT) {
    let rel = path.startsWith(`${FS_ROOT}/`) ? path.slice(FS_ROOT.length + 1) : path.replace(/^\/+/, '');
    let acc = FS_ROOT;
    for (const part of rel.split('/').filter(Boolean)) {
      acc += `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
  }

  const dirs = listing?.dirs || [];
  const files = listing?.files || [];
  const isRoot = !path || path === FS_ROOT;

  return (
    <div>
      <div className="toolbar">
        <button className="ghost" disabled={isRoot} onClick={() => void refresh(parentPath(path))} title="Parent folder">Up</button>
        <div className="crumbs">
          {crumbs.map((c, i) => (
            <React.Fragment key={c.path}>
              {i > 0 ? <span className="crumb-sep">/</span> : null}
              <span className="crumb" onClick={() => void refresh(c.path)}>{c.label}</span>
            </React.Fragment>
          ))}
        </div>
        <span className="spacer" />
        <button className="ghost" onClick={() => void refresh()}>Refresh</button>
        <button className="ghost" onClick={makeFolder}>New folder</button>
        <button className="primary" disabled={uploading} onClick={() => fileInputRef.current?.click()}>Upload to phone</button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => { void uploadFiles(e.target.files); e.target.value = ''; }}
        />
      </div>
      <div className="small dim files-status">{status}</div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Name</th><th>Size</th><th>Modified</th><th className="actions-col">Actions</th></tr>
          </thead>
          <tbody>
            {dirs.map((e) => (
              <tr key={e.path}>
                <td><button className="link-btn" onClick={() => void refresh(e.path)}><Folder size={15} aria-hidden style={{ marginRight: 6, verticalAlign: '-2px' }} />{e.name}</button></td>
                <td className="dim">--</td>
                <td>{e.modified ? new Date(e.modified).toLocaleString() : ''}</td>
                <td className="actions-col">
                  <button className="ghost icon-btn" onClick={() => void refresh(e.path)}>Open</button>{' '}
                  <button className="ghost icon-btn" onClick={() => void renameEntry(e.path, e.name)}>Rename</button>{' '}
                  <button className="ghost icon-btn danger-text" onClick={() => void deleteEntry(e.path, e.name)}>Delete</button>
                </td>
              </tr>
            ))}
            {files.map((e) => (
              <tr key={e.path}>
                <td><button className="link-btn" onClick={() => void previewEntry(e.path, e.name)}><FileText size={15} aria-hidden style={{ marginRight: 6, verticalAlign: '-2px' }} />{e.name}</button></td>
                <td className="dim">{formatBytes(e.size)}</td>
                <td>{e.modified ? new Date(e.modified).toLocaleString() : ''}</td>
                <td className="actions-col">
                  <button className="ghost icon-btn" onClick={() => void previewEntry(e.path, e.name)}>View</button>{' '}
                  <button className="ghost icon-btn" onClick={() => void downloadEntry(e.path, e.name)}>Download</button>{' '}
                  <button className="ghost icon-btn" onClick={() => void renameEntry(e.path, e.name)}>Rename</button>{' '}
                  <button className="ghost icon-btn danger-text" onClick={() => void deleteEntry(e.path, e.name)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!dirs.length && !files.length ? <div className="empty">No files to show</div> : null}

      {preview && (
        <Modal title={preview.title} onClose={() => setPreview(null)} wide>
          {preview.imageSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="preview" src={preview.imageSrc} alt={preview.title} />
          ) : (
            <pre>{preview.text}</pre>
          )}
        </Modal>
      )}
    </div>
  );
}
