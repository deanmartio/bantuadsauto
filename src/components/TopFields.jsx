import { Label, FieldError, Hint } from './ui';
import { fieldId } from '../utils/validation';

export default function TopFields({ ngoName, igHandle, onChange, error, igError }) {
  return (
    <section className="grid gap-5 sm:grid-cols-2 max-w-2xl">
      <div>
        <Label htmlFor={fieldId.ngoName()} required>Nama NGO</Label>
        <input
          id={fieldId.ngoName()}
          type="text"
          value={ngoName}
          onChange={e => onChange('ngoName', e.target.value)}
          placeholder="Contoh: Yayasan Peduli Anak"
          aria-invalid={Boolean(error) || undefined}
          className="field"
        />
        <FieldError>{error}</FieldError>
      </div>
      <div>
        <Label htmlFor={fieldId.igHandle()} required>Akun Instagram NGO</Label>
        <input
          id={fieldId.igHandle()}
          type="text"
          value={igHandle}
          onChange={e => onChange('igHandle', e.target.value)}
          placeholder="Contoh: @yayasanpeduli"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={Boolean(igError) || undefined}
          className="field"
        />
        <FieldError>{igError}</FieldError>
        {!igError && <Hint>Untuk Partnership Ads: iklan tampil atas nama NGO-mu dan @kawanbantu.</Hint>}
      </div>
    </section>
  );
}
