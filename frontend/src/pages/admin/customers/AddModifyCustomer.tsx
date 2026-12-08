import { useState, useEffect, useRef } from 'react';
import { ActionLayout } from '../../../components/layout/ActionLayout';
import type { ActionType } from '../../../components/layout/ActionLayout';
import { Search, User, Phone, Lock, Eye, EyeOff, ShieldCheck, CreditCard, Users } from 'lucide-react';
import { Input } from '../../../components/common/Input';
import { Button } from '../../../components/common/Button';
import { fetchClient } from '../../../api/client';
import { useAuth } from '../../../store/useAuth';
import { isMockCustomer, isMockGroup, isDeletedGroup } from '../../../utils/cleanMockData';
import { addSystemNotification, saveWebsiteLead } from '../../../utils/notificationsData';
import { mergeCustomerChitsSafely, syncLocalCustomersToBackend } from '../../../utils/serverSync';
import { useSmartEnterNavigation } from '../../../utils/smartEnter';
import { formatCurrency } from '../../../utils/format';

export const AddModifyCustomer = () => {
  const { user } = useAuth();
  const isStaff = user?.role === 'STAFF';
  const [activeAction, setActiveAction] = useState<ActionType>('ADD');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchId, setSearchId] = useState('');
  
  const [mockCustomers, setMockCustomers] = useState<any[]>(() => {
    const saved = localStorage.getItem('mockCustomers');
    if (saved) {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.filter((p: any) => !isMockCustomer(p)) : [];
    }
    return [];
  });
  const [activeCustomer, setActiveCustomer] = useState<any>(null);

  const [availableGroups] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('mockChitGroups');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((g: any) => !isMockGroup(g) && !isDeletedGroup(g));
        }
      }
    } catch {}
    return [];
  });

  // Enable smart Enter key field progression (Enter moves to next input field sequentially)
  useSmartEnterNavigation(true);

  useEffect(() => {
    const syncWithMongo = async () => {
      try {
        const res = await fetchClient('/customers');
        if (res && res.data && Array.isArray(res.data)) {
          const localSaved = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          const mapped = res.data.map((c: any) => {
            const cPhone = (c.phone || c.mobile || '').replace(/\D/g, '');
            const local = localSaved.find((lc: any) => {
              const lPhone = (lc.mobile || lc.phone || '').replace(/\D/g, '');
              return lc.id === (c.customerCode || c._id) ||
                lc.mongoId === c._id ||
                (cPhone && lPhone && lPhone === cPhone);
            });
            const targetSyncId = c._id || c.customerCode || c.phone;
            const chits = mergeCustomerChitsSafely(c.chits, local?.chits, targetSyncId, {
              id: c.customerCode || c._id,
              mobile: c.phone || c.mobile
            });
            return {
              id: c.customerCode || c._id,
              mongoId: c._id,
              syncedToMongo: true,
              name: c.fullName || c.name,
              mobile: c.phone || c.mobile,
              phone: c.phone || c.mobile,
              address: c.address,
              dob: c.dateOfBirth || local?.dob || '',
              gender: c.gender || local?.gender || '',
              pending: c.pending ?? local?.pending ?? 0,
              totalPaid: Math.max(Number(c.totalPaid || 0), Number(local?.totalPaid || 0)),
              chits: chits,
              status: c.status || 'ACTIVE'
            };
          });
          const cleanMapped = mapped.filter((c: any) => !isMockCustomer(c));
          const existingLocal = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          const localOnly = existingLocal.filter((loc: any) => {
            if (isMockCustomer(loc)) return false;
            if ((loc.mongoId || loc.syncedToMongo) && (!loc.mongoId || !res.data.some((m: any) => m._id === loc.mongoId))) return false;
            return !cleanMapped.some((m: any) => m.id === loc.id || (loc.mongoId && m.mongoId === loc.mongoId) || (loc.customerCode && m.customerCode === loc.customerCode));
          });
          if (localOnly.length > 0 && res.data.length > 0) {
            syncLocalCustomersToBackend(localOnly).catch(() => {});
          }
          const merged = [...cleanMapped, ...localOnly];
          setMockCustomers(merged);
          localStorage.setItem('mockCustomers', JSON.stringify(merged));
        }
      } catch (e) {
        console.warn('Could not sync customers with MongoDB in AddModifyCustomer:', e);
      }
    };
    syncWithMongo();
  }, []);

  const handleActionSelect = (action: ActionType) => {
    setActiveAction(action);
    setHasSearched(false);
    setSearchId('');
    setActiveCustomer(null);
  };

  const handleClear = () => {
    setHasSearched(false);
    setSearchId('');
    setActiveCustomer(null);
  };

  const CustomerForm = ({ disabled = false, customer = null }: { disabled?: boolean, customer?: any }) => {
    const [showPassword, setShowPassword] = useState(false);
    const [mobileInput, setMobileInput] = useState(customer?.mobile || customer?.phone || '');
    const [selectedScheme, setSelectedScheme] = useState<'Regular' | 'Fixed' | 'Auction'>(() => {
      const s = String(customer?.scheme || customer?.chits?.[0]?.scheme || 'Regular').toUpperCase();
      return s.includes('FIX') ? 'Fixed' : s.includes('AUC') ? 'Auction' : 'Regular';
    });
    const [selectedGroupId, setSelectedGroupId] = useState<string>(() => {
      return customer?.requestedGroupId || customer?.chits?.[0]?.groupId || availableGroups[0]?.id || '';
    });

    useEffect(() => {
      setMobileInput(customer?.mobile || customer?.phone || '');
      const s = String(customer?.scheme || customer?.chits?.[0]?.scheme || 'Regular').toUpperCase();
      setSelectedScheme(s.includes('FIX') ? 'Fixed' : s.includes('AUC') ? 'Auction' : 'Regular');
      if (customer) {
        setSelectedGroupId(customer.requestedGroupId || customer.chits?.[0]?.groupId || '');
      }
    }, [customer]);

    const selectedTargetGroup = availableGroups.find((g: any) => (g.id === selectedGroupId || g.code === selectedGroupId || g.name === selectedGroupId));

    const handleMobileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const clean = e.target.value.replace(/\D/g, '').slice(0, 10);
      setMobileInput(clean);
    };

    return (
      <form 
        id="customer-form" 
        data-smart-enter="true" 
        onSubmit={(e) => {
          e.preventDefault();
          handleConfirm();
        }}
        className={`bg-white p-8 rounded-xl shadow-sm border border-neutral-200 ${disabled ? 'opacity-70 pointer-events-none' : ''}`}
      >
        {/* Keyboard Shortcuts Hint Bar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
          <div className="flex items-center gap-1.5 font-medium">
            <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono shadow-2xs font-bold text-slate-800">Enter</kbd>
            <span>Next Field</span>
            <span className="text-slate-300 mx-1">•</span>
            <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono shadow-2xs font-bold text-slate-800">Shift + Enter</kbd>
            <span>Previous Field</span>
          </div>
          <div className="flex items-center gap-1.5 font-medium">
            <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono shadow-2xs font-bold text-slate-800">Ctrl + S</kbd>
            <span className="font-semibold text-primary-900">Save & Proceed</span>
          </div>
        </div>
        <div className="space-y-8">
          
          {/* Personal Details */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <User className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Personal Details</h4>
            </div>
            
            <div className="max-w-md">
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">Full Name *</label>
                <Input name="name" defaultValue={customer?.name || ""} placeholder="Enter full name" disabled={disabled} required />
              </div>
            </div>
          </section>

          {/* Contact Details */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <Phone className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Contact Information</h4>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">Mobile Number *</label>
                <Input 
                  name="mobile" 
                  value={mobileInput}
                  onChange={handleMobileChange}
                  placeholder="Enter 10-digit mobile number (starts with 6,7,8,9)" 
                  maxLength={10}
                  disabled={disabled} 
                  required
                />
                <span className="text-[11px] text-neutral-500 mt-1 block">
                  Must start with 6, 7, 8, or 9 and be exactly 10 digits.
                </span>
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">Residential Address *</label>
                <Input name="address" defaultValue={customer?.address || ""} placeholder="Enter full residential address" disabled={disabled} required />
              </div>
            </div>
          </section>

          {/* Identity & Verification (Optional) */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <CreditCard className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Identity & Verification (Optional)</h4>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-neutral-50/70 p-6 rounded-xl border border-neutral-200">
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1 flex items-center justify-between">
                  <span>Aadhaar Number</span>
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">Optional</span>
                </label>
                <Input 
                  name="aadhar" 
                  defaultValue={customer?.aadhar && customer.aadhar !== '—' ? customer.aadhar : ""} 
                  placeholder="e.g. 123456789012 (12 digits)" 
                  maxLength={12}
                  disabled={disabled} 
                />
                <span className="text-[11px] text-neutral-500 mt-1 block">
                  Optional. If entered, must be exactly 12 numeric digits.
                </span>
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1 flex items-center justify-between">
                  <span>PAN Card Number</span>
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">Optional</span>
                </label>
                <Input 
                  name="pan" 
                  defaultValue={customer?.pan && customer.pan !== '—' ? customer.pan : ""} 
                  placeholder="e.g. ABCDE1234F (10 characters)" 
                  maxLength={10}
                  style={{ textTransform: 'uppercase' }}
                  disabled={disabled} 
                />
                <span className="text-[11px] text-neutral-500 mt-1 block">
                  Optional. If entered, must be 10 characters (e.g. ABCDE1234F).
                </span>
              </div>
            </div>
          </section>

          {/* Chit Scheme & Plan Preference */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <ShieldCheck className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Chit Plan & Scheme Preference</h4>
            </div>
            <input type="hidden" name="scheme" value={selectedScheme} />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { type: 'Regular', label: 'Regular Scheme', desc: 'Standard 20-month monthly chit' },
                { type: 'Fixed', label: 'Fixed Plan', desc: 'Full face value monthly lucky draw' },
                { type: 'Auction', label: 'Auction Scheme', desc: 'Reverse bidding dividend model' },
              ].map(s => (
                <button
                  key={s.type}
                  type="button"
                  disabled={disabled}
                  onClick={() => setSelectedScheme(s.type as any)}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    selectedScheme === s.type
                      ? 'bg-primary-50 border-primary-500 ring-2 ring-primary-200'
                      : 'bg-white border-neutral-200 hover:bg-neutral-50'
                  }`}
                >
                  <div className="font-bold text-sm text-neutral-900">{s.label}</div>
                  <div className="text-xs text-neutral-500 mt-1">{s.desc}</div>
                </button>
              ))}
            </div>
          </section>

          {/* Chit Group Enrollment */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <Users className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Enroll into Chit Group</h4>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">
                  Select Chit Group to Enroll
                </label>
                <select
                  name="enrolledGroupId"
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  disabled={disabled}
                  className="w-full border border-neutral-300 rounded-xl px-4 py-3 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-900 bg-white"
                >
                  <option value="">-- Do Not Enroll Now (Register Member Only) --</option>
                  {availableGroups.map((g: any) => {
                    const dur = Number(g.duration || g.months || 20);
                    const val = Number(g.value || 100000);
                    const monthly = Math.round(val / dur);
                    return (
                      <option key={g.id || g.code} value={g.id || g.code}>
                        {g.name || g.id} — ₹{formatCurrency(val)} ({dur} Mos · ₹{formatCurrency(monthly)}/mo · {g.type || 'Regular'})
                      </option>
                    );
                  })}
                </select>
                <span className="text-[11px] text-neutral-500 mt-1 block">
                  Assign this customer directly into an active chit group upon registration.
                </span>
              </div>

              {selectedTargetGroup && (
                <div className="bg-primary-50/60 border border-primary-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-primary-700 block">Enrolling into:</span>
                    <h5 className="font-extrabold text-slate-900 text-base">{selectedTargetGroup.name}</h5>
                    <p className="text-xs text-slate-500 font-mono">Code: {selectedTargetGroup.id || selectedTargetGroup.code} • Plan: {selectedTargetGroup.type || selectedScheme}</p>
                  </div>
                  <div className="flex gap-4 text-xs font-semibold">
                    <div className="bg-white px-3 py-1.5 rounded-lg border border-primary-100">
                      <span className="text-slate-400 block text-[10px] uppercase">Chit Value</span>
                      <span className="font-bold text-slate-900">{formatCurrency(selectedTargetGroup.value || 100000)}</span>
                    </div>
                    <div className="bg-white px-3 py-1.5 rounded-lg border border-primary-100">
                      <span className="text-slate-400 block text-[10px] uppercase">Duration</span>
                      <span className="font-bold text-slate-900">{selectedTargetGroup.duration || 20} Months</span>
                    </div>
                    <div className="bg-white px-3 py-1.5 rounded-lg border border-primary-100">
                      <span className="text-slate-400 block text-[10px] uppercase">Monthly Due</span>
                      <span className="font-bold text-emerald-700">₹{formatCurrency(Math.round(Number(selectedTargetGroup.value || 100000) / Number(selectedTargetGroup.duration || 20)))}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Customer Login Credentials */}
          <section>
            <div className="flex items-center space-x-2 border-b border-neutral-100 pb-3 mb-6">
              <Lock className="w-5 h-5 text-primary-900" />
              <h4 className="text-lg font-bold text-neutral-800">Customer Login Credentials</h4>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-gradient-to-r from-primary-50/60 to-neutral-50 p-6 rounded-xl border border-primary-200/80 shadow-sm">
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">
                  User Name (Mobile Number)
                </label>
                <div className="relative">
                  <input 
                    name="username" 
                    readOnly
                    value={mobileInput || "Enter mobile number above"}
                    className="w-full h-[42px] px-3 py-2 bg-neutral-100 border border-neutral-300 rounded-md text-sm font-mono font-bold text-primary-900 cursor-not-allowed outline-none"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  </div>
                </div>
                <p className="text-xs text-neutral-600 mt-1.5 flex items-center gap-1 font-medium">
                  The customer's 10-digit mobile number is their permanent login username.
                </p>
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-1">
                  {customer ? 'Reset Password (optional)' : 'Login Password *'}
                </label>
                <div className="relative">
                  <input 
                    name="password"
                    type={showPassword ? "text" : "password"}
                    disabled={disabled}
                    defaultValue=""
                    placeholder={customer ? "Leave blank to keep existing password" : "Create password for customer login"}
                    className="w-full h-[42px] px-3 pr-10 py-2 bg-white border border-neutral-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary-900 focus:border-transparent disabled:bg-neutral-50 disabled:text-neutral-400"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 transition-colors p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-xs text-neutral-500 mt-1.5">
                  {customer 
                    ? "Enter a new password only if the customer requested a password reset." 
                    : "Set a password so the customer can immediately sign into the portal using their mobile number."}
                </p>
              </div>
            </div>
          </section>

          {/* Active Chits Section */}
          {customer?.chits && customer.chits.length > 0 && (
            <section>
              <div className="flex items-center space-x-2 border-b border-slate-100 pb-3 mb-6">
                <h4 className="text-lg font-bold text-slate-800">Active Chit Groups</h4>
              </div>
              <div className="grid grid-cols-1 gap-4">
                {customer.chits.map((chit: any, idx: number) => (
                  <div key={idx} className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex justify-between items-center shadow-sm">
                    <div>
                      <p className="text-sm font-bold text-primary-700">{chit.groupId} - {chit.scheme || chit.groupName}</p>
                      <p className="text-xs text-slate-500 mt-1">Ticket: #{chit.ticketNumber} | Joined: {chit.joiningDate || 'Active'}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold text-amber-600">{chit.amount || chit.chitValue}</p>
                      <span className="inline-block mt-1 px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-[10px] font-bold uppercase">{chit.status || 'Active'}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          
        </div>
      </form>
    );
  };

  const executeSearch = async () => {
    if (!searchId.trim()) return;
    try {
      const res = await fetchClient(`/customers?search=${encodeURIComponent(searchId.trim())}`);
      if (res && res.data && Array.isArray(res.data) && res.data.length > 0) {
        const foundMongo = res.data.find((c: any) => 
          (c.customerCode && c.customerCode.toLowerCase() === searchId.toLowerCase()) ||
          (c.phone && c.phone.includes(searchId)) ||
          (c.fullName && c.fullName.toLowerCase().includes(searchId.toLowerCase()))
        ) || res.data[0];

        if (foundMongo) {
          const mapped = {
            id: foundMongo.customerCode || foundMongo._id,
            mongoId: foundMongo._id,
            name: foundMongo.fullName || foundMongo.name,
            mobile: foundMongo.phone || foundMongo.mobile,
            address: foundMongo.address,
            aadhar: foundMongo.aadhar || '—',
            pan: foundMongo.pan || '—',
            dob: foundMongo.dateOfBirth ? new Date(foundMongo.dateOfBirth).toISOString().split('T')[0] : '',
            gender: foundMongo.gender || '',
            status: foundMongo.status || 'ACTIVE'
          };
          setActiveCustomer(mapped);
          setHasSearched(true);
          return;
        }
      }
    } catch (e) {
      console.warn('Backend search error, falling back to local:', e);
    }

    const found = mockCustomers.find(c => 
      c.id.toLowerCase() === searchId.toLowerCase() || 
      c.mobile === searchId || 
      c.name.toLowerCase().includes(searchId.toLowerCase())
    );
    if (found) {
      setActiveCustomer(found);
      setHasSearched(true);
    } else {
      alert("Customer not found!");
      setHasSearched(false);
      setActiveCustomer(null);
    }
  };

  const renderContent = (action: ActionType) => {
    if (action === 'MODIFY') {
      return (
        <div className="w-full pb-10">
          <div className="w-full space-y-6">
            <div className="card p-0 overflow-hidden bg-white border border-neutral-200 shadow-sm">
              <div className="p-8 bg-white flex justify-center">
                <div className="w-full max-w-2xl">
                  <h3 className="text-lg font-bold text-neutral-800 mb-6 text-center border-b pb-4">Search Customer to Modify</h3>
                  <div className="flex flex-col gap-4">
                    <div className="flex border border-neutral-300 rounded-md overflow-hidden focus-within:ring-1 focus-within:ring-primary-900 transition-all">
                      <div className="bg-neutral-100 px-4 py-2.5 flex items-center border-r border-neutral-300 w-48 text-sm font-semibold text-neutral-700 shrink-0">
                        Mobile / Customer ID
                      </div>
                      <div className="flex-1 relative flex items-center">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <Search className="h-4 w-4 text-neutral-400" />
                        </div>
                        <input 
                          className="w-full pl-9 pr-3 py-2.5 text-sm outline-none bg-white" 
                          value={searchId}
                          onChange={(e) => setSearchId(e.target.value)}
                          placeholder="Search by 10-digit mobile or name..."
                        />
                      </div>
                    </div>
                    <div className="flex justify-center pt-4">
                      <Button variant="primary" className="w-48" onClick={executeSearch}>
                        Search Customer
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {hasSearched && activeCustomer && (
              <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                <div className="flex items-center justify-end mt-8 mb-2 px-2">
                  <span className="px-3 py-1 bg-primary-50 text-primary-900 rounded-md text-sm font-semibold border border-primary-100 shadow-sm">
                    Modifying: {activeCustomer.name} (Username: {activeCustomer.mobile})
                  </span>
                </div>
                <CustomerForm customer={activeCustomer} />
              </div>
            )}
          </div>
        </div>
      );
    }
    
    // For ADD
    const isAdd = action === 'ADD';
    return (
      <div className="w-full pb-10">
        <div className="w-full space-y-6">
          <CustomerForm disabled={!isAdd} />
        </div>
      </div>
    );
  };

  const handleConfirm = async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
    if (activeAction === 'ADD') {
      const form = document.getElementById('customer-form') as HTMLFormElement;
      if (form) {
        const formData = new FormData(form);
        const nameVal = (formData.get('name') as string)?.trim() || '';
        const mobileVal = (formData.get('mobile') as string)?.trim() || '';
        const addressVal = (formData.get('address') as string)?.trim() || '';
        const passwordVal = (formData.get('password') as string)?.trim() || '';
        const aadharRaw = (formData.get('aadhar') as string)?.trim() || '';
        const panRaw = (formData.get('pan') as string)?.trim().toUpperCase() || '';

        // Validation & Security Checks
        if (!nameVal || !mobileVal) {
          alert('Please enter at least Customer Name and Mobile Number.');
          return;
        }

        if (nameVal.length < 3) {
          alert('Customer name must be at least 3 characters.');
          return;
        }

        if (!/^[a-zA-Z\s.]+$/.test(nameVal)) {
          alert('Customer name should only contain letters, spaces, and dots.');
          return;
        }

        const cleanMobile = mobileVal.replace(/\D/g, '');
        if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
          alert('Mobile number must start with 6, 7, 8, or 9 and have exactly 10 digits.');
          return;
        }

        if (addressVal && addressVal.length < 4) {
          alert('Please provide a valid residential address (minimum 4 characters).');
          return;
        }

        // Optional Aadhaar Validation (strictly optional)
        const cleanAadhar = aadharRaw.replace(/\D/g, '');
        if (cleanAadhar.length > 0 && cleanAadhar.length !== 12) {
          alert('Aadhaar number is optional, but if entered it must be exactly 12 numeric digits.');
          return;
        }

        // Optional PAN Validation (strictly optional)
        if (panRaw.length > 0 && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panRaw)) {
          alert('PAN card is optional, but if entered it must follow the standard 10-character code format (e.g. ABCDE1234F).');
          return;
        }

        if (!passwordVal || passwordVal.length < 4) {
          alert('Please provide a login password for the customer (minimum 4 characters).');
          return;
        }

        const existingCust = mockCustomers.find(c => (c.mobile && c.mobile.replace(/\D/g, '') === cleanMobile) || (c.phone && c.phone.replace(/\D/g, '') === cleanMobile));
        if (existingCust) {
          const matchedName = existingCust.name || existingCust.fullName || 'Customer';
          const matchedId = existingCust.id || existingCust.customerCode;
          if (window.confirm(`Customer Already Exists!\n\nMatched Member: ${matchedName}\nMobile: ${cleanMobile} (ID: ${matchedId})\n\nClick OK to load and use this existing customer profile in Modify mode instead of creating a duplicate.`)) {
            setActiveAction('MODIFY');
            setSearchId(cleanMobile);
            setActiveCustomer(existingCust);
            setHasSearched(true);
          }
          return;
        }

        // Username is the mobile number
        const schemeVal = (formData.get('scheme') as string) || 'Regular';
        const enrolledGroupId = (formData.get('enrolledGroupId') as string) || '';
        const targetGroup = availableGroups.find((g: any) => g.id === enrolledGroupId || g.code === enrolledGroupId || g.name === enrolledGroupId);

        const now = new Date();
        const currentMonthName = now.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

        let assignedChits: any[] = [];
        if (targetGroup) {
          const gStart = targetGroup.startMonth || targetGroup.startingMonth || targetGroup.startDate || targetGroup.firstDueDate;
          const effectiveDueDate = gStart ? (gStart.length === 7 ? `${gStart}-15` : gStart) : now.toISOString().split('T')[0];
          let paymentStartsMonthName = '';
          if (gStart) {
            try {
              const p = new Date(effectiveDueDate);
              if (!isNaN(p.getTime())) {
                paymentStartsMonthName = p.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
              }
            } catch {}
          }
          if (!paymentStartsMonthName) {
            paymentStartsMonthName = currentMonthName;
          }

          const dur = Number(targetGroup.duration || targetGroup.months || 20);
          const val = Number(targetGroup.value || 100000);
          const monthly = Math.round(val / dur);

          // Get next ticket number reliably across enrolledMembers, chitGroupMemberships, and existing customer chits
          const existingEnrolled = Array.isArray(targetGroup.enrolledMembers) ? targetGroup.enrolledMembers : [];
          const existingMemberships = (() => {
            try { return JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]'); } catch { return []; }
          })();
          const existingCustsForTkt = (() => {
            try { return JSON.parse(localStorage.getItem('mockCustomers') || '[]'); } catch { return []; }
          })();
          const tktNums: number[] = [
            ...existingEnrolled.map((m: any) => Number(String(m.ticketNumber || '').replace(/[^0-9]/g, '')) || 0),
            ...existingMemberships
              .filter((m: any) => m.groupId === targetGroup.id || m.groupName === targetGroup.name || m.groupId === targetGroup.name)
              .map((m: any) => Number(String(m.ticketNumber || '').replace(/[^0-9]/g, '')) || 0),
            ...existingCustsForTkt.flatMap((c: any) =>
              (Array.isArray(c.chits) ? c.chits : [])
                .filter((ch: any) => ch.groupId === targetGroup.id || ch.groupName === targetGroup.name || ch.groupId === targetGroup.name)
                .map((ch: any) => Number(String(ch.ticketNumber || '').replace(/[^0-9]/g, '')) || 0)
            )
          ];
          const nextTicketNum = (tktNums.length > 0 ? Math.max(...tktNums) : 0) + 1;
          const ticketStr = String(nextTicketNum);
          const uniqueChitId = `CHIT-${String(targetGroup.id || targetGroup.code || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12).toUpperCase()}-T${ticketStr}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

          const newChit = {
            id: uniqueChitId,
            chitId: uniqueChitId,
            groupId: targetGroup.id,
            groupName: targetGroup.name,
            chitValue: val,
            monthlyInstallment: monthly,
            duration: dur,
            months: dur,
            ticketNumber: ticketStr,
            scheme: targetGroup.type || schemeVal,
            joiningDate: now.toISOString(),
            monthJoined: currentMonthName,
            paymentStartsMonth: paymentStartsMonthName,
            dueDate: effectiveDueDate,
            firstDueDate: effectiveDueDate,
            paymentStatus: 'DUE',
            installmentsPaid: 0,
            status: 'Active'
          };
          assignedChits = [newChit];

          // 1. Add to chitGroupMemberships (with identical uniqueChitId)
          try {
            const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
            const filteredM = memberships.filter((m: any) => !(m.chitId === uniqueChitId || m.id === uniqueChitId));
            filteredM.push({
              id: uniqueChitId,
              chitId: uniqueChitId,
              customerId: cleanMobile,
              customerName: nameVal,
              mobile: cleanMobile,
              phone: cleanMobile,
              groupId: targetGroup.id,
              groupName: targetGroup.name,
              ticketNumber: ticketStr,
              scheme: targetGroup.type || schemeVal,
              chitValue: val,
              monthlyInstallment: monthly,
              duration: dur,
              paymentStatus: 'DUE',
              enrolledAt: now.toISOString()
            });
            localStorage.setItem('chitGroupMemberships', JSON.stringify(filteredM));
          } catch (e) {
            console.warn('Could not update chitGroupMemberships:', e);
          }

          // 2. Add to mockChitGroups enrolledMembers (with identical uniqueChitId, NEVER cleanMobile as id)
          try {
            const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
            const updatedGroups = groups.map((g: any) => {
              if (g.id === targetGroup.id || g.name === targetGroup.name) {
                const existing = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
                const cleanedExisting = existing.filter((em: any) => !(em.chitId === uniqueChitId || (em.id === uniqueChitId)));
                return {
                  ...g,
                  filled: cleanedExisting.length + 1,
                  enrolledMembers: [
                    ...cleanedExisting,
                    {
                      id: uniqueChitId,
                      chitId: uniqueChitId,
                      customerId: cleanMobile,
                      name: nameVal,
                      customerName: nameVal,
                      mobile: cleanMobile,
                      ticketNumber: ticketStr,
                      scheme: targetGroup.type || schemeVal,
                      chitValue: val,
                      monthlyInstallment: monthly,
                      enrolledAt: now.toISOString(),
                      paymentStatus: 'DUE'
                    }
                  ]
                };
              }
              return g;
            });
            localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));
          } catch (e) {
            console.warn('Could not update mockChitGroups:', e);
          }
        }

        // Save into websiteLeads so they are immediately searchable in Leads
        try {
          const leadParts = nameVal.trim().split(/\s+/);
          saveWebsiteLead({
            fullName: nameVal,
            firstName: leadParts[0] || 'Member',
            lastName: leadParts.slice(1).join(' ') || '',
            phone: cleanMobile,
            email: `${cleanMobile}@jenistachits.in`,
            interestedPlan: targetGroup ? `${targetGroup.name} (₹${formatCurrency(targetGroup.value || 100000)})` : `${schemeVal} Scheme`,
            source: isStaff ? 'Staff Assisted Registration' : 'Admin Registration',
            preferredBranch: 'Main Branch',
            message: `Customer registered by ${user?.name || 'Admin'}.${targetGroup ? ` Enrolled in group ${targetGroup.name}.` : ''}`
          });
        } catch (e) {
          console.warn('Could not save website lead:', e);
        }

        const newCustomer: any = {
          id: cleanMobile,
          customerCode: cleanMobile,
          username: cleanMobile,
          name: nameVal,
          fullName: nameVal,
          mobile: cleanMobile,
          phone: cleanMobile,
          password: passwordVal,
          aadhar: cleanAadhar || '—',
          pan: panRaw || '—',
          dob: (formData.get('dob') as string) || '',
          gender: (formData.get('gender') as string) || '',
          address: addressVal,
          scheme: schemeVal,
          interestedPlan: targetGroup ? `${targetGroup.name} (₹${formatCurrency(targetGroup.value || 100000)})` : `${schemeVal} Scheme`,
          status: 'PENDING_APPROVAL',
          referredBy: user?.name || (isStaff ? 'Staff User' : 'Admin User'),
          registeredBy: user?.name || (isStaff ? 'Staff User' : 'Admin User'),
          requestedGroupId: targetGroup?.id,
          requestedGroupName: targetGroup?.name,
          chits: assignedChits,
          pending: 0,
          totalPaid: 0,
          activeChits: assignedChits.length
        };

        const idempotencyKey = `CUST-ADD-${cleanMobile}-${Date.now()}`;
        try {
          const res = await fetchClient('/customers', {
            method: 'POST',
            body: JSON.stringify({
              idempotencyKey,
              customerCode: cleanMobile,
              fullName: nameVal,
              name: nameVal,
              phone: cleanMobile,
              mobile: cleanMobile,
              address: addressVal,
              aadhar: cleanAadhar || undefined,
              pan: panRaw || undefined,
              password: passwordVal,
              gender: newCustomer.gender ? newCustomer.gender.toUpperCase() : undefined,
              status: 'PENDING_APPROVAL',
              scheme: schemeVal,
              interestedPlan: newCustomer.interestedPlan,
              chits: assignedChits,
              activeChits: assignedChits.length,
              requestedGroupId: targetGroup?.id,
              requestedGroupName: targetGroup?.name,
              referredBy: newCustomer.referredBy,
            })
          });
          if (res && res.data) {
            newCustomer.id = res.data.customerCode || newCustomer.id;
            newCustomer.mongoId = res.data._id;
            newCustomer.syncedToMongo = true;
          }
        } catch (err: any) {
          const msg = err.message || '';
          if (msg.includes('Already registered') || msg.includes('409') || msg.includes('exists') || msg.toLowerCase().includes('duplicate')) {
            if (window.confirm(`Customer already registered in database (Mobile: ${cleanMobile}).\n\nClick OK to use the existing profile in Modify mode instead of creating a duplicate.`)) {
              setActiveAction('MODIFY');
              setSearchId(cleanMobile);
            }
            return;
          }
          console.warn('Could not post customer to MongoDB directly:', err);
        }

        setMockCustomers(prev => {
          const clean10 = cleanMobile.slice(-10);
          const filtered = prev.filter((c: any) => {
            const c10 = String(c.mobile || c.phone || '').replace(/\D/g, '').slice(-10);
            if (clean10.length >= 10 && c10 === clean10) return false;
            if (newCustomer.mongoId && c.mongoId === newCustomer.mongoId) return false;
            return c.id !== newCustomer.id;
          });
          const updated = [...filtered, newCustomer];
          localStorage.setItem('mockCustomers', JSON.stringify(updated));
          return updated;
        });

        // Dispatch live real-time notification to Admin
        addSystemNotification({
          type: 'NEW_REGISTRATION',
          title: 'Customer Account Created - Approval Required',
          message: `${nameVal} (${cleanMobile}) created by ${user?.name || 'Administrator'}. Requires Admin Approval to activate credentials.`,
          targetRole: 'ADMIN',
          metadata: {
            customerId: newCustomer.id,
            customerName: nameVal,
            phone: cleanMobile
          }
        });

        window.dispatchEvent(new Event('storage'));
        
        alert(`Success: Customer ${newCustomer.name} has been created in "PENDING APPROVAL" status!\n\nNote: As per security policy, credentials will be active once approved by the administrator in the Customer Directory.`);
      } else {
        alert('Success: New customer has been successfully registered!');
      }
    } else if (activeAction === 'MODIFY') {
      const form = document.getElementById('customer-form') as HTMLFormElement;
      if (form && activeCustomer) {
        const formData = new FormData(form);
        const targetId = activeCustomer.mongoId || activeCustomer.id;
        const newPassword = (formData.get('password') as string)?.trim();
        const aadharRaw = (formData.get('aadhar') as string)?.trim() || '';
        const panRaw = (formData.get('pan') as string)?.trim().toUpperCase() || '';
        const cleanAadhar = aadharRaw.replace(/\D/g, '');

        if (cleanAadhar.length > 0 && cleanAadhar.length !== 12) {
          alert('Aadhaar number is optional, but if entered it must be exactly 12 numeric digits.');
          return;
        }

        if (panRaw.length > 0 && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panRaw)) {
          alert('PAN card is optional, but if entered it must follow the standard 10-character code format (e.g. ABCDE1234F).');
          return;
        }

        const schemeVal = (formData.get('scheme') as string) || activeCustomer.scheme || 'Regular';
        const planNameVal = `${schemeVal} Scheme`;

        const payload: any = {
          fullName: formData.get('name') as string,
          phone: formData.get('mobile') as string,
          address: formData.get('address') as string,
          aadhar: cleanAadhar || undefined,
          pan: panRaw || undefined,
          scheme: schemeVal,
          interestedPlan: planNameVal,
        };
        if (newPassword) {
          payload.password = newPassword;
        }

        try {
          await fetchClient(`/customers/${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          });
        } catch (err) {
          console.warn('Could not update customer in MongoDB:', err);
        }

        const localSaved = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const updatedLocal = localSaved.map((c: any) => {
          if (c.id === activeCustomer.id || c.mongoId === activeCustomer.mongoId) {
            const existingChits = Array.isArray(c.chits) && c.chits.length > 0 ? [...c.chits] : [];
            if (existingChits.length > 0) {
              existingChits[0] = {
                ...existingChits[0],
                scheme: schemeVal,
                groupName: existingChits[0].groupName ? existingChits[0].groupName.replace(/Regular|Fixed|Auction/i, schemeVal) : planNameVal
              };
            }
            return {
              ...c,
              name: payload.fullName || c.name,
              fullName: payload.fullName || c.name,
              phone: payload.phone || c.phone,
              mobile: payload.phone || c.mobile,
              address: payload.address || c.address,
              aadhar: cleanAadhar || c.aadhar || '—',
              pan: panRaw || c.pan || '—',
              scheme: schemeVal,
              interestedPlan: planNameVal,
              chits: existingChits,
              ...(newPassword ? { password: newPassword } : {})
            };
          }
          return c;
        });
        localStorage.setItem('mockCustomers', JSON.stringify(updatedLocal));
        setMockCustomers(updatedLocal);
        window.dispatchEvent(new Event('storage'));
        alert(newPassword ? 'Success: Customer details and login password have been updated!' : 'Success: Customer details have been successfully updated!');
      }
    }
    handleClear();
    setActiveAction('ADD');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (activeCustomer) {
      const targetId = activeCustomer.mongoId || activeCustomer.id;
      try {
        await fetchClient(`/customers/${targetId}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'ACTIVE' })
        });
      } catch (err) {
        console.warn('Could not approve customer status in MongoDB:', err);
      }
    }
    alert('Success: Customer details updated and approved!');
    handleClear();
    setActiveAction('ADD');
  };

  const handleConfirmRef = useRef(handleConfirm);
  useEffect(() => {
    handleConfirmRef.current = handleConfirm;
  });

  // Keyboard shortcut: Ctrl + S (or Cmd + S) to save customer and proceed to next step
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleConfirmRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <ActionLayout 
      title="Customer Registration"
      defaultAction="ADD"
      actionLabels={{ ADD: 'Register Customer', MODIFY: 'Modify Details' }}
      allowedActions={['ADD', 'MODIFY']}
      onActionSelect={handleActionSelect}
      renderContent={renderContent}
      onClear={handleClear}
      onCancel={() => {
        handleClear();
        setActiveAction('ADD');
      }}
      onConfirm={activeAction ? handleConfirm : undefined}
      onConfirmApprove={activeAction === 'MODIFY' ? handleConfirmApprove : undefined}
      isSubmitting={isSubmitting}
    />
  );
};
