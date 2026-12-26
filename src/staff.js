/* stub */
const teamNoteUid = fid => { const f = state.files.find(x => x.id === fid); return f && teamIsWorkerNote(f) ? f.own : ''; };
SETTINGS_PAGES.staff = { title: 'Mera kaam', render: b => { b.textContent = 'x'; } };
