import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  GitBranch, Users, Link2, HelpCircle, Globe2, Lock, Shield, UserCog,
  Download, Upload, ScrollText, Settings2, Search, Plus, Trash2, Pencil,
  CheckCircle2, RefreshCw, Languages, X, Copy,
} from 'lucide-react';
import toast from 'react-hot-toast';
import AppShell from '../components/AppShell';
import StatCard from '../components/StatCard';
import EmptyState from '../components/EmptyState';
import { TreeCardSkeleton } from '../components/Skeleton';
import api, { apiErrorMessage } from '../services/api';
import useAuthStore, { can, isMainAdmin } from '../store/authStore';

const SECTIONS = [
  { key: 'overview', label: 'Overview', icon: GitBranch },
  { key: 'family-trees', label: 'Family trees', icon: GitBranch },
  { key: 'people', label: 'People', icon: Users },
  { key: 'relationships', label: 'Relationships', icon: Link2 },
  { key: 'public-sharing', label: 'Public sharing', icon: Globe2 },
  { key: 'admins', label: 'Admins', icon: UserCog },
  { key: 'users', label: 'Users', icon: Users },
  { key: 'dictionary', label: 'Dictionary', icon: Languages },
  { key: 'import-history', label: 'Import history', icon: Upload },
  { key: 'export-history', label: 'Export history', icon: Download },
  { key: 'activity-logs', label: 'Activity logs', icon: ScrollText },
  { key: 'settings', label: 'Settings', icon: Settings2 },
];

const PERMISSIONS = [
  'tree.create', 'tree.view', 'tree.edit', 'tree.delete', 'tree.publish', 'tree.download', 'tree.upload',
  'person.create', 'person.edit', 'person.delete', 'relationship.edit', 'unknown.manage',
  'invite.manage', 'dictionary.manage', 'admin.manage', 'user.manage', 'audit.view', 'settings.manage',
];

const ROLES = ['user', 'admin', 'main_admin'];
const EMPTY_DICT = { key: '', english: '', tamil: '', tanglish: '', alternatives: '', region: '' };

