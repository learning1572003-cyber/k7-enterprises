import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useBusiness } from '../../context/BusinessContext';
import { dataService } from '../../services/dataService';
import type { GlobalSearchResult } from '../../types/accounting';
import type { UserRole } from '../../types/auth';
import { formatDateTime } from '../../utils/date';
import {
  Bell,
  Search,
  ShieldCheck,
  Store,
  Truck,
  UserCheck,
  Menu,
  X,
  CheckCheck,
  Package,
  Building,
  Receipt,
  ClipboardList,
  Loader2,
  LogOut,
  Filter,
  Trash2,
  AlertTriangle,
  Info
} from 'lucide-react';
import type { AppNotification } from '../../types/notification';

interface HeaderProps {
  onToggleSidebar: () => void;
  activeTab: string;
  onNavigate?: (tab: string, targetId?: string) => void;
}

export const Header: React.FC<HeaderProps> = ({ onToggleSidebar, activeTab, onNavigate }) => {
  const { currentUser, activeRole, switchRole, logout, isAdmin, isDevTestMode } = useAuth();
  const { settings, notifications, unreadNotificationCount, markNotificationRead, markAllNotificationsRead } = useBusiness();
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [showRoleMenu, setShowRoleMenu] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [notifCategoryFilter, setNotifCategoryFilter] = useState<'ALL' | 'ORDERS' | 'INVENTORY' | 'FINANCE' | 'AUTH'>('ALL');

  // Global Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GlobalSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const notifMenuRef = useRef<HTMLDivElement>(null);

  const roleLabels: Record<UserRole, { label: string; icon: React.ElementType; color: string }> = {
    admin: { label: 'Administrator', icon: ShieldCheck, color: 'text-brand' },
    distributor: { label: 'Operations Manager', icon: UserCheck, color: 'text-indigo-600' },
    sales_rep: { label: 'Sales Officer (Field)', icon: Store, color: 'text-emerald-600' },
    retailer: { label: 'Retailer (Customer Portal)', icon: Store, color: 'text-amber-600' },
    delivery: { label: 'Delivery Staff (Van)', icon: Truck, color: 'text-sky-600' }
  };

  const currentRoleInfo = roleLabels[activeRole];
  const RoleIcon = currentRoleInfo.icon;

  const getBreadcrumbTitle = (tab: string) => {
    const titles: Record<string, string> = {
      admin_dashboard: 'Admin Executive Dashboard',
      users: 'User & Retailer Management',
      products: 'Product Catalogue & Price Lists',
      settings: 'Business Settings & Preferences',
      audit: 'Audit Log & History',
      operations_dashboard: 'Distribution Operations Overview',
      purchases: 'Purchase Orders & Goods Receipt (GRN)',
      inventory: 'Auditable Inventory Ledger & FEFO',
      orders: 'Sales Orders & 11-Stage Delivery Tracker',
      collections: 'Collections, Expenses & Daily Cash',
      retailer_catalog: 'Wholesale Ordering Catalogue',
      cart: 'Order Cart & Checkout',
      order_history: 'Order History & Invoices',
      accounting_coa: 'Chart of Accounts (COA)',
      accounting_vouchers: 'Double-Entry Vouchers Entry',
      accounting_daybook: 'Day Book (Daily Registers)',
      accounting_bank_cash_book: 'Bank & Cash Book (Date-Wise Register)',
      accounting_ledger: 'General & Customer/Supplier Ledger',
      accounting_trial_balance: 'Trial Balance Verification',
      accounting_pnl: 'Profit & Loss Statement',
      accounting_balance_sheet: 'Balance Sheet',
      accounting_ageing: 'Receivables & Payables Ageing',
      creditors: 'Creditor Management (Suppliers & Bills Payable)',
      creditor_management: 'Creditor Management (Suppliers & Bills Payable)',
      bank_reconciliation: 'Bank Reconciliation & Statement Import'
    };
    return titles[tab] || 'Overview';
  };

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target as Node)) {
        setShowNotifDrawer(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced search query
  useEffect(() => {
    if (!searchQuery || searchQuery.trim().length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    setIsSearchOpen(true);
    const timer = setTimeout(() => {
      const results = dataService.searchGlobal(searchQuery, activeRole, currentUser.retailerId);
      setSearchResults(results);
      setIsSearching(false);
    }, 120);

    return () => clearTimeout(timer);
  }, [searchQuery, activeRole, currentUser.retailerId]);

  const handleSelectSearchResult = (result: GlobalSearchResult) => {
    setIsSearchOpen(false);
    setSearchQuery('');
    if (onNavigate) {
      onNavigate(result.targetTab, result.targetId);
    }
  };

  const filteredNotifications = notifications.filter(n => {
    if (notifCategoryFilter === 'ALL') return true;
    return n.category === notifCategoryFilter;
  });

  const handleNotificationClick = (n: AppNotification) => {
    markNotificationRead(n.id);
    if (n.linkToTab && onNavigate) {
      onNavigate(n.linkToTab, n.relatedEntityId);
      setShowNotifDrawer(false);
    }
  };

  const getCategoryIcon = (cat: GlobalSearchResult['category']) => {
    switch (cat) {
      case 'PRODUCT':
        return <Package className="w-3.5 h-3.5 text-amber-600" />;
      case 'RETAILER':
        return <Store className="w-3.5 h-3.5 text-blue-600" />;
      case 'SUPPLIER':
        return <Building className="w-3.5 h-3.5 text-purple-600" />;
      case 'ORDER':
        return <Truck className="w-3.5 h-3.5 text-brand" />;
      case 'INVOICE':
        return <Receipt className="w-3.5 h-3.5 text-emerald-600" />;
      case 'PURCHASE':
        return <ClipboardList className="w-3.5 h-3.5 text-cyan-600" />;
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 w-full items-center justify-between gap-2 border-b border-divider bg-surface px-3 md:px-6 shadow-sm">
      {/* Left: Mobile hamburger & breadcrumb */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="rounded-md p-1.5 text-ink-secondary hover:bg-slate-100 hover:text-ink-primary md:hidden shrink-0"
          aria-label="Toggle Navigation"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 md:gap-2 text-xs md:text-sm min-w-0 overflow-hidden">
          <span className="font-semibold text-brand tracking-wide truncate">{settings.businessName || 'K7 Enterprise'}</span>
          <span className="text-divider font-light hidden sm:inline shrink-0">/</span>
          <span className="text-ink-secondary font-medium hidden sm:inline truncate">{settings.city ? `${settings.city} Hub` : (settings.district || 'Headquarters')}</span>
          <span className="text-divider font-light hidden lg:inline shrink-0">/</span>
          <span className="text-ink-primary font-semibold hidden lg:inline truncate">{getBreadcrumbTitle(activeTab)}</span>
        </div>
      </div>

      {/* Right Controls: Search, Role Switcher, Notifications, Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        {/* Global Search Bar with Live Omnibox */}
        <div ref={searchContainerRef} className="relative w-28 sm:w-44 lg:w-64 xl:w-80 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onFocus={() => {
                if (searchQuery.length >= 2) setIsSearchOpen(true);
              }}
              placeholder="Search SKU, invoice, retailer, order..."
              className="w-full text-xs pl-8 pr-7 py-1.5 bg-slate-50 border border-divider rounded-md focus:bg-white focus:outline-none focus:border-brand focus:ring-1 focus:ring-brand text-ink-primary"
            />
            {isSearching ? (
              <Loader2 className="w-3.5 h-3.5 text-brand absolute right-2.5 animate-spin" />
            ) : searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                  setIsSearchOpen(false);
                }}
                className="absolute right-2 text-ink-muted hover:text-ink-primary p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </div>

          {/* Search Dropdown Results */}
          {isSearchOpen && (
            <div className="fixed left-3 right-3 top-[3.75rem] sm:absolute sm:top-auto sm:left-0 sm:right-auto sm:mt-1.5 sm:w-full bg-white border border-divider rounded-lg shadow-enterprise-lg z-50 overflow-hidden text-xs max-h-96 overflow-y-auto">
              {isSearching ? (
                <div className="p-4 text-center text-ink-muted flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-brand" />
                  <span>Searching database records...</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-4 text-center text-ink-muted">
                  No records found matching "{searchQuery}".
                </div>
              ) : (
                <div className="divide-y divide-divider/70">
                  <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold text-ink-muted uppercase tracking-wider flex justify-between items-center">
                    <span>Search Results ({searchResults.length})</span>
                    <span>Click to Open</span>
                  </div>
                  {searchResults.map(res => (
                    <div
                      key={`${res.category}_${res.id}`}
                      onClick={() => handleSelectSearchResult(res)}
                      className="p-2.5 hover:bg-brand-50/50 cursor-pointer transition-colors flex items-start gap-2.5"
                    >
                      <div className="mt-0.5 p-1 rounded bg-slate-100 shrink-0">
                        {getCategoryIcon(res.category)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-semibold text-ink-primary truncate text-xs">{res.title}</p>
                          {res.badge && (
                            <span className="text-[10px] font-medium px-1.5 py-0.2 rounded bg-slate-100 text-ink-secondary shrink-0 border border-slate-200">
                              {res.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-ink-secondary truncate mt-0.5">{res.subtitle}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Developer Testing Role Switcher (Strictly Development Mode & Admin Only) */}
        {import.meta.env.DEV && isDevTestMode && isAdmin && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowRoleMenu(!showRoleMenu)}
              className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2.5 py-1 text-xs font-medium rounded-full border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 transition-colors shrink-0"
              title="Development Testing Role Switcher (Gated to Admin)"
            >
              <RoleIcon className={`w-3.5 h-3.5 ${currentRoleInfo.color}`} />
              <span className="hidden xl:inline font-bold">{currentRoleInfo.label}</span>
              <span className="px-1 py-0.2 bg-amber-200 text-amber-900 rounded text-[9px] font-black uppercase tracking-wider">DEV</span>
              <span className="text-[10px] text-amber-700">▼</span>
            </button>

            {showRoleMenu && (
              <div className="absolute right-0 mt-2 w-56 rounded-md bg-white border border-divider shadow-enterprise-md py-1.5 z-50 text-xs">
                <div className="px-3 py-1.5 border-b border-divider font-semibold text-ink-muted uppercase tracking-wider text-[10px] flex items-center justify-between">
                  <span>Simulate Role (Dev Only)</span>
                  <span className="text-amber-700 font-bold text-[9px]">DEV TEST</span>
                </div>
                {(Object.keys(roleLabels) as UserRole[]).map(r => {
                  const item = roleLabels[r];
                  const ItemIcon = item.icon;
                  const isSelected = activeRole === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        switchRole(r);
                        setShowRoleMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 text-left hover:bg-slate-50 ${isSelected ? 'bg-brand-50/60 font-semibold text-brand' : 'text-ink-primary'}`}
                    >
                      <div className="flex items-center gap-2">
                        <ItemIcon className={`w-4 h-4 ${item.color}`} />
                        <span>{item.label}</span>
                      </div>
                      {isSelected && <span className="text-brand text-xs font-bold">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Real-Time Centralized Notifications Center */}
        <div className="relative" ref={notifMenuRef}>
          <button
            type="button"
            onClick={() => setShowNotifDrawer(!showNotifDrawer)}
            className="relative p-1.5 rounded-md text-ink-secondary hover:bg-slate-100 hover:text-ink-primary transition-colors"
            title="Real-Time System Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadNotificationCount > 0 && (
              <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-[9px] font-bold text-white leading-none animate-pulse">
                {unreadNotificationCount}
              </span>
            )}
          </button>

          {/* Notifications Dropdown Drawer */}
          {showNotifDrawer && (
            <div className="fixed left-3 right-3 top-[3.75rem] sm:absolute sm:top-auto sm:left-auto sm:right-0 sm:mt-2 sm:w-96 rounded-lg bg-white border border-divider shadow-enterprise-lg z-50 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-divider bg-slate-50">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-ink-primary">Live Notifications</span>
                  {unreadNotificationCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-brand text-white">
                      {unreadNotificationCount} new
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {unreadNotificationCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllNotificationsRead}
                      className="text-[11px] font-medium text-brand hover:underline flex items-center gap-1"
                    >
                      <CheckCheck className="w-3.5 h-3.5" /> Mark read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dataService.clearReadNotifications()}
                    className="text-[11px] font-medium text-ink-muted hover:text-rose-600 flex items-center gap-1"
                    title="Clear read notifications"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Notification Category Filter Tabs */}
              <div className="flex items-center gap-1 px-3 py-1.5 bg-slate-50/50 border-b border-divider text-[10px] font-semibold overflow-x-auto">
                {(['ALL', 'ORDERS', 'INVENTORY', 'FINANCE', 'AUTH'] as const).map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNotifCategoryFilter(cat)}
                    className={`px-2 py-0.5 rounded-full whitespace-nowrap transition-colors ${
                      notifCategoryFilter === cat ? 'bg-brand text-white' : 'text-ink-secondary hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-divider/70">
                {filteredNotifications.length === 0 ? (
                  <div className="p-6 text-center text-xs text-ink-muted">
                    No {notifCategoryFilter !== 'ALL' ? notifCategoryFilter.toLowerCase() : ''} notifications
                  </div>
                ) : (
                  filteredNotifications.map(n => {
                    const isNew = !n.isRead;
                    return (
                      <div
                        key={n.id}
                        onClick={() => handleNotificationClick(n)}
                        className={`p-3 text-xs hover:bg-slate-50 transition-colors cursor-pointer ${isNew ? 'bg-brand-50/20' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                n.severity === 'error'
                                  ? 'bg-rose-600'
                                  : n.severity === 'warning'
                                  ? 'bg-amber-500'
                                  : n.severity === 'success'
                                  ? 'bg-emerald-600'
                                  : 'bg-brand'
                              }`}
                            />
                            <span className={`font-semibold ${isNew ? 'text-brand' : 'text-ink-primary'}`}>
                              {n.title}
                            </span>
                          </div>
                          <span className="text-[10px] text-ink-muted whitespace-nowrap font-mono">
                            {formatDateTime(n.timestamp).split(',')[1]}
                          </span>
                        </div>
                        <p className="text-ink-secondary mt-1 text-[11px] leading-relaxed pl-3">{n.message}</p>
                        {n.linkToTab && (
                          <div className="mt-1 pl-3 text-[10px] font-semibold text-brand hover:underline flex items-center gap-1">
                            <span>View related record</span>
                            <span>→</span>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Authenticated User Menu & Sign Out */}
        <div className="relative" ref={userMenuRef}>
          <button
            type="button"
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center gap-2 pl-2 border-l border-divider text-left hover:opacity-85 transition-opacity"
            title="Account Profile & Sign Out"
          >
            <div className="w-7 h-7 rounded-full bg-brand text-white flex items-center justify-center text-xs font-bold uppercase shadow-sm">
              {currentUser.name ? currentUser.name.charAt(0) : 'U'}
            </div>
            <div className="hidden xl:block text-left">
              <p className="text-xs font-semibold text-ink-primary leading-none truncate max-w-[120px]">{currentUser.name}</p>
              <p className="text-[10px] text-ink-secondary capitalize mt-0.5">{activeRole.replace('_', ' ')}</p>
            </div>
          </button>

          {showUserMenu && (
            <div className="absolute right-0 mt-2 w-64 rounded-lg bg-white border border-divider shadow-enterprise-lg p-3 z-50 text-xs space-y-3">
              <div className="border-b border-divider pb-2.5">
                <p className="font-bold text-ink-primary text-sm truncate">{currentUser.name}</p>
                <p className="text-[11px] text-ink-secondary truncate">{currentUser.email || `${currentUser.phone}@k7enterprise.in`}</p>
                <div className="flex items-center gap-1.5 mt-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-brand/10 text-brand uppercase tracking-wider">
                    {roleLabels[activeRole]?.label || activeRole}
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Active Session
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-ink-secondary space-y-1">
                <p><span className="font-semibold text-ink-primary">Business:</span> {settings.businessName || 'K7 Enterprise'}</p>
                <p><span className="font-semibold text-ink-primary">Hub:</span> {settings.city || 'Thoothukudi'}</p>
              </div>

              <div className="pt-2 border-t border-divider">
                <button
                  type="button"
                  onClick={async () => {
                    setShowUserMenu(false);
                    await logout();
                  }}
                  className="w-full py-1.5 px-3 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Secure Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
