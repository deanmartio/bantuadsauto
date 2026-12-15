import { buildAdName, driveItemId, getExpandedAds, isFolderLink, isGoogleNonDrive, isIgHandle, isIgPostLike, isNonIgLink, isPostLink, itemKind, needsAdText, normalizeIgHandle, KAWANBANTU_IG } from './driveUtils';
import { folderCheck } from './folderService';

// DOM ids for every field that can be missing, so the "belum lengkap" guide can jump to it.
export const fieldId = {
  ngoName: () => 'field-ngo-name',
  igHandle: () => 'field-ngo-instagram',
  adName: row => `field-kartu-${row.id}-name`,
  campaignLink: row => `field-kartu-${row.id}-link`,
  item: (row, li) => `field-kartu-${row.id}-item-${li}`,
  newLink: row => `field-kartu-${row.id}-new-link`,
  primaryText: row => `field-kartu-${row.id}-primary`,
  headline: row => `field-kartu-${row.id}-headline`,
};

// Every problem that blocks sending, with the field it belongs to.
// Each issue: { id, rowId, message } where id is the DOM id of the field.
export function getIssues(ngoName, adRows, igHandle) {
  const issues = [];
  const add = (id, rowId, message) => issues.push({ id, rowId, message });

  if (!ngoName.trim()) add(fieldId.ngoName(), null, 'Nama NGO wajib diisi.');
  // Required since 2026-12-15 (Dean): the pipeline makes the Partnership Ad with this account.
  if (!(igHandle || '').trim()) add(fieldId.igHandle(), null, 'Akun Instagram NGO wajib diisi.');
  else if (isNonIgLink(igHandle)) add(fieldId.igHandle(), null, 'Ini bukan link Instagram. Tulis nama akun Instagram NGO-mu, contoh: @yayasanpeduli.');
  else if (isIgPostLike(igHandle)) add(fieldId.igHandle(), null, 'Ini link postingan, bukan akun. Tulis nama akun Instagram NGO-mu, contoh: @yayasanpeduli.');
  else if (normalizeIgHandle(igHandle) === KAWANBANTU_IG) add(fieldId.igHandle(), null, 'Tulis akun Instagram NGO-mu sendiri, bukan @kawanbantu.');
  else if (!isIgHandle(igHandle)) add(fieldId.igHandle(), null, 'Akun Instagram belum benar. Tulis nama akunnya saja, contoh: @yayasanpeduli.');
  if (adRows.length === 0) add(null, null, 'Minimal 1 iklan harus ditambahkan.');

  // Where each Drive file or folder is used, to catch the same one twice: each use starts from the
  // folder's first file, so two uses send the same files and the processing blocks the submission.
  const driveUses = new Map();

  adRows.forEach((row, i) => {
    const n = i + 1;
    if (!row.adName.trim()) add(fieldId.adName(row), row.id, `Iklan ${n}: Nama iklan wajib diisi.`);
    if (!row.campaignLink.trim()) add(fieldId.campaignLink(row), row.id, `Iklan ${n}: Link halaman campaign wajib diisi.`);

    // One list of links per card: Drive files or folders and IG/FB posts, in any mix.
    const items = row.items || [];
    if (items.length === 0) add(fieldId.newLink(row), row.id, `Iklan ${n}: Tempel minimal 1 link Drive atau postingan.`);
    items.forEach((item, li) => {
      const id = fieldId.item(row, li);
      const where = `Iklan ${n}, konten ${li + 1}`;
      const kind = itemKind(item.link);
      if (kind === 'empty') add(id, row.id, `${where}: Link belum diisi.`);
      else if (kind === 'unknown' && isGoogleNonDrive(item.link)) add(id, row.id, `${where}: Ini link Google Docs/Sheets/Forms, bukan file Drive. Buka video atau gambarnya di Google Drive, lalu salin link-nya.`);
      else if (kind === 'unknown') add(id, row.id, `${where}: Tempel link Google Drive, Instagram atau Facebook.`);
      else if (kind === 'drive' && !driveItemId(item.link)) add(id, row.id, `${where}: Link Google Drive belum lengkap. Salin lagi lewat tombol Bagikan di Drive.`);
      else if (kind === 'post' && !isPostLink(item.link)) add(id, row.id, `${where}: Link postingan Instagram/Facebook belum lengkap.`);
      else if (kind === 'drive' && driveUses.has(driveItemId(item.link))) {
        add(id, row.id, `${where}: ${isFolderLink(item.link) ? 'Folder' : 'File'} ini sudah dipakai di ${driveUses.get(driveItemId(item.link))}. Setiap file atau folder cukup dipakai sekali.`);
      }
      else if (kind === 'drive' && isFolderLink(item.link)) {
        // A folder that is empty, not shared or holds fewer files than written stops the processing later,
        // so it is fixed here, before sending.
        const f = folderCheck(item.link);
        if (f.status === 'loading') add(id, row.id, `${where}: Isi folder masih dicek. Tunggu sebentar.`);
        else if (f.status === 'error') add(id, row.id, `${where}: ${f.error}`);
        else if (f.status === 'ok' && f.files.length === 0) {
          add(id, row.id, `${where}: Folder ini tidak berisi video atau gambar. Taruh file langsung di folder ini, bukan di sub-folder.`);
        } else if (f.status === 'ok' && (item.count || 1) > f.files.length) {
          add(id, row.id, `${where}: Folder ini hanya berisi ${f.files.length} file, tapi jumlahnya ditulis ${item.count}.`);
        }
      }
    });

    items.forEach((item, li) => {
      const key = itemKind(item.link) === 'drive' && driveItemId(item.link);
      if (key && !driveUses.has(key)) driveUses.set(key, `Iklan ${n}, konten ${li + 1}`);
    });

    // Posts keep their own caption; the text is only for Drive files.
    if (needsAdText(row)) {
      if (!row.primaryText.trim()) add(fieldId.primaryText(row), row.id, `Iklan ${n}: Primary text wajib diisi.`);
      if (!row.headline.trim()) add(fieldId.headline(row), row.id, `Iklan ${n}: Headline wajib diisi.`);
    }
  });

  // Every ad name Meta will get must be unique: a card "Abah" with 2 files gives "Abah 1" and "Abah 2",
  // which clash with another card named "Abah 1" (QA 2026-12-16). Same-name cards are shown by getDuplicateAdNames.
  const seen = new Map();
  adRows.forEach((row, i) => {
    const ads = getExpandedAds(row);
    ads.forEach((_, k) => {
      const name = buildAdName(row.adName.trim(), k, ads.length).toLowerCase();
      if (!row.adName.trim()) return;
      const first = seen.get(name);
      if (first && first.rowIndex !== i && adRows[first.rowIndex].adName.trim().toLowerCase() !== row.adName.trim().toLowerCase()) {
        add(fieldId.adName(row), row.id, `Iklan ${i + 1}: nama "${buildAdName(row.adName.trim(), k, ads.length)}" sama dengan iklan dari kartu ${first.rowIndex + 1}. Ganti nama salah satu kartu.`);
      }
      if (!first) seen.set(name, { rowIndex: i });
    });
  });

  return issues;
}

export function validate(ngoName, adRows, igHandle) {
  const errors = getIssues(ngoName, adRows, igHandle).map(i => i.message);
  return { errors, hasDuplicates: getDuplicateAdNames(adRows).size > 0 };
}

export function getDuplicateAdNames(adRows) {
  const names = adRows.map(r => r.adName.trim().toLowerCase());
  return new Set(names.filter((n, i) => n && names.indexOf(n) !== i));
}
