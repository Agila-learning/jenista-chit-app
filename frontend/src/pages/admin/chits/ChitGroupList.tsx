import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '../../../components/common/Button';
import { Input } from '../../../components/common/Input';
import { CurrencyInput } from '../../../components/common/CurrencyInput';
import { Search, Filter, Layers, MoreVertical, X, Pencil, Trash2 } from 'lucide-react';
import { formatCurrency } from '../../../utils/format';
import { isMockGroup, isDeletedGroup } from '../../../utils/cleanMockData';
import { cascadeDeleteGroup } from '../../../utils/cascadeDelete';
import { fetchClient } from '../../../api/client';
import { syncGroupsWithBackend, syncDeletedTombstonesFromBackend } from '../../../utils/serverSync';

interface ChitGroup {
  id: string;
  mongoId?: string;
  code?: string;
  syncedToMongo?: boolean;
  name: string;
  type: string;
  value: number;
  duration: number;
  currentMonth: number;
  members: number;
  filled: number;
  status: string;
  startMonth?: string;
  startDate?: string;
  firstDueDate?: string;
}

const getDefaultStartMonth = () => new Date().toISOString().slice(0, 7);

export const ChitGroupList = () => {
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterValueRange, setFilterValueRange] = useState('');
  const [filterDuration, setFilterDuration] = useState('');
  const [sortBy, setSortBy] = useState('default');
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [groups, setGroups] = useState<ChitGroup[]>([]);

  // Create Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formData, setFormData] = useState(() => ({
    name: '',
    type: 'MULTI',
    value: '',
    duration: '',
    members: '',
    startMonth: getDefaultStartMonth()
  }));

  // Edit Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ChitGroup | null>(null);
  const [editFormData, setEditFormData] = useState(() => ({
    name: '',
    type: 'MULTI',
    value: '',
    duration: '',
    members: '',
    startMonth: getDefaultStartMonth()
  }));

  // 3-dot dropdown
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, right: 0 });

  useEffect(() => {
    if (
      (location.state && (location.state as any).openCreate) ||
      location.search.includes('action=create') ||
      location.search.includes('action=new-group')
    ) {
      const timer = setTimeout(() => setIsModalOpen(true), 0);
      return () => clearTimeout(timer);
    }
  }, [location.state, location.search]);

  useEffect(() => {
    const syncGroups = () => {
      let raw: any[] = [];
      const saved = localStorage.getItem('mockChitGroups');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) raw = parsed;
        } catch { }
      }

      const groupMap = new Map<string, any>();
      raw.filter((g: any) => !isMockGroup(g) && !isDeletedGroup(g)).forEach((g: any) => {
        const key = String(g.id || g.name || '').trim();
        if (key) {
          groupMap.set(key.toLowerCase(), g);
          if (g.name) groupMap.set(String(g.name).trim().toLowerCase(), g);
        }
      });

      // Discover groups from memberships
      let memberships: any[] = [];
      try {
        const mStored = localStorage.getItem('chitGroupMemberships');
        if (mStored) {
          const parsedM = JSON.parse(mStored);
          if (Array.isArray(parsedM)) memberships = parsedM;
        }
      } catch { }

      memberships.forEach((m: any) => {
        const grpKey = String(m.groupId || m.groupName || '').trim();
        const grpName = String(m.groupName || m.groupId || '').trim();
        if (grpKey && !isMockGroup({ id: grpKey, name: grpName }) && !isDeletedGroup({ id: grpKey, name: grpName })) {
          if (!groupMap.has(grpKey.toLowerCase()) && !groupMap.has(grpName.toLowerCase())) {
            const newG = {
              id: grpKey,
              name: grpName || grpKey,
              type: m.scheme || 'Mixed Schemes',
              value: Number(m.chitValue || 0),
              duration: Number(m.duration || m.months || 20),
              currentMonth: 0,
              members: 20,
              filled: 1,
              status: 'ACTIVE'
            };
            groupMap.set(grpKey.toLowerCase(), newG);
            groupMap.set(grpName.toLowerCase(), newG);
          }
        }
      });

      // Discover groups from customers' active chits
      let customers: any[] = [];
      try {
        const cStored = localStorage.getItem('mockCustomers');
        if (cStored) {
          const parsedC = JSON.parse(cStored);
          if (Array.isArray(parsedC)) customers = parsedC;
        }
      } catch { }

      customers.forEach((c: any) => {
        if (Array.isArray(c.chits)) {
          c.chits.forEach((ch: any) => {
            const grpKey = String(ch.groupId || ch.groupName || '').trim();
            const grpName = String(ch.groupName || ch.groupId || '').trim();
            if (grpKey && !isMockGroup({ id: grpKey, name: grpName }) && !isDeletedGroup({ id: grpKey, name: grpName })) {
              if (!groupMap.has(grpKey.toLowerCase()) && !groupMap.has(grpName.toLowerCase())) {
                const dur = Number(ch.duration || ch.months || 20);
                const monthly = Number(ch.monthlyInstallment || 0);
                const val = Number(ch.chitValue || (monthly > 0 ? monthly * dur : 0));
                const newG = {
                  id: grpKey,
                  name: grpName || grpKey,
                  type: ch.scheme || 'Mixed Schemes',
                  value: val,
                  duration: dur,
                  currentMonth: 0,
                  members: 20,
                  filled: 1,
                  status: 'ACTIVE'
                };
                groupMap.set(grpKey.toLowerCase(), newG);
                groupMap.set(grpName.toLowerCase(), newG);
              }
            }
          });
        }
      });

      const uniqueList: any[] = [];
      const seen = new Set<string>();
      groupMap.forEach((g) => {
        const k = String(g.id || g.name || '').trim().toLowerCase();
        if (k && !seen.has(k)) {
          seen.add(k);
          if (g.name) seen.add(String(g.name).trim().toLowerCase());
          uniqueList.push(g);
        }
      });

      setGroups(uniqueList);
      localStorage.setItem('mockChitGroups', JSON.stringify(uniqueList));
    };

    syncGroups();

    // Sync deletion tombstones first, then fetch live groups from MongoDB backend
    syncDeletedTombstonesFromBackend()
      .then(() => {
        syncGroups();
        return fetchClient('/chit-groups');
      })
      .then((res: any) => {
        if (res && res.data && Array.isArray(res.data)) {
          const currentSaved = (JSON.parse(localStorage.getItem('mockChitGroups') || '[]')).filter((cg: any) => !isMockGroup(cg));
          const merged = syncGroupsWithBackend(res.data, currentSaved);
          localStorage.setItem('mockChitGroups', JSON.stringify(merged));
          setGroups(merged);
        }
      })
      .catch(() => { });

    window.addEventListener('storage', syncGroups);
    return () => window.removeEventListener('storage', syncGroups);
  }, []);

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      alert("Please enter a group name.");
      return;
    }

    const chosenStartMonth = formData.startMonth || new Date().toISOString().slice(0, 7);
    const val = parseInt(String(formData.value).replace(/\D/g, '')) || 0;
    const dur = parseInt(formData.duration) || 20;
    const memCount = parseInt(formData.members) || 0;
    const groupCode = `CG-${Math.floor(Math.random() * 900) + 100}-${formData.type.charAt(0)}`;
    const newGroup: ChitGroup = {
      id: groupCode,
      code: groupCode,
      name: formData.name.trim(),
      type: formData.type || 'Mixed Schemes',
      value: val,
      duration: dur,
      members: memCount,
      currentMonth: 0,
      filled: 0,
      status: 'FORMATION',
      startMonth: chosenStartMonth,
      startDate: `${chosenStartMonth}-15`,
      firstDueDate: `${chosenStartMonth}-15`,
      syncedToMongo: true
    };

    const updatedGroups = [newGroup, ...groups];
    setGroups(updatedGroups);
    localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

    // Persist to MongoDB backend
    fetchClient('/chit-groups', {
      method: 'POST',
      body: JSON.stringify({
        groupCode,
        groupName: newGroup.name,
        planType: newGroup.type,
        chitValue: val,
        durationMonths: dur,
        memberCount: memCount || 20,
        monthlyInstallment: dur > 0 && val > 0 ? Math.round(val / dur) : 0,
        startMonth: chosenStartMonth,
        firstDueDate: `${chosenStartMonth}-15`,
        status: 'FORMATION'
      })
    }).then((res: any) => {
      if (res?.data?._id) {
        const cur = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        const next = cur.map((g: any) => g.id === groupCode ? { ...g, mongoId: res.data._id, syncedToMongo: true } : g);
        localStorage.setItem('mockChitGroups', JSON.stringify(next));
        setGroups(next);
      }
    }).catch(() => {});

    window.dispatchEvent(new Event('storage'));
    setIsModalOpen(false);
    setFormData({ name: '', type: 'MULTI', value: '', duration: '', members: '', startMonth: new Date().toISOString().slice(0, 7) });
  };

  const handleEditOpen = (g: ChitGroup) => {
    setEditingGroup(g);
    const gStartMonth = g.startMonth || (g.startDate ? g.startDate.slice(0, 7) : new Date().toISOString().slice(0, 7));
    setEditFormData({
      name: g.name,
      type: g.type,
      value: String(g.value),
      duration: String(g.duration),
      members: String(g.members),
      startMonth: gStartMonth
    });
    setIsEditModalOpen(true);
    setOpenMenuId(null);
  };

  const handleEditSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGroup) return;
    const chosenStartMonth = editFormData.startMonth || new Date().toISOString().slice(0, 7);
    const val = parseInt(String(editFormData.value).replace(/\D/g, '')) || 0;
    const dur = parseInt(editFormData.duration) || 0;
    const memCount = parseInt(editFormData.members) || 0;
    const updated = groups.map(g =>
      g.id === editingGroup.id
        ? {
          ...g,
          name: editFormData.name,
          type: editFormData.type,
          value: val,
          duration: dur,
          members: memCount,
          startMonth: chosenStartMonth,
          startDate: `${chosenStartMonth}-15`,
          firstDueDate: `${chosenStartMonth}-15`,
          syncedToMongo: true
        }
        : g
    );
    setGroups(updated);
    localStorage.setItem('mockChitGroups', JSON.stringify(updated));

    // Persist edit to MongoDB backend
    const targetId = editingGroup.mongoId || editingGroup.id || editingGroup.code || editingGroup.name;
    fetchClient(`/chit-groups/${encodeURIComponent(targetId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        groupCode: editingGroup.code || editingGroup.id,
        groupName: editFormData.name.trim(),
        planType: editFormData.type,
        chitValue: val,
        durationMonths: dur || 20,
        memberCount: memCount || 20,
        monthlyInstallment: dur > 0 && val > 0 ? Math.round(val / dur) : 0,
        startMonth: chosenStartMonth,
        firstDueDate: `${chosenStartMonth}-15`
      })
    }).catch(() => {});

    window.dispatchEvent(new Event('storage'));
    setIsEditModalOpen(false);
    setEditingGroup(null);
  };

  const handleDelete = async (id: string) => {
    const targetG = groups.find(g => g.id === id);
    if (!window.confirm(`Are you sure you want to permanently delete chit group "${targetG?.name || id}"? This will delete all memberships, schedules, payment requests, and records.`)) return;
    await cascadeDeleteGroup({
      groupId: id,
      groupName: targetG?.name,
      mongoId: (targetG as any)?.mongoId
    });
    const updated = groups.filter(g => g.id !== id);
    setGroups(updated);
    setOpenMenuId(null);
  };

  // Cache memberships for multi-scheme breakdowns
  const [memberships] = useState<any[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
    } catch {
      return [];
    }
  });

  const getGroupBreakdown = useCallback((g: ChitGroup) => {
    const backendMembers = Array.isArray((g as any).enrolledMembers) ? (g as any).enrolledMembers : [];
    const matched = (g as any).syncedToMongo
      ? backendMembers
      : (() => {
          const gId = String(g.id || '').toLowerCase().trim();
          const gName = String(g.name || '').toLowerCase().trim();
          return memberships.filter((m: any) => {
            const mGId = String(m.groupId || '').toLowerCase().trim();
            const mGName = String(m.groupName || '').toLowerCase().trim();
            return (gId && mGId === gId) || (gName && mGName === gName);
          });
        })();
    const reg = matched.filter((m: any) => {
      const s = (m.scheme || 'Regular').toLowerCase();
      return s.includes('reg') || (!s.includes('fix') && !s.includes('auc'));
    }).length;
    const fix = matched.filter((m: any) => (m.scheme || '').toLowerCase().includes('fix')).length;
    const auc = matched.filter((m: any) => (m.scheme || '').toLowerCase().includes('auc')).length;
    return {
      total: matched.length,
      reg,
      fix,
      auc,
      isMulti: g.type === 'MULTI' || (reg > 0 && fix > 0) || (reg > 0 && auc > 0) || (fix > 0 && auc > 0)
    };
  }, [memberships]);

  const activeFiltersCount =
    (filterType ? 1 : 0) +
    (filterStatus ? 1 : 0) +
    (filterValueRange ? 1 : 0) +
    (filterDuration ? 1 : 0) +
    (sortBy !== 'default' ? 1 : 0);

  const handleClearFilters = () => {
    setSearchTerm('');
    setFilterType('');
    setFilterStatus('');
    setFilterValueRange('');
    setFilterDuration('');
    setSortBy('default');
  };

  const filteredGroups = useMemo(() => {
    const list = groups.filter((g: any) => {
      // 1. Search term (Group Name or ID or Code)
      const q = searchTerm.toLowerCase().trim();
      const gId = String(g.id || g.code || '').toLowerCase();
      const gName = String(g.name || '').toLowerCase();
      const matchesSearch = !q || gId.includes(q) || gName.includes(q);
      if (!matchesSearch) return false;

      // 2. Scheme Type Filter
      if (filterType) {
        const bd = getGroupBreakdown(g);
        const groupType = String(g.type || g.scheme || '').toUpperCase();
        if (filterType === 'MULTI' && !(groupType.includes('MULTI') || bd.isMulti)) return false;
        if (filterType === 'REGULAR' && !(groupType.includes('REGULAR') || groupType.includes('NORMAL') || bd.reg > 0)) return false;
        if (filterType === 'FIXED' && !(groupType.includes('FIXED') || bd.fix > 0)) return false;
        if (filterType === 'AUCTION' && !(groupType.includes('AUCTION') || bd.auc > 0)) return false;
      }

      // 3. Status Filter
      if (filterStatus) {
        const gStat = String(g.status || '').toUpperCase();
        if (gStat !== filterStatus.toUpperCase()) return false;
      }

      // 4. Value Range Filter
      if (filterValueRange) {
        const val = Number(g.value || (g.customerChitAmount ? Number(g.customerChitAmount) * Number(g.members || 20) : 0)) || 0;
        if (filterValueRange === 'under-1l' && val >= 100000) return false;
        if (filterValueRange === '1l-3l' && (val < 100000 || val > 300000)) return false;
        if (filterValueRange === '3l-5l' && (val < 300000 || val > 500000)) return false;
        if (filterValueRange === '5l-10l' && (val < 500000 || val > 1000000)) return false;
        if (filterValueRange === 'above-10l' && val <= 1000000) return false;
      }

      // 5. Duration Filter
      if (filterDuration) {
        const dur = Number(g.duration || g.months || 20);
        if (filterDuration === 'short' && dur > 20) return false;
        if (filterDuration === 'medium' && (dur <= 20 || dur > 30)) return false;
        if (filterDuration === 'long' && dur <= 30) return false;
      }

      return true;
    });

    // Apply Sorting
    return list.sort((a, b) => {
      if (sortBy === 'value-desc') return (b.value || 0) - (a.value || 0);
      if (sortBy === 'value-asc') return (a.value || 0) - (b.value || 0);
      if (sortBy === 'duration-asc') return (a.duration || 0) - (b.duration || 0);
      if (sortBy === 'duration-desc') return (b.duration || 0) - (a.duration || 0);
      if (sortBy === 'members-desc') return (b.filled || 0) - (a.filled || 0);
      if (sortBy === 'name-asc') return a.name.localeCompare(b.name);
      return 0;
    });
  }, [groups, searchTerm, filterType, filterStatus, filterValueRange, filterDuration, sortBy, getGroupBreakdown]);

  // Calculate dynamic stats
  const totalGroups = groups.length;
  const activeGroups = groups.filter(g => g.status === 'ACTIVE').length;
  const formationGroups = groups.filter(g => g.status === 'FORMATION').length;
  const totalActiveValue = groups.filter(g => g.status === 'ACTIVE').reduce((sum, g) => sum + g.value, 0);

  return (
    <div className="space-y-6 relative" onClick={() => setOpenMenuId(null)}>

      {/* FIXED DROPDOWN PORTAL - renders above all overflow containers */}
      {openMenuId && (
        <div
          onClick={e => e.stopPropagation()}
          style={{ position: 'fixed', top: menuPos.top, right: menuPos.right, zIndex: 9999 }}
          className="w-44 bg-white rounded-xl shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        >
          <button
            onClick={() => { const g = groups.find(x => x.id === openMenuId); if (g) handleEditOpen(g); }}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Pencil className="w-4 h-4 text-primary-500" />
            Edit Group
          </button>
          <div className="border-t border-slate-100" />
          <button
            onClick={() => handleDelete(openMenuId)}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            Delete Group
          </button>
        </div>
      )}

      {/* EDIT GROUP MODAL */}
      {isEditModalOpen && editingGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-300" onClick={e => e.stopPropagation()}>
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-300">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <h3 className="text-lg font-bold text-slate-800 flex items-center">
                <Pencil className="w-5 h-5 mr-2 text-primary-600" />
                Edit Chit Group
              </h3>
              <button onClick={() => setIsEditModalOpen(false)} className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleEditSave} data-smart-enter="true" className="p-6 space-y-5">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Group Name *</label>
                <Input placeholder="e.g. Diamond Series B" value={editFormData.name} onChange={e => setEditFormData({ ...editFormData, name: e.target.value })} required />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Scheme / Plan *</label>
                <select className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white font-medium text-slate-700" value={editFormData.type} onChange={e => setEditFormData({ ...editFormData, type: e.target.value })} required>
                  <option value="MULTI">Multi-Scheme Group (Regular, Fixed & Auction)</option>
                  <option value="REGULAR">Regular (Standard Plan)</option>
                  <option value="FIXED">Fixed (Standard Draw)</option>
                  <option value="AUCTION">Auction (Variable Bid)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Total Chit Value (₹) *</label>
                <CurrencyInput
                  placeholder="5,00,000"
                  value={editFormData.value}
                  onChange={(raw) => setEditFormData({ ...editFormData, value: String(raw) })}
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Duration (Months) *</label>
                  <Input type="number" placeholder="e.g. 50" value={editFormData.duration} onChange={e => setEditFormData({ ...editFormData, duration: e.target.value })} required />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Members Capacity *</label>
                  <Input type="number" placeholder="e.g. 50" value={editFormData.members} onChange={e => setEditFormData({ ...editFormData, members: e.target.value })} required />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Starting Month (Month 1 Due Month) *</label>
                <input
                  type="month"
                  className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white font-semibold text-slate-800 font-mono"
                  value={editFormData.startMonth}
                  onChange={e => setEditFormData({ ...editFormData, startMonth: e.target.value })}
                  required
                />
                <p className="text-[11px] text-slate-400 mt-1">Due cycle and Month 1 installments will begin on this month.</p>
              </div>
              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <Button type="button" variant="secondary" onClick={() => setIsEditModalOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary">Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE GROUP MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-300">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <h3 className="text-lg font-bold text-slate-800 flex items-center">
                <Layers className="w-5 h-5 mr-2 text-primary-600" />
                Create New Chit Group
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} data-smart-enter="true" className="p-6 space-y-5">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Group Name *</label>
                <Input placeholder="e.g. Diamond Series B" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Scheme / Plan *</label>
                <select
                  className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white font-medium text-slate-700"
                  value={formData.type}
                  onChange={e => setFormData({ ...formData, type: e.target.value })}
                  required
                >
                  <option value="MULTI">Multi-Scheme Group (Regular, Fixed & Auction)</option>
                  <option value="REGULAR">Regular (Standard Plan)</option>
                  <option value="FIXED">Fixed (Standard Draw)</option>
                  <option value="AUCTION">Auction (Variable Bid)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Total Chit Value (₹) (Optional)</label>
                <CurrencyInput
                  placeholder="5,00,000"
                  value={formData.value}
                  onChange={(raw) => setFormData({ ...formData, value: String(raw) })}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Duration (Months) (Optional)</label>
                  <Input type="number" placeholder="e.g. 20" value={formData.duration} onChange={e => setFormData({ ...formData, duration: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Members Capacity (Optional)</label>
                  <Input type="number" placeholder="e.g. 20" value={formData.members} onChange={e => setFormData({ ...formData, members: e.target.value })} />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Starting Month (Month 1 Due Month) *</label>
                <input
                  type="month"
                  className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white font-semibold text-slate-800 font-mono"
                  value={formData.startMonth}
                  onChange={e => setFormData({ ...formData, startMonth: e.target.value })}
                  required
                />
                <p className="text-[11px] text-slate-400 mt-1">Due cycle and Month 1 installments will begin on this month (no longer defaults to Dec).</p>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <Button type="button" variant="secondary" onClick={() => setIsModalOpen(false)}>Cancel</Button>
                <Button type="submit" variant="primary">Create Group</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-primary-900 tracking-tight">Chit Groups</h1>
          <p className="text-sm text-neutral-500">Manage formations, track active cycles, and monitor group health.</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant={isFilterOpen || activeFiltersCount > 0 ? 'primary' : 'secondary'}
            onClick={() => setIsFilterOpen(prev => !prev)}
            className="relative"
          >
            <Filter className="w-4 h-4 mr-2" />
            Filters
            {activeFiltersCount > 0 && (
              <span className="ml-1.5 px-1.5 py-0.5 bg-amber-400 text-slate-900 rounded-full text-[10px] font-black leading-none">
                {activeFiltersCount}
              </span>
            )}
          </Button>
          <Button variant="primary" onClick={() => setIsModalOpen(true)}>
            Create Group
            <kbd className="ml-2 hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono bg-white/20 border border-white/30 rounded text-white font-bold">
              F3
            </kbd>
          </Button>
        </div>
      </div>

      {/* Interactive Chit Groups Filter Panel */}
      {isFilterOpen && (
        <div className="bg-white border-2 border-primary-300 rounded-2xl p-5 shadow-lg space-y-4 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-primary-100 text-primary-700 rounded-lg">
                <Filter className="w-4 h-4" />
              </div>
              <h3 className="font-extrabold text-sm text-slate-800">
                Filter Chit Groups & Schemes
              </h3>
              {activeFiltersCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  {activeFiltersCount} Active {activeFiltersCount === 1 ? 'Filter' : 'Filters'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="px-3 py-1 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition border border-rose-200 cursor-pointer"
                >
                  Reset All
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsFilterOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                title="Close Filter Panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Scheme Filter */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Scheme Plan
              </label>
              <select
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-slate-50 text-slate-800"
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
              >
                <option value="">All Schemes</option>
                <option value="MULTI">Multi-Scheme Group</option>
                <option value="REGULAR">Regular Chit (Monthly Dividend)</option>
                <option value="FIXED">Fixed Chit (Standard Draw)</option>
                <option value="AUCTION">Auction Chit (Variable Bid)</option>
              </select>
            </div>

            {/* Status Filter */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Group Status
              </label>
              <select
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-slate-50 text-slate-800"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">Active (Running)</option>
                <option value="FORMATION">In Formation</option>
                <option value="COMPLETED">Completed</option>
              </select>
            </div>

            {/* Chit Value Range */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Chit Value Range
              </label>
              <select
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-slate-50 text-slate-800"
                value={filterValueRange}
                onChange={(e) => setFilterValueRange(e.target.value)}
              >
                <option value="">All Chit Values</option>
                <option value="under-1l">Under ₹1,00,000</option>
                <option value="1l-3l">₹1,00,000 - ₹3,00,000</option>
                <option value="3l-5l">₹3,00,000 - ₹5,00,000</option>
                <option value="5l-10l">₹5,00,000 - ₹10,00,000</option>
                <option value="above-10l">Above ₹10,00,000</option>
              </select>
            </div>

            {/* Duration Filter */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Duration (Months)
              </label>
              <select
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-slate-50 text-slate-800"
                value={filterDuration}
                onChange={(e) => setFilterDuration(e.target.value)}
              >
                <option value="">All Durations</option>
                <option value="short">Short (&le; 20 Months)</option>
                <option value="medium">Medium (21 - 30 Months)</option>
                <option value="long">Long (&gt; 30 Months)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[
          { label: 'Total Groups', value: totalGroups.toString(), desc: 'Across all branches' },
          { label: 'Active', value: activeGroups.toString(), desc: 'Currently running' },
          { label: 'In Formation', value: formationGroups.toString(), desc: 'Accepting members' },
          { label: 'Total Value (Active)', value: formatCurrency(totalActiveValue), desc: 'Aggregated active value' }
        ].map((stat, i) => (
          <div key={i} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm relative overflow-hidden group">
            <div className="absolute right-0 top-0 w-24 h-24 bg-primary-50 rounded-bl-full transform transition-transform group-hover:scale-110 -z-0"></div>
            <div className="relative z-10">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">{stat.label}</p>
              <h3 className="text-2xl font-black text-slate-800">{stat.value}</h3>
              <p className="text-xs text-slate-400 mt-1">{stat.desc}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md w-full">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Search className="h-4 w-4 text-slate-400" />
              </div>
              <Input
                className="pl-10 bg-white"
                placeholder="Search by group ID or name..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white text-slate-700 shadow-2xs"
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
              >
                <option value="">All Schemes</option>
                <option value="MULTI">Multi-Scheme</option>
                <option value="REGULAR">Regular</option>
                <option value="FIXED">Fixed</option>
                <option value="AUCTION">Auction</option>
              </select>

              <select
                className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white text-slate-700 shadow-2xs"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="FORMATION">In Formation</option>
                <option value="COMPLETED">Completed</option>
              </select>

              <select
                className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 outline-none bg-white text-slate-700 shadow-2xs"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="default">Sort: Default</option>
                <option value="value-desc">Chit Value (High &rarr; Low)</option>
                <option value="value-asc">Chit Value (Low &rarr; High)</option>
                <option value="duration-asc">Duration (Shortest)</option>
                <option value="duration-desc">Duration (Longest)</option>
                <option value="members-desc">Most Enrolled Members</option>
                <option value="name-asc">Group Name (A-Z)</option>
              </select>

              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition border border-rose-200"
                >
                  Clear All ({activeFiltersCount})
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Advanced Filters Bar */}
          {isFilterOpen && (
            <div className="pt-3 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white p-3 rounded-xl border border-slate-200 animate-in fade-in duration-150">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Chit Value Range
                </label>
                <select
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50/50"
                  value={filterValueRange}
                  onChange={(e) => setFilterValueRange(e.target.value)}
                >
                  <option value="">All Chit Values</option>
                  <option value="under-1l">Under ₹1,00,000</option>
                  <option value="1l-3l">₹1,00,000 - ₹3,00,000</option>
                  <option value="3l-5l">₹3,00,000 - ₹5,00,000</option>
                  <option value="5l-10l">₹5,00,000 - ₹10,00,000</option>
                  <option value="above-10l">Above ₹10,00,000</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Duration (Months)
                </label>
                <select
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50/50"
                  value={filterDuration}
                  onChange={(e) => setFilterDuration(e.target.value)}
                >
                  <option value="">All Durations</option>
                  <option value="short">Short (&le; 20 Months)</option>
                  <option value="medium">Medium (21 - 30 Months)</option>
                  <option value="long">Long (&gt; 30 Months)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Scheme Structure
                </label>
                <select
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50/50"
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                >
                  <option value="">All Structures</option>
                  <option value="MULTI">Multi-Scheme (Hybrid)</option>
                  <option value="REGULAR">Regular Dividend Only</option>
                  <option value="FIXED">Fixed Chit Only</option>
                  <option value="AUCTION">Auction Bidding Only</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-lg transition"
                >
                  Reset All Filters
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50/50">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Group Details</th>
                <th className="px-6 py-4 text-right text-xs font-bold text-slate-500 uppercase tracking-wider">Chit Value</th>
                <th className="px-6 py-4 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">Duration</th>
                <th className="px-6 py-4 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">Progress</th>
                <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Occupancy</th>
                <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Status</th>
                <th className="px-6 py-4 text-right text-xs font-bold text-slate-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-slate-50">
              {filteredGroups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-slate-400 font-medium">No groups found matching your criteria.</td>
                </tr>
              ) : (
                filteredGroups.map((g) => {
                  const bd = getGroupBreakdown(g);
                  return (
                    <tr key={g.id} className="hover:bg-slate-50/50 transition-colors group">
                      <td className="px-6 py-4">
                        <div className="flex items-center space-x-4">
                          <div className={`p-2.5 rounded-xl ${g.type === 'MULTI' || bd.isMulti ? 'bg-indigo-100 text-indigo-700' :
                            g.type === 'AUCTION' ? 'bg-purple-100 text-purple-700' :
                              g.type === 'FIXED' ? 'bg-blue-100 text-blue-700' :
                                'bg-emerald-100 text-emerald-700'
                            }`}>
                            <Layers className="w-5 h-5" />
                          </div>
                          <div>
                            <Link to={`/admin/chit-groups/${g.id}`} className="font-bold text-slate-800 hover:text-indigo-600 transition-colors">{g.name}</Link>
                            <div className="text-xs font-medium text-slate-500 mt-0.5 flex items-center gap-2">
                              <span>{g.id}</span>
                              {g.startMonth && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                  Starts: {(() => {
                                    try {
                                      const parts = g.startMonth.split('-');
                                      const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                                      return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
                                    } catch {
                                      return g.startMonth;
                                    }
                                  })()}
                                </span>
                              )}
                            </div>
                            {/* Scheme Tags Breakdown */}
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${g.type === 'MULTI' || bd.isMulti ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                                g.type === 'FIXED' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                                  g.type === 'AUCTION' ? 'bg-purple-50 text-purple-700 border border-purple-200' :
                                    'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                }`}>
                                {g.type === 'MULTI' || bd.isMulti ? 'Multi-Scheme' : g.type}
                              </span>
                              {bd.reg > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  {bd.reg} Regular
                                </span>
                              )}
                              {bd.fix > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                  {bd.fix} Fixed
                                </span>
                              )}
                              {bd.auc > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                  {bd.auc} Auction
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="font-black text-slate-800 text-sm">{formatCurrency(g.value)}</div>
                      </td>
                      <td className="px-6 py-4 text-center text-slate-600 font-medium">{g.duration} Months</td>
                      <td className="px-6 py-4 text-center">
                        {(() => {
                          const curMonth = Math.max(0, Number(g.currentMonth ?? (g as any).currentCycle ?? 0));
                          const dur = Math.max(1, Number(g.duration || 20));
                          const pct = Math.min(100, Math.round((curMonth / dur) * 100));
                          return (
                            <div className="flex flex-col items-center">
                              <span className="text-xs font-bold text-slate-700">{curMonth} / {dur}</span>
                              <div className="w-full bg-slate-100 rounded-full h-1.5 mt-1.5 max-w-[80px] overflow-hidden">
                                <div className="bg-indigo-600 h-1.5 rounded-full transition-all" style={{ width: `${pct}%` }}></div>
                              </div>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-6 py-4">
                        {(() => {
                          const cap = Math.max(1, Number(g.members || (g as any).memberCount || 20));
                          const enrolledList = Array.isArray((g as any).enrolledMembers) ? (g as any).enrolledMembers : [];
                          const occ = (g as any).syncedToMongo
                            ? Math.max(0, Number(g.filled ?? enrolledList.length))
                            : Math.max(0, Number(g.filled ?? enrolledList.length ?? 0));
                          const rem = Math.max(0, cap - occ);
                          return (
                            <div className="flex flex-col gap-0.5">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border w-fit ${
                                rem === 0
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-[#fef5e6] text-[#8c601c] border-[#edd7b6]'
                              }`}>
                                {occ} / {cap} Enrolled
                              </span>
                              <span className="text-[11px] font-semibold text-slate-500 pl-0.5">
                                {rem > 0 ? `${rem} Remaining` : '✓ Full Capacity'}
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${g.status === 'ACTIVE' ? 'bg-green-100 text-green-700 border border-green-200' :
                          g.status === 'FORMATION' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                            'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}>
                          {g.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            if (openMenuId === g.id) { setOpenMenuId(null); return; }
                            const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                            setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
                            setOpenMenuId(g.id);
                          }}
                          className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors opacity-0 group-hover:opacity-100"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