function DataTable({ columns, rows, empty = 'No records found.' }) {
  if (!rows?.length) return <EmptyState compact icon={Search} title="Nothing here yet" subtitle={empty} />;
  return (
    <div className="glass-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[680px]">
          <thead><tr className="text-left text-[10px] uppercase tracking-wider muted-text" style={{ background: 'rgba(255,255,255,.035)' }}>{columns.map((c) => <th key={c} className="px-4 py-3 font-semibold">{c}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={row.id || i} className="border-t border-white/5 hover:bg-white/[.03]">{row.cells.map((cell, j) => <td key={j} className="px-4 py-3 text-xs text-white/85 align-top">{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

const ago = (value) => value ? new Date(value).toLocaleString() : '—';

export default function Admin() {
  const [params, setParams] = useSearchParams();
  const currentUser = useAuthStore((s) => s.user);
  const mainAdmin = useAuthStore(isMainAdmin);
  const canManageUsers = useAuthStore((s) => can(s, 'user.manage'));
  const canManageSettings = useAuthStore((s) => can(s, 'settings.manage'));
  const canViewAudit = useAuthStore((s) => can(s, 'audit.view'));
  const canManageDictionary = useAuthStore((s) => can(s, 'dictionary.manage'));

  const visibleSections = SECTIONS.filter(({ key }) => {
    if (key === 'admins') return mainAdmin;
    if (['family-trees', 'public-sharing', 'people', 'relationships', 'import-history', 'export-history', 'activity-logs'].includes(key)) return canViewAudit;
    if (key === 'dictionary') return canManageDictionary;
    if (key === 'settings') return canManageSettings;
    return true;
  });
  const sectionParam = params.get('section');
  const section = visibleSections.some((s) => s.key === sectionParam) ? sectionParam : 'overview';
  const [stats, setStats] = useState(null);
  const [trees, setTrees] = useState([]);
  const [people, setPeople] = useState([]);
  const [relationships, setRelationships] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [importHistory, setImportHistory] = useState([]);
  const [exportHistory, setExportHistory] = useState([]);
  const [dictionaryTerms, setDictionaryTerms] = useState([]);
  const [pendingTerms, setPendingTerms] = useState([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [adminForm, setAdminForm] = useState({ name: '', email: '', password: '', permissions: [] });
  const [adminSettings, setAdminSettings] = useState({});
  const baselineSettingsRef = useRef({});
  const [createdAdmin, setCreatedAdmin] = useState(null);
  const [credentialCopied, setCredentialCopied] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [userForm, setUserForm] = useState({ name: '', email: '', status: 'active', role: 'user' });
  const [dictForm, setDictForm] = useState(EMPTY_DICT);

  const load = useCallback(async () => {
    setLoading(true);
    const skip = Promise.resolve({ data: {} });
    const tasks = [
      ['statistics', api.get('/admin/stats')],
      ['trees', canViewAudit ? api.get('/admin/trees') : skip],
      ['administrators', mainAdmin ? api.get('/admin/admins') : skip],
      ['users', api.get('/admin/users')],
      ['activity log', canViewAudit ? api.get('/admin/activity-logs') : skip],
      ['import history', canViewAudit ? api.get('/admin/import-history') : skip],
      ['export history', canViewAudit ? api.get('/admin/export-history') : skip],
      ['global settings', canManageSettings ? api.get('/admin/settings') : skip],
    ];
    const reportFailures = (labels, results) => {
      const failures = results
        .map((result, index) => result.status === 'rejected'
          ? `${labels[index]}: ${apiErrorMessage(result.reason)}`
          : null)
        .filter(Boolean);
      if (failures.length) toast.error(`Could not load ${failures.join('; ')}`);
    };
    const results = await Promise.allSettled(tasks.map(([, request]) => request));
    reportFailures(tasks.map(([label]) => label), results);
    if (results[0].status === 'fulfilled') setStats(results[0].value.data.stats || {});
    if (results[1].status === 'fulfilled') setTrees(results[1].value.data.trees || []);
    if (results[2].status === 'fulfilled') setAdmins(results[2].value.data.admins || []);
    if (results[3].status === 'fulfilled') setUsers(results[3].value.data.users || []);
    if (results[4].status === 'fulfilled') setLogs(results[4].value.data.logs || []);
    if (results[5].status === 'fulfilled') setImportHistory(results[5].value.data.history || []);
    if (results[6].status === 'fulfilled') setExportHistory(results[6].value.data.history || []);
    if (results[7].status === 'fulfilled') {
      const settings = results[7].value.data.settings || {};
      baselineSettingsRef.current = settings;
      setAdminSettings(settings);
    }
    if (canViewAudit && (section === 'people' || section === 'relationships')) {
      const extraLabels = ['people', 'relationships'];
      const extra = await Promise.allSettled([api.get('/admin/people'), api.get('/admin/relationships')]);
      reportFailures(extraLabels, extra);
      if (extra[0].status === 'fulfilled') setPeople(extra[0].value.data.people || []);
      if (extra[1].status === 'fulfilled') setRelationships(extra[1].value.data.relationships || []);
    }
    if (canManageDictionary && section === 'dictionary') {
      const extraLabels = ['dictionary terms', 'pending dictionary terms'];
      const extra = await Promise.allSettled([
        api.get('/admin/dictionary'),
        api.get('/admin/dictionary/pending'),
      ]);
      reportFailures(extraLabels, extra);
      if (extra[0].status === 'fulfilled') setDictionaryTerms(extra[0].value.data.terms || []);
      if (extra[1].status === 'fulfilled') setPendingTerms(extra[1].value.data.terms || []);
    }
    setLoading(false);
  }, [canManageDictionary, canManageSettings, canViewAudit, mainAdmin, section]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => { if (active) load(); });
    return () => { active = false; };
  }, [load]);

  const addAdmin = async (e) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/admin/admins', adminForm);
      setAdminForm({ name: '', email: '', password: '', permissions: [] });
      if (data?.temporaryPassword) {
        setCreatedAdmin({ email: adminForm.email, password: data.temporaryPassword });
        setCredentialCopied(false);
      } else {
        toast.success('Admin added');
      }
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not add admin')); }
  };

  const updatePermissions = async (admin) => {
    try {
      await api.put(`/admin/admins/${admin.id}/permissions`, { permissions: admin.permissions || [] });
      toast.success('Permissions updated');
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not update permissions')); }
  };

  const removeAdmin = async (admin) => {
    if (!window.confirm(`Remove ${admin.name || admin.email} as admin?`)) return;
    try { await api.delete(`/admin/admins/${admin.id}`); toast.success('Admin removed'); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not remove admin')); }
  };

  const openUserEdit = (user) => {
    setEditingUser(user);
    setUserForm({ name: user.name || '', email: user.email || '', status: user.status || 'active', role: user.role || 'user' });
  };

  const saveUser = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    const payload = { name: userForm.name, email: userForm.email, status: userForm.status };
    if (mainAdmin) payload.role = userForm.role;
    try {
      await api.put(`/admin/users/${editingUser.id}`, payload);
      toast.success('User updated');
      setEditingUser(null);
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not update user')); }
  };

  const deleteUser = async (user) => {
    if (currentUser?.id === user.id) { toast.error('You cannot delete your own account.'); return; }
    if (user.role === 'main_admin') { toast.error('The main admin account cannot be deleted.'); return; }
    if (!window.confirm(`Delete ${user.name || user.email}? This cannot be undone.`)) return;
    try { await api.delete(`/admin/users/${user.id}`); toast.success('User deleted'); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not delete user')); }
  };

  const createTerm = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/dictionary', {
        ...dictForm,
        key: dictForm.key.trim(),
        alternatives: dictForm.alternatives.split(',').map((s) => s.trim()).filter(Boolean),
      });
      toast.success('Term submitted for approval');
      setDictForm(EMPTY_DICT);
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not create term')); }
  };

  const reviewTerm = async (term, action) => {
    try {
      await api.post(`/admin/dictionary/${term.id}/${action}`);
      toast.success(action === 'approve' ? 'Term approved' : 'Term rejected');
      load();
    } catch (err) { toast.error(apiErrorMessage(err, `Could not ${action} term`)); }
  };

  const saveSettings = async () => {
    if (!canManageSettings) return;
    const changed = Object.fromEntries(
      Object.entries(adminSettings).filter(([key, value]) => baselineSettingsRef.current[key] !== value)
    );
    if (!Object.keys(changed).length) { toast('No settings changed'); return; }
    try {
      const { data } = await api.put('/admin/settings', { settings: changed });
      const settings = data?.settings || { ...baselineSettingsRef.current, ...changed };
      baselineSettingsRef.current = settings;
      setAdminSettings(settings);
      toast.success('Admin settings saved');
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save settings')); }
  };

  const searchFilter = (list, fields) => list.filter((row) => !query.trim() || fields.some((f) => String(row[f] ?? '').toLowerCase().includes(query.trim().toLowerCase())));

  const renderSection = () => {
    if (loading && section === 'overview') return <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{Array.from({ length: 8 }, (_, i) => <TreeCardSkeleton key={i} />)}</div>;

    if (section === 'overview') {
      const cards = [
        { label: 'Trees', value: stats?.trees ?? trees.length, icon: GitBranch, accent: '#3b82f6' },
        { label: 'People', value: stats?.people ?? '—', icon: Users, accent: '#a78bfa' },
        { label: 'Relationships', value: stats?.relationships ?? '—', icon: Link2, accent: '#7bb3ff' },
        { label: 'Unknown people', value: stats?.unknownPeople ?? '—', icon: HelpCircle, accent: '#fbbf24' },
        { label: 'Public trees', value: stats?.publicTrees ?? trees.filter((t) => t.visibility === 'public').length, icon: Globe2, accent: '#86efac' },
        { label: 'Private trees', value: stats?.privateTrees ?? trees.filter((t) => t.visibility === 'private').length, icon: Lock, accent: '#c4a4ff' },
        { label: 'Admins', value: stats?.admins ?? admins.length, icon: Shield, accent: '#fca5a5' },
        { label: 'Users', value: stats?.users ?? users.length, icon: Users, accent: '#93c5fd' },
      ];
      return (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{cards.map((c, i) => <StatCard key={c.label} {...c} delay={i * .03} />)}</div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="glass-card p-5">
              <h3 className="text-base font-semibold mb-4 text-gradient">Recent trees</h3>
              <DataTable columns={['Tree', 'Visibility', 'Updated']} rows={trees.slice(0, 8).map((t) => ({ id: t.id, cells: [<span key="a" className="font-semibold">{t.title}</span>, <span key="b" className="pill !text-[10px] capitalize">{t.visibility}</span>, ago(t.updatedAt)] }))} />
            </div>
            <div className="glass-card p-5">
              <h3 className="text-base font-semibold mb-4 text-gradient">Recent activity</h3>
              <DataTable columns={['Action', 'Details', 'When']} rows={logs.slice(0, 8).map((l) => ({ id: l.id || l._id, cells: [<span key="a" className="capitalize">{String(l.action || '').replaceAll('_', ' ')}</span>, <span key="b" className="truncate block max-w-[220px] muted-text">{typeof l.details === 'object' ? JSON.stringify(l.details).slice(0, 80) : l.details || '—'}</span>, ago(l.createdAt)] }))} empty="No activity recorded yet." />
            </div>
          </div>
        </div>
      );
    }

    if (section === 'family-trees' || section === 'public-sharing') {
      const list = section === 'public-sharing' ? trees.filter((t) => t.visibility !== 'private') : trees;
      return (
        <div className="space-y-4">
          <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Search trees…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search trees" /></div>
          <DataTable columns={['Title', 'Owner', 'Visibility', 'People', 'Links', 'Updated']} rows={searchFilter(list, ['title', 'description']).map((t) => ({ id: t.id, cells: [<span key="a" className="font-semibold">{t.title}</span>, t.owner?.name || t.ownerName || '—', <span key="b" className="pill !text-[10px] capitalize">{t.visibility}</span>, t.memberCount ?? '—', t.relationshipCount ?? '—', ago(t.updatedAt)] }))} empty="No trees available." />
        </div>
      );
    }

    if (section === 'people' || section === 'relationships') {
      const isPeople = section === 'people';
      const list = isPeople ? people : relationships;
      return (
        <div className="space-y-4">
          <p className="text-xs muted-text">{isPeople ? 'All people across KinMap trees.' : 'All typed relationship edges across KinMap trees.'}</p>
          <DataTable
            columns={isPeople ? ['Name', 'Nickname', 'Gender', 'Unknown', 'Tree'] : ['Type', 'From', 'To', 'Lineage', 'Kind']}
            rows={list.map((item) => ({ id: item.id, cells: isPeople ? [item.originalName || item.displayName, item.nickname || '—', item.gender || '—', item.isUnknown ? <span key="u" className="pill !text-[10px]">Unknown</span> : 'No', item.treeId?.slice(-8) || '—'] : [item.relationshipType || item.relationType, String(item.personA || item.source || '').slice(-8), String(item.personB || item.target || '').slice(-8), item.lineage || '—', item.kind || '—'] }))}
            empty={isPeople ? 'No people found.' : 'No relationships found.'}
          />
        </div>
      );
    }

    if (section === 'admins' && !mainAdmin) {
      return <EmptyState compact icon={Lock} title="Main admin only" subtitle="Only the main administrator can manage administrator accounts." />;
    }

    if (section === 'admins') {
      return (
        <div className="space-y-6">
          <form onSubmit={addAdmin} className="glass-card p-5 space-y-4 max-w-3xl">
            <h3 className="text-base font-semibold text-gradient">Add an admin</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input className="input-dark" placeholder="Name" value={adminForm.name} onChange={(e) => setAdminForm((f) => ({ ...f, name: e.target.value }))} aria-label="Admin name" required />
              <input type="email" className="input-dark" placeholder="Email" value={adminForm.email} onChange={(e) => setAdminForm((f) => ({ ...f, email: e.target.value }))} aria-label="Admin email" required />
              <input type="password" className="input-dark" placeholder="Initial password" value={adminForm.password} onChange={(e) => setAdminForm((f) => ({ ...f, password: e.target.value }))} aria-label="Initial password" required minLength={6} />
            </div>
            <div>
              <p className="label-dark mb-2">Permissions</p>
              <div className="flex flex-wrap gap-2">
                {PERMISSIONS.map((p) => (
                  <label key={p} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer" style={{ background: 'rgba(255,255,255,.04)' }}>
                    <input type="checkbox" className="accent-[#3b82f6]" checked={adminForm.permissions.includes(p)} onChange={(e) => setAdminForm((f) => ({ ...f, permissions: e.target.checked ? [...f.permissions, p] : f.permissions.filter((x) => x !== p) }))} /> {p}
                  </label>
                ))}
              </div>
            </div>
            <button type="submit" className="btn-primary"><Plus size={15} /> Add admin</button>
          </form>
          <DataTable columns={['Admin', 'Role', 'Permissions', 'Status', 'Actions']} rows={admins.map((a) => ({ id: a.id, cells: [<span key="n"><span className="block font-semibold">{a.name || 'Unnamed'}</span><span className="block text-[10px] muted-text">{a.email}</span></span>, <span key="r" className="capitalize">{a.role || 'admin'}</span>, <span key="p" className="text-[10px] muted-text">{(a.permissions || []).join(', ') || 'none'}</span>, <span key="s" className="pill !text-[10px]">{a.status || 'active'}</span>, <span key="x" className="flex gap-1"><button type="button" onClick={() => updatePermissions(a)} className="p-1.5 rounded-lg muted-text hover:text-white" aria-label={`Update ${a.name} permissions`}><Pencil size={13} /></button><button type="button" onClick={() => removeAdmin(a)} className="p-1.5 rounded-lg muted-text hover:text-[#fca5a5]" aria-label={`Remove ${a.name}`}><Trash2 size={13} /></button></span>] }))} empty="No admins found." />
        </div>
      );
    }

    if (section === 'users') {
      return (
        <div className="space-y-4">
          <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Search users…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search users" /></div>
          <DataTable
            columns={['Avatar', 'Name', 'Email', 'Role', 'Status', 'Language', 'Joined', 'Actions']}
            rows={searchFilter(users, ['name', 'email', 'role', 'status']).map((u) => ({
              id: u.id,
              cells: [
                u.avatar
                  ? <img key="av" src={u.avatar} alt="" className="w-8 h-8 rounded-full object-cover" />
                  : <span key="av" className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold" style={{ background: 'rgba(255,255,255,.08)' }}>{String(u.name || u.email || '?').trim().charAt(0).toUpperCase()}</span>,
                <span key="n" className="font-semibold">{u.name || 'Unnamed'}</span>,
                u.email,
                <span key="r" className="capitalize">{u.role || 'user'}</span>,
                <span key="s" className="pill !text-[10px]">{u.status || 'active'}</span>,
                u.language || 'all',
                ago(u.createdAt),
                <span key="x" className="flex gap-1">
                  {canManageUsers && <button type="button" onClick={() => openUserEdit(u)} className="p-1.5 rounded-lg muted-text hover:text-white" aria-label={`Edit ${u.name || u.email}`}><Pencil size={13} /></button>}
                  {mainAdmin && <button type="button" onClick={() => deleteUser(u)} className="p-1.5 rounded-lg muted-text hover:text-[#fca5a5]" aria-label={`Delete ${u.name || u.email}`}><Trash2 size={13} /></button>}
                </span>,
              ],
            }))}
            empty="No users found."
          />
          {editingUser && (
            <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
              <button type="button" aria-label="Close dialog" className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={() => setEditingUser(null)} />
              <form onSubmit={saveUser} className="relative w-full max-w-sm glass-card p-6 space-y-4" role="dialog" aria-modal="true" aria-label="Edit user">
                <div className="flex items-start justify-between gap-3">
                  <div><h2 className="text-lg font-semibold text-gradient">Edit user</h2><p className="text-xs muted-text mt-1">{editingUser.email}</p></div>
                  <button type="button" onClick={() => setEditingUser(null)} className="p-1 rounded-lg muted-text hover:text-white" aria-label="Close"><X size={16} /></button>
                </div>
                <div className="grid grid-cols-1 gap-3">
                  <input className="input-dark" placeholder="Name" value={userForm.name} onChange={(e) => setUserForm((f) => ({ ...f, name: e.target.value }))} aria-label="User name" required />
                  <input type="email" className="input-dark" placeholder="Email" value={userForm.email} onChange={(e) => setUserForm((f) => ({ ...f, email: e.target.value }))} aria-label="User email" required />
                  <div>
                    <p className="label-dark mb-2">Status</p>
                    <select className="input-dark" value={userForm.status} onChange={(e) => setUserForm((f) => ({ ...f, status: e.target.value }))} aria-label="User status">
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </div>
                  {mainAdmin && (
                    <div>
                      <p className="label-dark mb-2">Role</p>
                      <select className="input-dark" value={userForm.role} onChange={(e) => setUserForm((f) => ({ ...f, role: e.target.value }))} aria-label="User role">
                        {ROLES.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
                      </select>
                    </div>
                  )}
                </div>
                <div className="flex gap-3"><button type="button" className="btn-ghost flex-1" onClick={() => setEditingUser(null)}>Cancel</button><button type="submit" className="btn-primary flex-1">Save</button></div>
              </form>
            </div>
          )}
        </div>
      );
    }

    if (section === 'dictionary') {
      const approvedCount = dictionaryTerms.filter((t) => t.approved).length;
      return (
        <div className="space-y-6">
          <div className="glass-card p-5 max-w-3xl">
            <h3 className="text-base font-semibold text-gradient">Add a dictionary term</h3>
            <p className="text-xs muted-text mt-1 mb-4">New terms are submitted as pending and appear in the approval queue below.</p>
            <form onSubmit={createTerm} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input className="input-dark" placeholder="Key" value={dictForm.key} onChange={(e) => setDictForm((f) => ({ ...f, key: e.target.value }))} aria-label="Term key" required />
                <input className="input-dark" placeholder="English" value={dictForm.english} onChange={(e) => setDictForm((f) => ({ ...f, english: e.target.value }))} aria-label="English term" required />
                <input className="input-dark" placeholder="Tamil" value={dictForm.tamil} onChange={(e) => setDictForm((f) => ({ ...f, tamil: e.target.value }))} aria-label="Tamil term" required />
                <input className="input-dark" placeholder="Tanglish" value={dictForm.tanglish} onChange={(e) => setDictForm((f) => ({ ...f, tanglish: e.target.value }))} aria-label="Tanglish term" required />
                <input className="input-dark" placeholder="Alternatives (comma separated)" value={dictForm.alternatives} onChange={(e) => setDictForm((f) => ({ ...f, alternatives: e.target.value }))} aria-label="Alternatives" />
                <input className="input-dark" placeholder="Region (optional)" value={dictForm.region} onChange={(e) => setDictForm((f) => ({ ...f, region: e.target.value }))} aria-label="Region" />
              </div>
              <button type="submit" className="btn-primary"><Plus size={15} /> Submit term</button>
            </form>
          </div>

          <div className="glass-card px-5 py-4 flex flex-wrap gap-x-6 gap-y-2 text-xs">
            <span className="muted-text">Total terms: <span className="text-white font-semibold">{dictionaryTerms.length}</span></span>
            <span className="muted-text">Approved: <span className="font-semibold" style={{ color: '#86efac' }}>{approvedCount}</span></span>
            <span className="muted-text">Pending: <span className="font-semibold" style={{ color: '#fbbf24' }}>{pendingTerms.length}</span></span>
          </div>

          <div className="space-y-4">
            <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Search terms…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search dictionary terms" /></div>
            <h3 className="text-base font-semibold text-gradient">Pending approvals</h3>
            <DataTable
              columns={['Key', 'English', 'Tamil', 'Tanglish', 'Region', 'By', 'When', 'Actions']}
              rows={searchFilter(pendingTerms, ['key', 'english', 'tamil', 'tanglish', 'region']).map((t) => ({
                id: t.id,
                cells: [
                  <span key="k" className="font-semibold">{t.key || '—'}</span>,
                  t.english || '—',
                  t.tamil || '—',
                  t.tanglish || '—',
                  t.region || '—',
                  t.createdBy?.name || (typeof t.createdBy === 'string' ? String(t.createdBy).slice(-8) : '—'),
                  ago(t.createdAt),
                  <span key="x" className="flex gap-1">
                    <button type="button" onClick={() => reviewTerm(t, 'approve')} className="p-1.5 rounded-lg muted-text hover:text-[#86efac]" aria-label={`Approve ${t.key || 'term'}`}><CheckCircle2 size={14} /></button>
                    <button type="button" onClick={() => reviewTerm(t, 'reject')} className="p-1.5 rounded-lg muted-text hover:text-[#fca5a5]" aria-label={`Reject ${t.key || 'term'}`}><X size={14} /></button>
                  </span>,
                ],
              }))}
              empty="No terms awaiting approval."
            />
            <h3 className="text-base font-semibold text-gradient pt-2">All terms</h3>
            <DataTable
              columns={['Key', 'English', 'Tamil', 'Tanglish', 'Region', 'Status', 'When']}
              rows={searchFilter(dictionaryTerms, ['key', 'english', 'tamil', 'tanglish', 'region']).map((t) => ({
                id: t.id,
                cells: [
                  <span key="k" className="font-semibold">{t.key || '—'}</span>,
                  t.english || '—',
                  t.tamil || '—',
                  t.tanglish || '—',
                  t.region || '—',
                  <span key="s" className="pill !text-[10px]">{t.approved ? 'approved' : 'pending'}</span>,
                  ago(t.createdAt),
                ],
              }))}
              empty="No dictionary terms yet."
            />
          </div>
        </div>
      );
    }

    if (section === 'import-history') {
      return (
        <div className="space-y-4">
          <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Search imports…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search imports" /></div>
          <DataTable
            columns={['File', 'Tree', 'User', 'Summary', 'When']}
            rows={searchFilter(importHistory, ['filename', 'treeTitle', 'userName', 'summary']).map((h) => ({
              id: h.id,
              cells: [
                <span key="f" className="font-semibold">{h.filename || '—'}</span>,
                h.treeTitle || '—',
                h.userName || '—',
                <span key="s" className="block max-w-[260px] truncate muted-text">{typeof h.summary === 'object' && h.summary !== null ? JSON.stringify(h.summary).slice(0, 90) : h.summary || '—'}</span>,
                ago(h.createdAt),
              ],
            }))}
            empty="No imports recorded."
          />
        </div>
      );
    }

    if (section === 'export-history') {
      return (
        <div className="space-y-4">
          <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Search exports…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search exports" /></div>
          <DataTable
            columns={['Tree', 'Format', 'User', 'When']}
            rows={searchFilter(exportHistory, ['treeTitle', 'format', 'userName']).map((h) => ({
              id: h.id,
              cells: [
                <span key="t" className="font-semibold">{h.treeTitle || '—'}</span>,
                <span key="f" className="pill !text-[10px] uppercase">{h.format || '—'}</span>,
                h.userName || '—',
                ago(h.createdAt),
              ],
            }))}
            empty="No exports recorded."
          />
        </div>
      );
    }

    if (section === 'activity-logs') {
      return (
        <div className="space-y-4">
          <div className="relative max-w-sm"><Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder="Filter logs…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter logs" /></div>
          <DataTable columns={['Action', 'User', 'Tree', 'Details', 'IP', 'When']} rows={searchFilter(logs, ['action', 'ip']).map((l) => ({ id: l.id || l._id, cells: [<span key="a" className="capitalize font-medium">{String(l.action || '').replaceAll('_', ' ')}</span>, l.userId?.name || l.user?.name || String(l.userId || '').slice(-8), String(l.treeId || '').slice(-8), <span key="d" className="block max-w-[240px] truncate muted-text">{typeof l.details === 'object' ? JSON.stringify(l.details).slice(0, 90) : l.details || '—'}</span>, l.ip || '—', ago(l.createdAt)] }))} empty="No log entries found." />
        </div>
      );
    }

    if (section === 'settings') {
      if (!canManageSettings) {
        return <EmptyState compact icon={Lock} title="Settings access required" subtitle="Your administrator role does not include settings management." />;
      }
      return (
        <div className="glass-card p-6 max-w-2xl space-y-4">
          <h3 className="text-base font-semibold text-gradient">Global settings</h3>
          <p className="text-xs muted-text">Only changed values are sent when you save.</p>
          {[
            ['allowRegistration', 'Allow new registrations'],
            ['allowPublicTrees', 'Allow public tree publishing'],
            ['requireEmailVerification', 'Require email verification'],
            ['maintenanceMode', 'Maintenance mode'],
          ].map(([key, label]) => (
            <label key={key} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer" style={{ background: 'rgba(255,255,255,.04)' }}>
              <input type="checkbox" className="accent-[#3b82f6]" checked={Boolean(adminSettings[key])} onChange={(e) => setAdminSettings((s) => ({ ...s, [key]: e.target.checked }))} /> {label}
            </label>
          ))}
          <button type="button" onClick={saveSettings} className="btn-primary"><CheckCircle2 size={15} /> Save settings</button>
        </div>
      );
    }

    return null;
  };

  return (
    <AppShell title="Admin Console" subtitle="Manage KinMap across your deployment" fullWidth>
      <div className="flex flex-wrap gap-2 mb-6">
        {visibleSections.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" onClick={() => { setParams({ section: key }); setQuery(''); }} className="btn-ghost !text-[11px] sm:!text-xs" style={section === key ? { borderColor: '#3b82f6', color: '#3b82f6', background: 'rgba(59,130,246,.12)' } : undefined}>
            <Icon size={13} /> {label}
          </button>
        ))}
        <button type="button" onClick={load} className="btn-ghost !text-xs" aria-label="Refresh admin data"><RefreshCw size={14} /> Refresh</button>
      </div>

      {loading && <p className="flex items-center gap-2 text-xs muted-text mb-4"><span className="w-3 h-3 rounded-full border-2 border-white/20 border-t-[#3b82f6] animate-spin" /> Loading admin data…</p>}
      {renderSection()}

      {createdAdmin && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
          <button type="button" aria-label="Close credentials dialog" className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={() => setCreatedAdmin(null)} />
          <div className="relative w-full max-w-md glass-card p-6 space-y-4" role="dialog" aria-modal="true" aria-label="Temporary admin password">
            <div>
              <h2 className="text-lg font-semibold text-gradient">Save this temporary password</h2>
              <p className="text-xs muted-text mt-1">It was generated for {createdAdmin.email} and is shown only here. Copy it before closing.</p>
            </div>
            <input readOnly value={createdAdmin.password} className="input-dark !text-xs" aria-label="Temporary password" onFocus={(e) => e.target.select()} />
            <div className="flex gap-3">
              <button type="button" className="btn-ghost flex-1 !text-xs" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(createdAdmin.password);
                  setCredentialCopied(true);
                } catch { toast.error('Clipboard access was denied — select and copy the password.'); }
              }}>
                <Copy size={14} /> {credentialCopied ? 'Copied' : 'Copy password'}
              </button>
              <button type="button" className="btn-primary flex-1 !text-xs" onClick={() => setCreatedAdmin(null)}>I’ve saved it</button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
