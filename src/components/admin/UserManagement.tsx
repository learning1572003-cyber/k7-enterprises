import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useBusiness } from '../../context/BusinessContext';
import { dataService } from '../../services/dataService';
import type { UserProfile, UserRole, Retailer } from '../../types/auth';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { Badge } from '../common/Badge';
import { formatINR } from '../../utils/currency';
import {
  UserPlus,
  Store,
  ShieldCheck,
  Phone,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  MailCheck,
  AlertCircle,
  Crown,
  UserCheck,
  Trash2
} from 'lucide-react';

export const UserManagement: React.FC = () => {
  const {
    currentUser,
    isMainAdmin,
    canApproveAccounts,
    approveUser,
    rejectUser,
    assignUserRole,
    toggleUserActive,
    setDelegateStatus,
    deleteUser,
    forgotPassword
  } = useAuth();
  const { settings } = useBusiness();
  const [users, setUsers] = useState<UserProfile[]>(dataService.getUsers());
  const [retailers, setRetailers] = useState<Retailer[]>(dataService.getRetailers());
  const [activeTab, setActiveTab] = useState<'employees' | 'approvals' | 'retailers'>('employees');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [isRetailerModalOpen, setIsRetailerModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [targetUser, setTargetUser] = useState<UserProfile | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isResetSending, setIsResetSending] = useState(false);
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [approvalRoles, setApprovalRoles] = useState<Record<string, UserRole>>({});

  // Form states
  const [userFormData, setUserFormData] = useState<Partial<UserProfile>>({
    name: '',
    username: '',
    email: '',
    phone: '',
    role: 'sales_rep',
    status: 'ACTIVE',
    emailVerified: true,
    isActive: true
  });

  const emptyRetailerForm = (): Partial<Retailer> => ({
    shopName: '',
    ownerName: '',
    phone: '',
    email: '',
    address: '',
    area: '',
    city: settings.city || '',
    pincode: settings.pincode || '',
    gstin: '',
    creditLimit: 50000,
    creditDays: 14,
    priceTier: 'wholesale',
    isActive: true
  });

  const [retailerFormData, setRetailerFormData] = useState<Partial<Retailer>>(emptyRetailerForm);

  useEffect(() => {
    const unsub = dataService.subscribe('*', () => {
      setUsers(dataService.getUsers());
      setRetailers(dataService.getRetailers());
    });
    return () => unsub();
  }, []);

  if (!canApproveAccounts) {
    return (
      <div className="bg-surface border border-divider rounded-lg p-8 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-sm font-bold text-ink-primary">Administrator Access Required</h3>
        <p className="text-xs text-ink-secondary">
          Only the Main Administrator or an Authorized Delegate can manage users, approvals, and role assignments.
        </p>
      </div>
    );
  }

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBanner(null);

    if (!userFormData.name || !userFormData.phone) {
      setActionBanner({ type: 'error', message: 'Please enter Name and Phone number.' });
      return;
    }

    const existingUser = userFormData.id ? users.find(u => u.id === userFormData.id) : undefined;
    const nextRole = (userFormData.role as UserRole) || 'sales_rep';

    if (existingUser && existingUser.role !== nextRole) {
      const roleRes = await assignUserRole(existingUser.id, nextRole);
      if (!roleRes.success) {
        setActionBanner({ type: 'error', message: roleRes.message || 'Unable to update designated role.' });
        return;
      }
    }

    const newUser: UserProfile = {
      id: userFormData.id || `usr_${Date.now()}`,
      uid: userFormData.uid || userFormData.id,
      name: userFormData.name.trim(),
      username: userFormData.username?.trim().toLowerCase(),
      email: (userFormData.email || `${userFormData.phone.replace(/\s+/g, '')}@k7enterprise.in`).trim().toLowerCase(),
      phone: userFormData.phone.trim(),
      role: nextRole,
      status: userFormData.status || (userFormData.isActive === false ? 'SUSPENDED' : 'ACTIVE'),
      emailVerified: userFormData.emailVerified ?? true,
      isMainAdmin: userFormData.isMainAdmin ?? false,
      isDelegate: userFormData.isDelegate ?? false,
      businessId: settings.id || 'biz_default',
      businessName: settings.businessName || 'K7 Enterprises',
      isActive: (userFormData.status || 'ACTIVE') === 'ACTIVE' && userFormData.isActive !== false,
      createdAt: userFormData.createdAt || new Date().toISOString()
    };

    const res = dataService.saveUser(newUser, currentUser);
    if (!res.success) {
      setActionBanner({ type: 'error', message: res.message || 'Unable to save user.' });
      return;
    }

    setIsUserModalOpen(false);
    setUserFormData({
      name: '',
      username: '',
      email: '',
      phone: '',
      role: 'sales_rep',
      status: 'ACTIVE',
      emailVerified: true,
      isActive: true
    });
    setActionBanner({
      type: 'success',
      message:
        existingUser && existingUser.role !== nextRole
          ? `Updated ${newUser.name}'s designated role to ${nextRole.toUpperCase().replace('_', ' ')}.`
          : `Account for ${newUser.name} saved.`
    });
  };

  const handleSaveRetailer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!retailerFormData.shopName || !retailerFormData.ownerName || !retailerFormData.phone) {
      setActionBanner({ type: 'error', message: 'Please enter Shop Name, Owner Name, and Phone number.' });
      return;
    }

    const salesReps = users.filter(u => u.role === 'sales_rep' && u.status === 'ACTIVE');
    const assignedRep = retailerFormData.assignedSalesRepId
      ? salesReps.find(s => s.id === retailerFormData.assignedSalesRepId)
      : undefined;

    const newRetailer: Retailer = {
      id: retailerFormData.id || `ret_${Date.now()}`,
      shopName: retailerFormData.shopName!,
      ownerName: retailerFormData.ownerName!,
      phone: retailerFormData.phone!,
      email: retailerFormData.email,
      address: retailerFormData.address || '',
      area: retailerFormData.area || settings.city || 'Town',
      city: retailerFormData.city || settings.city || '',
      pincode: retailerFormData.pincode || settings.pincode || '',
      gstin: retailerFormData.gstin,
      creditLimit: Number(retailerFormData.creditLimit ?? 50000),
      creditDays: Number(retailerFormData.creditDays ?? 14),
      currentOutstanding: retailerFormData.currentOutstanding || 0,
      assignedSalesRepId: assignedRep?.id,
      assignedSalesRepName: assignedRep?.name,
      priceTier: retailerFormData.priceTier || 'wholesale',
      isActive: retailerFormData.isActive ?? true,
      createdAt: retailerFormData.createdAt || new Date().toISOString()
    };

    dataService.saveRetailer(newRetailer, currentUser);
    setIsRetailerModalOpen(false);
    setRetailerFormData(emptyRetailerForm());
  };

  const handleToggleUserActive = async (user: UserProfile) => {
    setActionBanner(null);
    if (user.id === currentUser.id) {
      setActionBanner({ type: 'error', message: 'You cannot suspend or deactivate your own account.' });
      return;
    }
    if (user.isMainAdmin) {
      setActionBanner({ type: 'error', message: 'The Main Administrator account cannot be suspended.' });
      return;
    }
    const nextActive = !user.isActive;
    setBusyUserId(user.id);
    try {
      const res = await toggleUserActive(user.id, nextActive);
      setActionBanner({
        type: res.success ? 'success' : 'error',
        message: res.message || (res.success ? `Account ${nextActive ? 'activated' : 'suspended'}.` : 'Action denied.')
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleApprovePending = async (user: UserProfile) => {
    setActionBanner(null);
    if (user.id === currentUser.id) {
      setActionBanner({ type: 'error', message: 'You cannot approve your own account.' });
      return;
    }
    const chosenRole = approvalRoles[user.id] || user.role || 'retailer';
    setBusyUserId(user.id);
    try {
      const res = await approveUser(user.id, chosenRole);
      setActionBanner({
        type: res.success ? 'success' : 'error',
        message: res.message || (res.success ? `Approved ${user.name} as ${chosenRole}.` : 'Approval failed.')
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!targetUser) return;
    setActionBanner(null);
    setIsDeletingUser(true);
    try {
      const res = await deleteUser(targetUser.id);
      setActionBanner({
        type: res.success ? 'success' : 'error',
        message: res.message || (res.success ? `Deleted account ${targetUser.name}.` : 'Failed to delete account.')
      });
      if (res.success) {
        setIsDeleteModalOpen(false);
        setTargetUser(null);
      }
    } finally {
      setIsDeletingUser(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUser) return;
    setActionBanner(null);
    const res = await rejectUser(targetUser.id, rejectionReason);
    setActionBanner({
      type: res.success ? 'success' : 'error',
      message: res.message || (res.success ? `Rejected ${targetUser.name}.` : 'Rejection failed.')
    });
    setIsRejectModalOpen(false);
    setRejectionReason('');
  };

  const handleToggleDelegate = async (user: UserProfile) => {
    setActionBanner(null);
    const res = await setDelegateStatus(user.id, !user.isDelegate);
    setActionBanner({
      type: res.success ? 'success' : 'error',
      message:
        res.message ||
        (res.success
          ? `${user.name} ${!user.isDelegate ? 'appointed as Authorized Delegate' : 'delegate status revoked'}.`
          : 'Could not update delegate privileges.')
    });
  };

  const handleToggleRetailerActive = (ret: Retailer) => {
    const updated = { ...ret, isActive: !ret.isActive };
    dataService.saveRetailer(updated, currentUser);
  };

  const handleSendResetLink = async () => {
    if (!targetUser?.email) return;
    setIsResetSending(true);
    try {
      const res = await forgotPassword(targetUser.email);
      setActionBanner({
        type: res.success ? 'success' : 'error',
        message: res.message || 'Password reset action completed.'
      });
      setIsResetModalOpen(false);
    } finally {
      setIsResetSending(false);
    }
  };

  const pendingUsers = users.filter(u => u.status === 'PENDING');
  const filteredUsers = users.filter(
    u =>
      u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.username || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.phone.includes(searchQuery) ||
      u.role.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.status.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredRetailers = retailers.filter(
    r =>
      r.shopName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.ownerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.area.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.phone.includes(searchQuery)
  );

  const statusBadge = (user: UserProfile) => {
    if (user.status === 'ACTIVE' && user.isActive) {
      return <Badge variant="success">ACTIVE</Badge>;
    }
    if (user.status === 'PENDING') {
      return <Badge variant="warning">PENDING</Badge>;
    }
    if (user.status === 'REJECTED') {
      return <Badge variant="error">REJECTED</Badge>;
    }
    return <Badge variant="error">SUSPENDED</Badge>;
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-surface p-4 rounded-lg border border-divider shadow-enterprise">
        <div>
          <h2 className="text-lg font-bold text-ink-primary flex items-center gap-2">
            <span>User & Retailer Management</span>
            {isMainAdmin && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                <Crown className="w-3 h-3" /> Main Administrator
              </span>
            )}
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Approve verified registrations, assign roles, manage delegates (Main Admin only), and register retail shops.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'retailers' ? (
            <Button
              variant="primary"
              size="sm"
              icon={Store}
              onClick={() => {
                setRetailerFormData(emptyRetailerForm());
                setIsRetailerModalOpen(true);
              }}
            >
              Register Retail Shop
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              icon={UserPlus}
              onClick={() => {
                setUserFormData({
                  name: '',
                  username: '',
                  email: '',
                  phone: '',
                  role: 'sales_rep',
                  status: 'ACTIVE',
                  emailVerified: true,
                  isActive: true
                });
                setIsUserModalOpen(true);
              }}
            >
              Add Staff / Employee
            </Button>
          )}
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {actionBanner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          )}
          <span className="font-medium">{actionBanner.message}</span>
        </div>
      )}

      {/* Tabs and Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-divider pb-3">
        <div className="flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('employees')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'employees' ? 'bg-brand text-white shadow-sm' : 'bg-surface text-ink-secondary hover:bg-slate-100'
            }`}
          >
            All Accounts ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'approvals' ? 'bg-brand text-white shadow-sm' : 'bg-surface text-ink-secondary hover:bg-slate-100'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Pending Approvals ({pendingUsers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('retailers')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'retailers' ? 'bg-brand text-white shadow-sm' : 'bg-surface text-ink-secondary hover:bg-slate-100'
            }`}
          >
            Retail Shops & Outlets ({retailers.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder={`Search ${activeTab}...`}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs pl-8 pr-3 py-1.5 bg-surface border border-divider rounded-md focus:outline-none focus:border-brand"
          />
        </div>
      </div>

      {/* Pending Approvals Queue */}
      {activeTab === 'approvals' && (
        <div className="bg-surface border border-divider rounded-lg shadow-enterprise overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-divider text-ink-secondary uppercase text-[10px] tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-4">Applicant</th>
                  <th className="py-3 px-4">Email Verification</th>
                  <th className="py-3 px-4">Assign Role</th>
                  <th className="py-3 px-4 text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider/70 text-ink-primary">
                {pendingUsers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-ink-muted">
                      No pending account registrations awaiting approval.
                    </td>
                  </tr>
                ) : (
                  pendingUsers.map(user => {
                    const selectedRole = approvalRoles[user.id] || user.role || 'retailer';
                    return (
                      <tr key={user.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-ink-primary">{user.name}</div>
                          <div className="text-[11px] text-ink-secondary">
                            {user.username ? `@${user.username} • ` : ''}
                            {user.email}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {user.emailVerified ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                              <MailCheck className="w-3.5 h-3.5" /> Verified
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                              <Clock className="w-3.5 h-3.5" /> Awaiting Verification
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={selectedRole}
                            onChange={e =>
                              setApprovalRoles(prev => ({ ...prev, [user.id]: e.target.value as UserRole }))
                            }
                            className="p-1.5 border border-divider rounded bg-white text-xs"
                          >
                            <option value="retailer">Retailer</option>
                            <option value="sales_rep">Sales Officer</option>
                            <option value="delivery">Delivery Staff</option>
                            <option value="distributor">Operations Manager</option>
                            {isMainAdmin && <option value="admin">Administrator</option>}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <Button
                            variant="primary"
                            size="sm"
                            icon={CheckCircle2}
                            disabled={!user.emailVerified}
                            onClick={() => handleApprovePending(user)}
                            title={
                              !user.emailVerified
                                ? 'Email verification is required before approval'
                                : 'Approve account and assign selected role'
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            icon={XCircle}
                            onClick={() => {
                              setTargetUser(user);
                              setRejectionReason('');
                              setIsRejectModalOpen(true);
                            }}
                          >
                            Reject
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Employees Table */}
      {activeTab === 'employees' && (
        <div className="bg-surface border border-divider rounded-lg shadow-enterprise overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-divider text-ink-secondary uppercase text-[10px] tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-4">Name & Username</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Role & Authority</th>
                  <th className="py-3 px-4">Status & Verification</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider/70 text-ink-primary">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-ink-muted">
                      No accounts match "{searchQuery}".
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map(user => {
                    const isSelf = user.id === currentUser.id;
                    return (
                      <tr key={user.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-ink-primary flex items-center gap-1.5">
                            <span>{user.name}</span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-ink-muted border border-divider">
                                You
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-ink-secondary">
                            {user.username ? `@${user.username} • ` : ''}
                            {user.email}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 text-ink-secondary">
                            <Phone className="w-3 h-3 text-ink-muted" />
                            <span>{user.phone || '-'}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge variant="brand">{user.role.toUpperCase().replace('_', ' ')}</Badge>
                            {user.isMainAdmin && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                <Crown className="w-2.5 h-2.5" /> MAIN ADMIN
                              </span>
                            )}
                            {user.isDelegate && !user.isMainAdmin && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                <UserCheck className="w-2.5 h-2.5" /> DELEGATE
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {statusBadge(user)}
                            {!user.emailVerified && <Badge variant="warning">UNVERIFIED EMAIL</Badge>}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          {!isSelf && !user.isMainAdmin && user.status === 'PENDING' && (
                            <Button
                              variant="primary"
                              size="sm"
                              icon={CheckCircle2}
                              disabled={!user.emailVerified || busyUserId === user.id}
                              isLoading={busyUserId === user.id}
                              onClick={() => handleApprovePending(user)}
                              title={
                                !user.emailVerified
                                  ? 'Email verification is required before approval'
                                  : `Approve and activate ${user.name} (${user.role})`
                              }
                            >
                              Approve
                            </Button>
                          )}
                          {isMainAdmin && !user.isMainAdmin && user.status === 'ACTIVE' && user.emailVerified && (
                            <button
                              type="button"
                              onClick={() => handleToggleDelegate(user)}
                              className="text-xs text-indigo-700 hover:underline font-semibold"
                            >
                              {user.isDelegate ? 'Revoke Delegate' : 'Make Delegate'}
                            </button>
                          )}
                          {!isSelf && !user.isMainAdmin && (user.status === 'ACTIVE' || user.status === 'SUSPENDED') && (
                            <button
                              type="button"
                              disabled={busyUserId === user.id}
                              onClick={() => handleToggleUserActive(user)}
                              className={`text-xs font-semibold hover:underline ${
                                user.isActive ? 'text-rose-700' : 'text-emerald-700'
                              }`}
                            >
                              {user.isActive ? 'Suspend' : 'Reactivate'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setTargetUser(user);
                              setIsResetModalOpen(true);
                            }}
                            className="text-xs text-ink-secondary hover:text-brand font-medium"
                          >
                            Reset Access
                          </button>
                          {(!user.isMainAdmin || isMainAdmin) && (
                            <button
                              type="button"
                              onClick={() => {
                                setUserFormData(user);
                                setIsUserModalOpen(true);
                              }}
                              className="text-xs text-brand hover:underline font-semibold"
                            >
                              Edit
                            </button>
                          )}
                          {!isSelf && !user.isMainAdmin && (isMainAdmin || (user.role !== 'admin' && !user.isDelegate)) && (
                            <button
                              type="button"
                              onClick={() => {
                                setTargetUser(user);
                                setIsDeleteModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 text-xs text-rose-700 hover:underline font-semibold"
                              title="Permanently delete Firebase Auth user and Firestore profile"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Retailers Table */}
      {activeTab === 'retailers' && (
        <div className="bg-surface border border-divider rounded-lg shadow-enterprise overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-divider text-ink-secondary uppercase text-[10px] tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-4">Shop & Owner</th>
                  <th className="py-3 px-4">Area / City</th>
                  <th className="py-3 px-4">Phone / GSTIN</th>
                  <th className="py-3 px-4">Assigned Sales Rep</th>
                  <th className="py-3 px-4 text-right">Credit Limit</th>
                  <th className="py-3 px-4 text-right">Outstanding</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider/70 text-ink-primary">
                {filteredRetailers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-ink-muted">
                      No retail shops found.
                    </td>
                  </tr>
                ) : (
                  filteredRetailers.map(ret => (
                    <tr key={ret.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-ink-primary">{ret.shopName}</div>
                        <div className="text-[11px] text-ink-secondary">{ret.ownerName}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div>{ret.area}</div>
                        <div className="text-[11px] text-ink-muted">
                          {ret.city} - {ret.pincode}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div>{ret.phone}</div>
                        <div className="text-[11px] font-mono text-ink-muted">{ret.gstin || 'Unregistered'}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-medium text-ink-secondary">{ret.assignedSalesRepName || 'Unassigned'}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-medium text-num">
                        {formatINR(ret.creditLimit)}
                        <div className="text-[10px] text-ink-muted">{ret.creditDays} days credit</div>
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-num text-rose-700">
                        {formatINR(ret.currentOutstanding)}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleRetailerActive(ret)}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            ret.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {ret.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setRetailerFormData(ret);
                            setIsRetailerModalOpen(true);
                          }}
                          className="text-brand hover:underline font-semibold"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit User Modal */}
      <Modal
        isOpen={isUserModalOpen}
        onClose={() => setIsUserModalOpen(false)}
        title={userFormData.id ? 'Edit Staff Account' : 'Add New Staff / Employee'}
        subtitle="Configure role, permissions, and business contact"
      >
        <form onSubmit={handleSaveUser} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-ink-primary mb-1">Full Name *</label>
            <input
              type="text"
              required
              value={userFormData.name || ''}
              onChange={e => setUserFormData({ ...userFormData, name: e.target.value })}
              className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
              placeholder="e.g. Senthil Nathan"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Mobile Phone *</label>
              <input
                type="tel"
                required
                value={userFormData.phone || ''}
                onChange={e => setUserFormData({ ...userFormData, phone: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="10-digit mobile number"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Email Address</label>
              <input
                type="email"
                value={userFormData.email || ''}
                onChange={e => setUserFormData({ ...userFormData, email: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="employee@k7enterprise.in"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-ink-primary mb-1">Designated Role *</label>
            <select
              value={userFormData.role || 'sales_rep'}
              disabled={userFormData.id === currentUser.id}
              onChange={e => setUserFormData({ ...userFormData, role: e.target.value as UserRole })}
              className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none bg-white disabled:bg-slate-100"
            >
              {(isMainAdmin || userFormData.role === 'admin') && (
                <option value="admin">Administrator (Full Control)</option>
              )}
              <option value="distributor">Operations Manager (Purchases, Inventory, Delivery)</option>
              <option value="sales_rep">Sales Officer (Retailer Orders & Field Booking)</option>
              <option value="retailer">Retailer (Ordering Portal)</option>
              <option value="delivery">Delivery Staff (Van Dispatch & Dropoff Confirmation)</option>
            </select>
            {userFormData.id === currentUser.id && (
              <p className="text-[11px] text-ink-muted mt-1">
                Security policy: You cannot change your own role.
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-divider flex justify-end gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => setIsUserModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit">
              Save Account
            </Button>
          </div>
        </form>
      </Modal>

      {/* Register Retailer Modal */}
      <Modal
        isOpen={isRetailerModalOpen}
        onClose={() => setIsRetailerModalOpen(false)}
        title={retailerFormData.id ? 'Edit Retail Shop' : 'Register Retail Shop'}
        subtitle="Add retail store, credit terms, and assign sales representative"
        maxWidth="xl"
      >
        <form onSubmit={handleSaveRetailer} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Shop / Outlet Name *</label>
              <input
                type="text"
                required
                value={retailerFormData.shopName || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, shopName: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="e.g. Sri Murugan Maligai"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Proprietor / Owner Name *</label>
              <input
                type="text"
                required
                value={retailerFormData.ownerName || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, ownerName: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="e.g. K. Shanmugavel"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Phone Number *</label>
              <input
                type="tel"
                required
                value={retailerFormData.phone || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, phone: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="10-digit mobile"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">GSTIN (Optional)</label>
              <input
                type="text"
                value={retailerFormData.gstin || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, gstin: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none uppercase"
                placeholder="33AAAAA0000A1Z5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-ink-primary mb-1">Street Address</label>
              <input
                type="text"
                value={retailerFormData.address || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, address: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="Shop door no, street name"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Area / Locality *</label>
              <input
                type="text"
                required
                value={retailerFormData.area || ''}
                onChange={e => setRetailerFormData({ ...retailerFormData, area: e.target.value })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
                placeholder="e.g. Millerpuram"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Credit Limit (₹) *</label>
              <input
                type="number"
                min={0}
                required
                value={retailerFormData.creditLimit ?? 50000}
                onChange={e => setRetailerFormData({ ...retailerFormData, creditLimit: Number(e.target.value) })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Credit Terms (Days) *</label>
              <input
                type="number"
                min={0}
                required
                value={retailerFormData.creditDays ?? 14}
                onChange={e => setRetailerFormData({ ...retailerFormData, creditDays: Number(e.target.value) })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-ink-primary mb-1">Price Tier *</label>
              <select
                value={retailerFormData.priceTier || 'wholesale'}
                onChange={e => setRetailerFormData({ ...retailerFormData, priceTier: e.target.value as any })}
                className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none bg-white"
              >
                <option value="wholesale">Wholesale Tier</option>
                <option value="retail">Retail Tier</option>
                <option value="super_stockist">Super Stockist Tier</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-ink-primary mb-1">Assigned Sales Officer</label>
            <select
              value={retailerFormData.assignedSalesRepId || ''}
              onChange={e => setRetailerFormData({ ...retailerFormData, assignedSalesRepId: e.target.value })}
              className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none bg-white"
            >
              <option value="">Unassigned</option>
              {users
                .filter(u => u.role === 'sales_rep' && u.status === 'ACTIVE')
                .map(rep => (
                  <option key={rep.id} value={rep.id}>
                    {rep.name} ({rep.phone})
                  </option>
                ))}
            </select>
          </div>

          <div className="pt-3 border-t border-divider flex justify-end gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => setIsRetailerModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit">
              Save Retailer
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reject Registration Modal */}
      <Modal
        isOpen={isRejectModalOpen}
        onClose={() => setIsRejectModalOpen(false)}
        title="Reject Registration Request"
        subtitle={`Decline access for ${targetUser?.name || ''}`}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-ink-primary mb-1">Reason for Rejection *</label>
            <textarea
              required
              rows={3}
              value={rejectionReason}
              onChange={e => setRejectionReason(e.target.value)}
              placeholder="Provide a clear reason visible on the user's status screen..."
              className="w-full p-2 border border-divider rounded focus:border-brand focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => setIsRejectModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit">
              Confirm Rejection
            </Button>
          </div>
        </form>
      </Modal>

      {/* Secure Password Reset Flow Modal */}
      <Modal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        title="Secure Account Access Reset"
        subtitle="Dispatch Firebase authentication password reset link"
      >
        <div className="space-y-4 text-xs text-ink-primary">
          <p>
            Administrators cannot view user passwords in plaintext. Send a secure password reset email to the user&apos;s verified email address.
          </p>
          <div className="p-3 bg-slate-50 border border-divider rounded font-mono text-xs">
            User: {targetUser?.name} ({targetUser?.email})
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setIsResetModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={isResetSending}
              onClick={handleSendResetLink}
            >
              Send Reset Link
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Account Confirmation Modal */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => {
          if (!isDeletingUser) setIsDeleteModalOpen(false);
        }}
        title="Confirm Account Deletion"
        subtitle={`Permanently remove ${targetUser?.name || ''}`}
      >
        <div className="space-y-4 text-xs text-ink-primary">
          <div className="p-3 bg-rose-50 border border-rose-200 rounded text-rose-900 space-y-1">
            <p className="font-bold">This action cannot be undone.</p>
            <p>
              Deleting this account removes the Firebase Authentication login and Firestore user profile for{' '}
              <span className="font-mono font-semibold">{targetUser?.email}</span>, and records the deletion in audit logs.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={isDeletingUser} onClick={() => setIsDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={Trash2}
              isLoading={isDeletingUser}
              onClick={handleConfirmDelete}
            >
              Confirm Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
