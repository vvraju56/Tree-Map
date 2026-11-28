import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Upload, Image as ImageIcon, UserRound, Mars, Venus, Sparkles, AlertCircle } from 'lucide-react';
import api, { apiErrorMessage } from '../services/api';

function formFromPerson(person) {
  return {
    originalName: person?.originalName || '',
    nickname: person?.nickname || '',
    gender: person?.gender || '',
    birthDate: person?.birthDate ? String(person.birthDate).slice(0, 10) : '',
    birthOrder: person?.birthOrder ?? '',
    instagramUsername: person?.instagramUsername || '',
    photo: person?.photo || '',
    notes: person?.notes || '',
    phone: person?.contact?.phone || person?.phone || '',
    email: person?.contact?.email || person?.email || '',
  };
}

export default function PersonModal({ isOpen, onClose, onSave, editPerson = null, saving = false, treeId = null }) {
  const [form, setForm] = useState(() => formFromPerson(editPerson));
  const [error, setError] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoMode, setPhotoMode] = useState('url');
  const modalRef = useRef(null);
  const firstInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const timer = setTimeout(() => firstInputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key !== 'Tab' || !modalRef.current) return;
      const focusable = modalRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handlePhoto = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) { setError('Photo must be smaller than 5 MB'); return; }
    if (!treeId) { setError('Open the tree before uploading a photo.'); return; }

    setError('');
    setUploadingPhoto(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setUploadingPhoto(false);
      setError('The image could not be read. Try another file.');
    };
    reader.onload = async () => {
      try {
        const { data } = await api.post('/members/photo', { treeId, dataUrl: String(reader.result) });
        if (!data?.url) throw new Error('The upload did not return an image URL');
        setForm((f) => ({ ...f, photo: data.url }));
      } catch (uploadError) {
        setError(apiErrorMessage(uploadError, 'Photo upload failed.'));
      } finally {
        setUploadingPhoto(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const removePhoto = async () => {
    const previousUrl = form.photo;
    setForm((f) => ({ ...f, photo: '' }));
    if (!editPerson?.id || !previousUrl || !previousUrl.startsWith('https://storage.googleapis.com/')) return;
    try {
      await api.delete(`/members/${editPerson.id}/photo`);
    } catch (removeError) {
      setForm((f) => ({ ...f, photo: previousUrl }));
      setError(apiErrorMessage(removeError, 'The photo could not be removed.'));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!editPerson && !form.originalName.trim() && !form.nickname.trim()) {
      setError('Add an original name or a nickname so this person can be found.');
      firstInputRef.current?.focus();
      return;
    }
    if (editPerson?.isUnknown && !form.originalName.trim() && !form.nickname.trim()) {
      setError('Enter a real name to identify this unknown person.');
      return;
    }
    const payload = {
      ...form,
      originalName: form.originalName.trim(),
      nickname: form.nickname.trim(),
      instagramUsername: form.instagramUsername.replace(/^@/, '').trim().toLowerCase(),
      birthOrder: form.birthOrder === '' ? null : Number(form.birthOrder),
      contact: { phone: form.phone.trim(), email: form.email.trim() },
    };
    delete payload.phone;
    delete payload.email;
    if (editPerson) {
      payload.isUnknown = false;
      payload.unknownKind = null;
    }
    onSave(payload);
  };

  const genderOptions = [
    { value: 'male', label: 'Male', icon: Mars },
    { value: 'female', label: 'Female', icon: Venus },
    { value: 'other', label: 'Other', icon: UserRound },
    { value: '', label: 'Prefer not to say', icon: UserRound },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button type="button" aria-label="Close dialog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
          <motion.div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-label={editPerson ? 'Edit person' : 'Add person'}
            initial={{ opacity: 0, y: 34, scale: .97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: .98 }}
            transition={{ type: 'spring', stiffness: 280, damping: 26 }}
            className="relative w-full sm:max-w-2xl max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7"
          >
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">{editPerson ? 'Edit person' : 'Add a person'}</h2>
                <p className="text-xs muted-text mt-1">{editPerson ? 'Update the details for this family member.' : 'Build your family story, one person at a time.'}</p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            {editPerson?.isUnknown && (
              <div className="mb-4 flex items-start gap-2 p-3 rounded-xl text-xs" style={{ background: 'rgba(59,130,246,.1)', border: '1px dashed rgba(59,130,246,.45)' }}>
                <Sparkles size={15} color="#3b82f6" className="shrink-0 mt-0.5" />
                <p className="muted-text">This is an <strong className="text-white">Unknown</strong> placeholder. Adding a real name keeps its ID and every existing relationship.</p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label-dark">Original name</label>
                  <input ref={firstInputRef} className="input-dark" value={form.originalName} onChange={set('originalName')} placeholder="Full original name" aria-label="Original name" />
                </div>
                <div>
                  <label className="label-dark">Nickname</label>
                  <input className="input-dark" value={form.nickname} onChange={set('nickname')} placeholder="Family nickname" aria-label="Nickname" />
                </div>
              </div>

              <div>
                <label className="label-dark">Gender</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {genderOptions.map(({ value, label, icon: Icon }) => (
                    <button key={label} type="button" onClick={() => setForm((f) => ({ ...f, gender: value }))} className="btn-ghost !justify-center !px-2 !text-xs" style={form.gender === value ? { background: 'rgba(59,130,246,.18)', borderColor: 'rgba(59,130,246,.5)', color: '#fff' } : undefined} aria-pressed={form.gender === value}>
                      <Icon size={14} /> {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label-dark">Date of birth</label>
                  <input type="date" className="input-dark" value={form.birthDate} onChange={set('birthDate')} aria-label="Date of birth" />
                </div>
                <div>
                  <label className="label-dark">Birth order</label>
                  <input type="number" min="1" className="input-dark" value={form.birthOrder} onChange={set('birthOrder')} placeholder="e.g. 2" aria-label="Birth order" />
                </div>
                <div>
                  <label className="label-dark">Instagram username</label>
                  <input className="input-dark" value={form.instagramUsername} onChange={set('instagramUsername')} placeholder="@username" aria-label="Instagram username" />
                </div>
                <div>
                  <label className="label-dark">Phone</label>
                  <input className="input-dark" value={form.phone} onChange={set('phone')} placeholder="+91 …" aria-label="Phone" />
                </div>
              </div>

              <div>
                <label className="label-dark">Email</label>
                <input type="email" className="input-dark" value={form.email} onChange={set('email')} placeholder="name@example.com" aria-label="Email" />
              </div>

              <div>
                <label className="label-dark">Profile photo</label>
                <div className="flex gap-2 mb-2">
                  <button type="button" className="btn-ghost !py-2 !text-xs" onClick={() => setPhotoMode('url')} style={photoMode === 'url' ? { borderColor: '#3b82f6', color: '#3b82f6' } : undefined}><ImageIcon size={14} /> Photo URL</button>
                  <button type="button" className="btn-ghost !py-2 !text-xs" onClick={() => setPhotoMode('upload')} style={photoMode === 'upload' ? { borderColor: '#3b82f6', color: '#3b82f6' } : undefined}><Upload size={14} /> Upload file</button>
                </div>
                {photoMode === 'url' ? (
                  <input className="input-dark" value={form.photo} onChange={set('photo')} placeholder="https://…" aria-label="Profile photo URL" />
                ) : (
                  <div className="flex items-center gap-3 p-3 rounded-xl" style={{ background: 'rgba(255,255,255,.04)', border: '1px dashed rgba(59,130,246,.35)' }}>
                    <label className="flex items-center gap-3 flex-1 cursor-pointer" aria-label="Upload member photo">
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handlePhoto} disabled={uploadingPhoto} />
                      {form.photo ? <img src={form.photo} alt="Selected profile preview" className="w-12 h-12 rounded-xl object-cover" /> : <Upload size={18} color="#3b82f6" />}
                      <span className="text-xs muted-text">{uploadingPhoto ? 'Uploading…' : form.photo ? 'Change photo' : 'Choose an image (max 5 MB)'}</span>
                    </label>
                    {form.photo && (
                      <button type="button" onClick={removePhoto} className="text-xs text-[#fca5a5] hover:text-white" aria-label="Remove photo">Remove</button>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="label-dark">Notes</label>
                <textarea className="input-dark resize-none" rows={3} value={form.notes} onChange={set('notes')} placeholder="Stories, memories, or anything worth remembering…" aria-label="Notes" />
              </div>

              {error && <p role="alert" className="flex items-center gap-2 text-xs text-[#fca5a5]"><AlertCircle size={14} /> {error}</p>}

              <div className="flex gap-3 pt-2">
                <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
                <button type="submit" className="btn-primary flex-1" disabled={saving || uploadingPhoto}>{uploadingPhoto ? 'Uploading…' : saving ? 'Saving…' : editPerson ? 'Save changes' : 'Add person'}</button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
