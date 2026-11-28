import { create } from 'zustand';
import api, { apiErrorMessage } from '../services/api';

const HISTORY_LIMIT = 40;

const snapshot = (state) => ({
  people: state.people || [],
  relationships: state.relationships || [],
});

const clone = (value) => JSON.parse(JSON.stringify(value || []));

const useTreeStore = create((set, get) => ({
  trees: [],
  currentTree: null,
  publicTree: null,
  people: [],
  relationships: [],
  loading: false,
  error: null,
  past: [],
  future: [],

  fetchTrees: async () => {
    set({ loading: true, error: null });
    try {
      const { data } = await api.get('/trees');
      set({ trees: data.trees || data.data?.trees || [], loading: false });
      return data.trees || [];
    } catch (err) {
      set({ error: apiErrorMessage(err, 'Could not load trees'), loading: false });
      return [];
    }
  },

  createTree: async (title, description = '') => {
    set({ error: null });
    try {
      const { data } = await api.post('/trees', { title, description });
      const tree = data.tree || data.data?.tree;
      set((s) => ({ trees: [tree, ...s.trees] }));
      return { success: true, tree };
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not create tree');
      set({ error: message });
      return { success: false, message };
    }
  },

  fetchTree: async (id) => {
    set({ loading: true, error: null });
    try {
      const { data } = await api.get(`/trees/${id}`);
      const tree = data.tree || data.data?.tree;
      set({
        currentTree: tree,
        people: tree?.people || [],
        relationships: tree?.relationships || [],
        past: [],
        future: [],
        loading: false,
      });
      return tree;
    } catch (err) {
      const message = apiErrorMessage(err, 'Tree not found');
      set({ error: message, loading: false });
      return null;
    }
  },

  fetchPublicTree: async (slug) => {
    set({ loading: true, error: null });
    try {
      const [{ data: treeRes }, { data: peopleRes }, { data: relRes }] = await Promise.all([
        api.get(`/public/trees/${slug}`),
        api.get(`/public/trees/${slug}/people`),
        api.get(`/public/trees/${slug}/relationships`),
      ]);
      const tree = treeRes.tree || treeRes.data?.tree;
      const merged = {
        ...tree,
        publicSlug: tree?.publicSlug || slug,
        people: peopleRes.people || peopleRes.data?.people || [],
        relationships: relRes.relationships || relRes.data?.relationships || [],
      };
      set({ publicTree: merged, currentTree: merged, people: merged.people, relationships: merged.relationships, loading: false });
      return merged;
    } catch (err) {
      const message = apiErrorMessage(err, 'This tree is not available');
      set({ error: message, loading: false });
      return null;
    }
  },

  setPeople: (people) => set({ people }),
  setRelationships: (relationships) => set({ relationships }),
  setCurrentTree: (tree) => set({ currentTree: tree }),

  saveTree: async (id, updates) => {
    set({ error: null });
    try {
      const { data } = await api.put(`/trees/${id}`, updates);
      const tree = data.tree || data.data?.tree;
      set((s) => ({
        currentTree: tree ? { ...s.currentTree, ...tree } : s.currentTree,
        trees: s.trees.map((t) => (t.id === id ? { ...t, ...(tree || updates) } : t)),
      }));
      return { success: true, tree };
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not save tree');
      set({ error: message });
      return { success: false, message };
    }
  },

  deleteTree: async (id) => {
    try {
      await api.delete(`/trees/${id}`);
      set((s) => ({
        trees: s.trees.filter((t) => t.id !== id),
        currentTree: s.currentTree?.id === id ? null : s.currentTree,
      }));
      return { success: true };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not delete tree') };
    }
  },

  shareTree: async (id, payload = {}) => {
    const { visibility = 'unlisted', settings } = payload;
    try {
      const { data } = await api.post(`/trees/share/${id}`, { visibility, settings });
      const tree = data.tree || data.data?.tree;
      const url = data.url || (tree?.publicSlug ? `${window.location.origin}/public/${tree.publicSlug}` : '');
      set((s) => ({
        currentTree: s.currentTree?.id === id ? { ...s.currentTree, ...(tree || {}), visibility, publicSlug: tree?.publicSlug || s.currentTree.publicSlug } : s.currentTree,
        trees: s.trees.map((t) => (t.id === id ? { ...t, ...(tree || {}), visibility } : t)),
      }));
      return { success: true, tree, url };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not update sharing') };
    }
  },

  // --- Shared collaboration -------------------------------------------------
  listInvitations: async (treeId) => {
    try {
      const { data } = await api.get(`/invites/tree/${treeId}`);
      return { success: true, invites: data.invites || [] };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not load invitations') };
    }
  },

  inviteCollaborator: async (treeId, payload) => {
    try {
      const { data } = await api.post(`/invites/tree/${treeId}`, payload);
      return {
        success: true,
        invite: data.invite,
        inviteUrl: data.inviteUrl,
        emailDelivered: Boolean(data.emailDelivered),
      };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not send invitation') };
    }
  },

  revokeInvitation: async (id) => {
    try {
      await api.delete(`/invites/${id}`);
      return { success: true };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not revoke invitation') };
    }
  },

  listCollaborators: async (treeId) => {
    try {
      const { data } = await api.get(`/invites/collaborators/${treeId}`);
      return { success: true, collaborators: data.collaborators || [] };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not load collaborators') };
    }
  },

  updateCollaborator: async (treeId, userId, role) => {
    try {
      const { data } = await api.patch(`/invites/collaborators/${treeId}/${userId}`, { role });
      return { success: true, collaborator: data.collaborator };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not update collaborator') };
    }
  },

  removeCollaborator: async (treeId, userId) => {
    try {
      await api.delete(`/invites/collaborators/${treeId}/${userId}`);
      return { success: true };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not remove collaborator') };
    }
  },

  previewInvitation: async (token) => {
    const { data } = await api.get(`/invites/preview/${token}`);
    return data.invite;
  },

  acceptInvitation: async (token) => {
    const { data } = await api.post(`/invites/accept/${token}`);
    return data;
  },

  importPreview: async (payload) => {
    try {
      const { data } = await api.post('/trees/import/preview', { payload });
      return { success: true, preview: data.preview || data.data?.preview };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not preview this file') };
    }
  },

  importTree: async (payload, title) => {
    try {
      const { data } = await api.post('/trees/import', { payload, title });
      const tree = data.tree || data.data?.tree;
      set((s) => ({ trees: tree ? [tree, ...s.trees] : s.trees }));
      return { success: true, tree };
    } catch (err) {
      return { success: false, message: apiErrorMessage(err, 'Could not import tree') };
    }
  },

  exportUrl: (id, format = 'json') => {
    const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
    return `${base}/trees/${id}/export?format=${encodeURIComponent(format)}`;
  },

  exportPdfUrl: (id) => {
    const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
    return `${base}/trees/${id}/export/pdf`;
  },

  exportPngUrl: (id) => {
    const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
    return `${base}/trees/${id}/export/png`;
  },

  publicPdfUrl: (slug) => {
    const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
    return `${base}/public/trees/${encodeURIComponent(slug)}/export/pdf`;
  },

  publicUrl: (slug) => `${window.location.origin}/public/${slug}`,

  pushHistory: () => {
    const state = get();
    set({
      past: [...state.past.slice(-(HISTORY_LIMIT - 1)), clone(snapshot(state))],
      future: [],
    });
  },

  undo: () => {
    const { past, future } = get();
    if (!past.length) return false;
    const previous = past[past.length - 1];
    set({
      past: past.slice(0, -1),
      future: [clone(snapshot(get())), ...future].slice(0, HISTORY_LIMIT),
      people: clone(previous.people),
      relationships: clone(previous.relationships),
    });
    return true;
  },

  redo: () => {
    const { past, future } = get();
    if (!future.length) return false;
    const next = future[0];
    set({
      past: [...past, clone(snapshot(get()))].slice(-HISTORY_LIMIT),
      future: future.slice(1),
      people: clone(next.people),
      relationships: clone(next.relationships),
    });
    return true;
  },

  resetHistory: () => set({ past: [], future: [] }),
}));

export default useTreeStore;
