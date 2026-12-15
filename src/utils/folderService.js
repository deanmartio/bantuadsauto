import { useEffect, useState } from 'react';
import { SUBMIT_URL } from '../config';

// Lists a public Drive folder's video/image files through the intake endpoint, so the preview can
// show each file's thumbnail and the form can fill in the file count. Cached per folder for the session.
const cache = new Map();
// Settled answers, readable without waiting, so the form can block sending on a folder problem
// (Dean, 2026-12-15: "if there are issues with the folder, make the app handle it before submitting").
const results = new Map();
const listeners = new Set();
let version = 0;
function settle(folderId, res) {
  results.set(folderId, res);
  version += 1;
  listeners.forEach(fn => fn(version));
  return res;
}

export function driveFolderId(link) {
  const m = (link || '').match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : null;
}

export function fetchFolder(folderId) {
  if (!SUBMIT_URL || !folderId) return Promise.resolve(null);
  if (!cache.has(folderId)) {
    const p = fetch(SUBMIT_URL, { method: 'POST', body: JSON.stringify({ action: 'folder', folderId }) })
      .then(r => r.json())
      // Only the folder's own problem is worth showing; anything else (an older server, a busy
      // server) quietly falls back to counting the files by hand.
      .then(d => (d.ok ? d.files : /folder/i.test(d.error || '') ? { error: d.error } : null))
      .catch(() => null)
      .then(res => settle(folderId, res));
    cache.set(folderId, p);
  }
  return cache.get(folderId);
}

// { status: 'idle' | 'loading' | 'ok' | 'error', files, error }
export function useFolderFiles(link) {
  const folderId = driveFolderId(link);
  const [state, setState] = useState({ key: null, status: 'idle', files: [] });

  useEffect(() => {
    if (!folderId) return;
    let alive = true;
    fetchFolder(folderId).then(res => {
      if (!alive) return;
      if (Array.isArray(res)) setState({ key: folderId, status: 'ok', files: res });
      else if (res?.error) setState({ key: folderId, status: 'error', files: [], error: res.error });
      else setState({ key: folderId, status: 'idle', files: [] });
    });
    return () => { alive = false; };
  }, [folderId]);

  if (!folderId) return { status: 'idle', files: [] };
  if (state.key !== folderId) return { status: 'loading', files: [] };
  return state;
}

// What is known about a folder link right now, without waiting:
// { status: 'loading' } | { status: 'ok', files } | { status: 'error', error } | { status: 'unknown' }.
// 'unknown' (no server, or a busy/older server) never blocks: the NGO counts the files by hand as before.
export function folderCheck(link) {
  const folderId = driveFolderId(link);
  if (!folderId || !SUBMIT_URL) return { status: 'unknown' };
  if (!results.has(folderId)) {
    fetchFolder(folderId); // starts the check if no card has yet
    return { status: 'loading' };
  }
  const res = results.get(folderId);
  if (Array.isArray(res)) return { status: 'ok', files: res };
  if (res?.error) return { status: 'error', error: res.error };
  return { status: 'unknown' };
}

// Re-renders the caller whenever a folder check finishes, so the list of problems stays current.
export function useFolderChecks() {
  const [v, setV] = useState(version);
  useEffect(() => {
    listeners.add(setV);
    return () => { listeners.delete(setV); };
  }, []);
  return v;
}
