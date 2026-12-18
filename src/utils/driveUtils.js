export function getFileExtension(type) {
  return type === 'Video' ? '.mp4' : '.jpg';
}

export function isFolderLink(link) {
  return link.includes('/folders/');
}

export function buildCreativeFilename(adName, creativeIndex, totalCreatives, type) {
  const ext = getFileExtension(type);
  // Use underscores — spaces in filenames cause Meta media library matching failures
  const safeName = adName.trim().replace(/\s+/g, '_');
  if (totalCreatives === 1) return `${safeName}${ext}`;
  return `${safeName}_${creativeIndex + 1}${ext}`;
}

export function buildAdName(adName, creativeIndex, totalCreatives) {
  if (totalCreatives === 1) return adName;
  return `${adName} ${creativeIndex + 1}`;
}

// A card holds one list of links ("items"). Each item is a Google Drive file or folder, or an
// existing Instagram/Facebook post, recognised from its link, so one card can mix both.
// Item shape: { link, type: 'Video' | 'Gambar', count, countManual, collab }.
export function newItem() {
  return { link: '', type: 'Video', count: 1 };
}

// NGOs often paste "instagram.com/..." or "drive.google.com/..." without https://. Add it, so
// detection and the submission always work with a full link. http:// is upgraded to https://.
export function normalizeLink(link) {
  const l = (link || '').trim();
  if (!l) return '';
  if (/^https:\/\//i.test(l)) return l;
  if (/^http:\/\//i.test(l)) return 'https://' + l.slice(7);
  return 'https://' + l.replace(/^\/+/, '');
}

function linkHost(l) {
  try { return new URL(l).hostname.toLowerCase(); } catch { return ''; }
}

// 'empty' | 'post' | 'drive' | 'unknown'
// Decided by the link's host, so a Google Docs, Forms or search link is not taken for a Drive file
// (QA 2026-12-16: any google.com link passed as Drive).
export function itemKind(link) {
  const l = normalizeLink(link);
  if (!l) return 'empty';
  const host = linkHost(l);
  if (/(^|\.)(instagram\.com|facebook\.com|fb\.com|fb\.watch)$/.test(host)) return 'post';
  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') return 'drive';
  if (host === 'docs.google.com' && /^\/(uc|file\/d\/)/.test(new URL(l).pathname)) return 'drive';
  return 'unknown';
}

// A Google link that is not a Drive file or folder (Docs, Sheets, Forms, Slides, search).
export function isGoogleNonDrive(link) {
  const l = normalizeLink(link);
  return /(^|\.)google\.com$/.test(linkHost(l)) && itemKind(l) !== 'drive';
}

// The Drive file or folder ID in a link, or null when the link is cut off.
export function driveItemId(link) {
  const m = (link || '').match(/\/(?:file\/d|folders)\/([A-Za-z0-9_-]{10,})/) || (link || '').match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : null;
}

// Something typed in the Instagram field that is clearly another site's link (Facebook, TikTok, ...).
export function isNonIgLink(raw) {
  const r = (raw || '').trim();
  // Only a real link (https:// or a domain followed by "/"): names like "penderma.id" are valid accounts.
  if (!/^https?:\/\//i.test(r) && !/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(r)) return false;
  return !/(^|[/.])instagram\.com(\/|$)/i.test(r.replace(/^https?:\/\//i, ''));
}

// Every Meta ad a card will create, in list order. Ads are numbered across the whole card
// ("Abah Kani 1", "2", ...) whether they come from Drive or from a post. A Drive-only card gets
// exactly the names and filenames it always had.
export function getExpandedAds(row) {
  const flat = [];
  (row.items || []).forEach((item, itemIndex) => {
    const kind = itemKind(item.link);
    if (kind === 'post') {
      flat.push({ kind, itemIndex, postLink: normalizeLink(item.link), collaboratorConfirmed: Boolean(item.collab) });
    } else if (kind === 'drive') {
      const isFolder = isFolderLink(item.link);
      const count = isFolder ? Math.max(1, item.count || 1) : 1;
      for (let i = 0; i < count; i++) {
        // A full https:// link stays exactly as typed (so Drive-only output is unchanged).
        const link = /^https:\/\//i.test(item.link.trim()) ? item.link : normalizeLink(item.link);
        flat.push({ kind, itemIndex, link, type: item.type, isFolder, folderFileIndex: i });
      }
    }
  });

  const total = flat.length;
  // seq: the ad's number inside the card (1-based), shared by Drive files and posts.
  return flat.map((ad, idx) => ad.kind === 'post'
    ? { ...ad, seq: idx + 1, adName: buildAdName(row.adName.trim(), idx, total) }
    : { ...ad, seq: idx + 1, filename: buildCreativeFilename(row.adName, idx, total, ad.type), adName: buildAdName(row.adName, idx, total) });
}

// Drive ads only: { link, type, isFolder, folderFileIndex, filename, adName }.
export function getExpandedCreatives(row) {
  return getExpandedAds(row).filter(a => a.kind === 'drive');
}

// Post ads only: { postLink, collaboratorConfirmed, adName }.
export function getExpandedPosts(row) {
  return getExpandedAds(row)
    .filter(a => a.kind === 'post')
    .map(({ postLink, collaboratorConfirmed, adName }) => ({ postLink, collaboratorConfirmed, adName }));
}

// Primary text and headline are for Drive ads; posts keep their own caption. A card asks for the
// text unless every recognised link is a post (an empty or unrecognised link decides nothing yet).
export function needsAdText(row) {
  const kinds = (row.items || []).map(i => itemKind(i.link)).filter(k => k === 'post' || k === 'drive');
  return !(kinds.length > 0 && kinds.every(k => k === 'post'));
}

export function isPostLink(link) {
  return /^https:\/\/(www\.|m\.|web\.)?(instagram\.com|facebook\.com|fb\.com|fb\.watch)\/\S+$/i.test(normalizeLink(link));
}

// Instagram posts must have @kawanbantu as a collaborator before KawanBantu can run them as ads.
export const KAWANBANTU_IG = 'kawanbantu';

export function isInstagramLink(link) {
  return /^https:\/\/(www\.|m\.)?instagram\.com\/\S+$/i.test(normalizeLink(link));
}

// Every Instagram post in the submission, with where its tick lives (row id + item index).
export function getInstagramPosts(adRows) {
  return adRows.flatMap(row => getExpandedAds(row)
    .filter(a => a.kind === 'post' && isInstagramLink(a.postLink))
    .map(a => ({ rowId: row.id, pi: a.itemIndex, postLink: a.postLink, adName: a.adName, confirmed: a.collaboratorConfirmed })));
}

export function getLocalDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// The NGO's own Instagram account, used as the creator of its Partnership Ads. NGOs type it in many
// shapes ("@nama", "nama", "instagram.com/nama/?hl=id"): keep only the account name, lower case.
export function normalizeIgHandle(raw) {
  return (raw || '').trim()
    .replace(/^(https?:\/\/)?(www\.|m\.)?instagram\.com\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^@+/, '')
    .toLowerCase();
}

// First part of an Instagram link that is a post, reel, story or page, never an account: a pasted post
// link would otherwise read as the account "p" (found 2026-12-15). Keep in step with pipeline.py.
export const IG_NOT_ACCOUNTS = ['p', 'reel', 'reels', 'tv', 'stories', 's', 'explore', 'accounts', 'direct', 'share', 'about', 'legal', 'developer'];

// The link or name the NGO typed is a post/reel/story link, not its account.
export function isIgPostLike(raw) {
  return IG_NOT_ACCOUNTS.includes(normalizeIgHandle(raw));
}

// Instagram account names: letters, digits, dot and underscore, at most 30, no double dot.
// Never our own account and never a post link.
export function isIgHandle(raw) {
  const h = normalizeIgHandle(raw);
  return /^[a-z0-9._]{1,30}$/.test(h) && !h.includes('..') && !h.startsWith('.') && !h.endsWith('.')
    && !IG_NOT_ACCOUNTS.includes(h) && h !== KAWANBANTU_IG;
}
