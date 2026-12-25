'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { api, apiBase, getToken } from '@/lib/api';

interface AdminUserOption {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  isActive?: boolean;
}

export default function ApkHangarPage() {
  const { isTopAdmin } = useConsole();

  // ── Publish target (Top Admin only; default: my account only) ─────────
  const [upVisibility, setUpVisibility] = useState<'owner' | 'platform' | 'shared'>('owner');
  const [upUserIds, setUpUserIds] = useState<string[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserOption[]>([]);

  useEffect(() => {
    if (!isTopAdmin) return;
    api('/api/top-admin/users')
      .then((res: any) => setAdminUsers(Array.isArray(res.users) ? res.users : []))
      .catch(() => setAdminUsers([]));
  }, [isTopAdmin]);

  // ── Upload (enforced server-side too) ─────────────────────────────────
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [upPackage, setUpPackage] = useState('');
  const [upName, setUpName] = useState('');
  const [upVersionName, setUpVersionName] = useState('');
  const [upVersionCode, setUpVersionCode] = useState('');
  const [upMinSdk, setUpMinSdk] = useState('');
  const [upNotes, setUpNotes] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [uploadDone, setUploadDone] = useState('');

  function onUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile || uploading) return;
    setUploadError('');
    setUploadDone('');
    setUploading(true);
    setProgress(0);

    const params = new URLSearchParams();
    if (upPackage.trim()) params.set('packageName', upPackage.trim());
    if (upName.trim()) params.set('name', upName.trim());
    if (upVersionName.trim()) params.set('versionName', upVersionName.trim());
    if (upVersionCode.trim()) params.set('versionCode', upVersionCode.trim());
    if (upMinSdk.trim()) params.set('minSdk', upMinSdk.trim());
    if (upNotes.trim()) params.set('releaseNotes', upNotes.trim());
    if (isTopAdmin && upVisibility !== 'owner') {
      params.set('visibility', upVisibility);
      if (upVisibility === 'shared') params.set('userIds', upUserIds.join(','));
    }
    const qs = params.toString();

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase()}/api/apps/upload${qs ? `?${qs}` : ''}`);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) setProgress(Math.round((ev.loaded / ev.total) * 100));
    };
    xhr.onload = () => {
      setUploading(false);
      let data: any = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* non-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        const v = data.version || {};
        setUploadDone(`Uploaded ${data.app?.name || upPackage || 'application'} ${v.versionName || ''}`.trim() + '.');
        setUploadFile(null);
        setFileInputKey((k) => k + 1);
        setUpPackage(''); setUpName(''); setUpVersionName(''); setUpVersionCode(''); setUpMinSdk(''); setUpNotes('');
        setUpVisibility('owner'); setUpUserIds([]);
      } else {
        setUploadError(data.error || `Upload failed (HTTP ${xhr.status})`);
      }
    };
    xhr.onerror = () => {
      setUploading(false);
      setUploadError('Upload failed — could not reach the server.');
    };
    xhr.send(uploadFile);
  }

  return (
    <div>
      <h1 className="page-title">APK Hangar</h1>
      <p className="page-sub">
        Every APK uploaded here lands in your account’s App Library — immutable, checksummed,
        and ready to deploy to your devices. Uploads are private to your administrator account.
      </p>

      <form className="card" style={{ marginBottom: 16 }} onSubmit={onUpload}>
          <h3>Upload APK</h3>
          {isTopAdmin ? (
            <div style={{ marginTop: 8 }}>
              <div className="field" style={{ maxWidth: 360 }}>
                <label htmlFor="up-target">Publish target</label>
                <select
                  id="up-target" value={upVisibility} disabled={uploading}
                  onChange={(e) => setUpVisibility(e.target.value as any)}
                >
                  <option value="owner">My account only (default)</option>
                  <option value="platform">Platform — all administrators</option>
                  <option value="shared">Selected administrators</option>
                </select>
              </div>
              {upVisibility === 'shared' ? (
                <div className="field">
                  <label>Share with</label>
                  {adminUsers.filter((u) => u.role !== 'top_admin').length ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {adminUsers
                        .filter((u) => u.role !== 'top_admin')
                        .map((u) => (
                          <label key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input
                              type="checkbox" checked={upUserIds.includes(u.id)} disabled={uploading}
                              onChange={(e) => setUpUserIds((prev) => (
                                e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id)
                              ))}
                            />
                            <span>{u.name || u.email}</span>
                            <span className="small dim">{u.email}{u.isActive === false ? ' · inactive' : ''}</span>
                          </label>
                        ))}
                    </div>
                  ) : (
                    <p className="small dim">No other administrator accounts found.</p>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          <p className="small dim" style={{ marginTop: 4 }}>
            Package name, version, and minimum SDK are read from the APK when
            possible; fill them in only if this server cannot read the manifest. The file is
            verified by SHA-256 and stored immutably — a versionCode can never be re-uploaded.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12 }}>
            <div className="field" style={{ flex: '1 1 260px' }}>
              <label htmlFor="apk-file">APK file *</label>
              <input
                id="apk-file" key={fileInputKey} type="file" accept=".apk,application/vnd.android.package-archive"
                disabled={uploading}
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              />
            </div>
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label htmlFor="apk-package">Package name</label>
              <input id="apk-package" type="text" placeholder="com.example.app" value={upPackage} disabled={uploading} onChange={(e) => setUpPackage(e.target.value)} />
            </div>
            <div className="field" style={{ flex: '1 1 180px' }}>
              <label htmlFor="apk-name">Display name</label>
              <input id="apk-name" type="text" placeholder="My App" value={upName} disabled={uploading} onChange={(e) => setUpName(e.target.value)} />
            </div>
            <div className="field" style={{ flex: '0 1 160px' }}>
              <label htmlFor="apk-vname">Version name</label>
              <input id="apk-vname" type="text" placeholder="1.2.0" value={upVersionName} disabled={uploading} onChange={(e) => setUpVersionName(e.target.value)} />
            </div>
            <div className="field" style={{ flex: '0 1 140px' }}>
              <label htmlFor="apk-vcode">Version code *</label>
              <input id="apk-vcode" type="number" min={1} placeholder="12" value={upVersionCode} disabled={uploading} onChange={(e) => setUpVersionCode(e.target.value)} />
            </div>
            <div className="field" style={{ flex: '0 1 140px' }}>
              <label htmlFor="apk-minsdk">Min SDK</label>
              <input id="apk-minsdk" type="number" min={1} placeholder="26" value={upMinSdk} disabled={uploading} onChange={(e) => setUpMinSdk(e.target.value)} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 4 }}>
            <label htmlFor="apk-notes">Release notes</label>
            <textarea id="apk-notes" rows={3} value={upNotes} disabled={uploading} onChange={(e) => setUpNotes(e.target.value)} />
          </div>
          {uploading ? (
            <div style={{ height: 8, borderRadius: 4, background: '#26303d', overflow: 'hidden', margin: '4px 0 14px' }}>
              <div style={{ height: '100%', width: `${progress}%`, background: '#3d8bff', transition: 'width .15s ease' }} />
            </div>
          ) : null}
          {uploadError ? <p className="small" style={{ color: 'var(--err)' }}>{uploadError}</p> : null}
          {uploadDone ? <p className="small" style={{ color: '#34c759' }}>{uploadDone}</p> : null}
          <button className="primary" type="submit" disabled={!uploadFile || uploading}>
            {uploading ? `Uploading… ${progress}%` : 'Upload APK'}
          </button>
      </form>



      <p className="small dim" style={{ marginTop: 10 }}>
        Finished uploading? Head back to the 
        <Link href="/console/apps">App Library</Link> to review versions or start a deployment.
      </p>
    </div>
  );
}
