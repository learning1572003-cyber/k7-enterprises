import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * K7 ENTERPRISES — PHASE 1 P0 CRITICAL SECURITY & STABILITY REGRESSION TESTS
 */

class QuotaSimulatingStorage {
  private store: Map<string, string> = new Map();
  public failNextBusinessWrite = false;

  getItem(key: string) {
    return this.store.get(key) || null;
  }

  setItem(key: string, value: string) {
    if (this.failNextBusinessWrite && key === 'k7_products') {
      const err: any = new Error('QuotaExceededError: Storage limit reached');
      err.name = 'QuotaExceededError';
      err.code = 22;
      throw err;
    }
    this.store.set(key, value);
  }

  removeItem(key: string) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }
}

const memStorage = new QuotaSimulatingStorage();
(globalThis as any).localStorage = memStorage;

async function runP0RegressionTests() {
  console.log('================================================================');
  console.log('   K7 ENTERPRISES: P0 SECURITY & STABILITY REGRESSION SUITE      ');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, name: string, details?: string) {
    total++;
    if (condition) {
      console.log(`  [PASS] ${name}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${name}`);
      if (details) console.error(`         Reason: ${details}`);
    }
  }

  const { dataService } = await import('../services/dataService');
  const users = dataService.getUsers();
  const admin = users.find(u => u.id === 'usr_admin')!;
  const ops = users.find(u => u.id === 'usr_ops')!;
  const salesRep = users.find(u => u.id === 'usr_sales')!;
  const delivery = users.find(u => u.id === 'usr_delivery')!;

  // 1. Clean boot Bank Reconciliation safety
  console.log('--- 1. Clean Boot Bank Reconciliation Safety ---');
  const banks = dataService.getBankAccounts();
  const statements = dataService.getBankStatements();
  assert(Array.isArray(banks) && banks.length === 0, 'Clean boot starts with 0 bank accounts');
  assert(Array.isArray(statements) && statements.length === 0, 'Clean boot starts with 0 bank statements');

  // Seed 2 retailers, 1 product, and 2 retailer user profiles for isolation tests
  const retA = {
    id: 'ret_a',
    shopName: 'Alpha Provision Store',
    ownerName: 'Alpha Owner',
    phone: '9840011101',
    address: '10 Main Rd',
    area: 'Millerpuram',
    city: 'Thoothukudi',
    pincode: '628008',
    creditLimit: 50000,
    creditDays: 14,
    currentOutstanding: 0,
    priceTier: 'wholesale' as const,
    isActive: true,
    createdAt: new Date().toISOString()
  };
  const retB = {
    id: 'ret_b',
    shopName: 'Beta Super Market',
    ownerName: 'Beta Owner',
    phone: '9840011102',
    address: '20 Beach Rd',
    area: 'Bryant Nagar',
    city: 'Thoothukudi',
    pincode: '628002',
    creditLimit: 50000,
    creditDays: 14,
    currentOutstanding: 0,
    priceTier: 'wholesale' as const,
    isActive: true,
    createdAt: new Date().toISOString()
  };
  const retInactive = { ...retB, id: 'ret_inactive', shopName: 'Inactive Shop', isActive: false };
  dataService.saveRetailer(retA, admin);
  dataService.saveRetailer(retB, admin);
  dataService.saveRetailer(retInactive, admin);

  const prod = dataService.saveProduct({
    id: 'prod_p0_1',
    name: 'Aachi Turmeric 100g',
    sku: 'TUR-100G',
    category: 'Pure Spices',
    brand: 'Aachi Masala',
    packSize: '100g',
    unitOfMeasure: 'PKT',
    caseSize: 50,
    purchaseRate: 20,
    mrp: 32,
    sellingPriceWholesale: 25,
    sellingPriceRetail: 28,
    gstPercent: 5,
    hsnCode: '0910',
    reorderLevel: 10,
    stockOnHand: 100,
    stockReserved: 0,
    availableStock: 100,
    isActive: true,
    batches: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }, admin);

  const unlinkedRetailerUser = {
    id: 'usr_ret_unlinked',
    name: 'Unlinked Retailer',
    email: 'unlinked@k7enterprise.in',
    phone: '9840088801',
    role: 'retailer' as const,
    status: 'ACTIVE' as const,
    emailVerified: true,
    businessId: 'biz_default',
    businessName: 'K7 Enterprises',
    isActive: true,
    createdAt: new Date().toISOString()
  };
  const linkedRetailerUserA = {
    ...unlinkedRetailerUser,
    id: 'usr_ret_a',
    name: 'Alpha Retailer User',
    email: 'alpha@k7enterprise.in',
    phone: '9840088802',
    retailerId: 'ret_a'
  };
  dataService.saveUser(unlinkedRetailerUser, admin);
  dataService.saveUser(linkedRetailerUserA, admin);

  // 2. Retailer Data Isolation & Impersonation Prevention
  console.log('\n--- 2. Retailer Data Isolation & Impersonation Prevention ---');
  const unlinkedOrder = dataService.createSalesOrder({
    retailer: retA,
    items: [{ productId: prod.id, quantity: 5 }],
    paymentMethod: 'CREDIT',
    actor: unlinkedRetailerUser
  });
  assert(!unlinkedOrder.success, 'Unlinked retailer cannot place an order under another shop');

  const impersonatedOrder = dataService.createSalesOrder({
    retailer: retB,
    items: [{ productId: prod.id, quantity: 5 }],
    paymentMethod: 'CREDIT',
    actor: linkedRetailerUserA
  });
  assert(!impersonatedOrder.success, 'Retailer A cannot place an order impersonating Retailer B');

  const deliveryOrderAttempt = dataService.createSalesOrder({
    retailer: retA,
    items: [{ productId: prod.id, quantity: 5 }],
    paymentMethod: 'CREDIT',
    actor: delivery
  });
  assert(!deliveryOrderAttempt.success, 'Delivery staff cannot create sales orders');

  const inactiveShopOrder = dataService.createSalesOrder({
    retailer: retInactive,
    items: [{ productId: prod.id, quantity: 5 }],
    paymentMethod: 'CREDIT',
    actor: admin
  });
  assert(!inactiveShopOrder.success, 'Orders for inactive retail shops are rejected');

  const validRetailerOrder = dataService.createSalesOrder({
    retailer: retA,
    items: [{ productId: prod.id, quantity: 5 }],
    paymentMethod: 'CREDIT',
    actor: linkedRetailerUserA
  });
  assert(validRetailerOrder.success && !!validRetailerOrder.order, 'Linked Retailer A can place order for own shop');

  const unlinkedSearch = dataService.searchGlobal('SO-', 'retailer', undefined);
  assert(
    !unlinkedSearch.some(r => r.category === 'ORDER' || r.category === 'INVOICE'),
    'Global search blocks orders/invoices when retailer has no retailerId'
  );
  const crossRetailerSearch = dataService.searchGlobal('Alpha', 'retailer', 'ret_b');
  assert(
    !crossRetailerSearch.some(r => r.category === 'ORDER' || r.category === 'INVOICE'),
    'Global search hides Retailer A orders/invoices from Retailer B'
  );
  const deliverySearch = dataService.searchGlobal('Alpha', 'delivery');
  assert(
    !deliverySearch.some(r => r.category === 'RETAILER' || r.category === 'SUPPLIER'),
    'Global search hides retailer/supplier financial summaries from delivery staff'
  );

  // 3. Order Status Transition & Role Enforcement
  console.log('\n--- 3. Order Status Transition & Role Enforcement ---');
  const order = validRetailerOrder.order!;

  const salesAccept = dataService.updateDeliveryStage(order.id, 'ACCEPTED', salesRep);
  assert(!salesAccept.success, 'Sales Officer cannot approve/accept orders');

  const deliveryAccept = dataService.updateDeliveryStage(order.id, 'ACCEPTED', delivery);
  assert(!deliveryAccept.success, 'Delivery Staff cannot accept orders');

  const deliveryCancel = dataService.updateDeliveryStage(order.id, 'CANCELLED', delivery);
  assert(!deliveryCancel.success, 'Delivery Staff cannot cancel orders');

  const salesCancel = dataService.updateDeliveryStage(order.id, 'CANCELLED', salesRep);
  assert(!salesCancel.success, 'Sales Officer cannot cancel orders');

  const retailerAccept = dataService.updateDeliveryStage(order.id, 'ACCEPTED', linkedRetailerUserA);
  assert(!retailerAccept.success, 'Retailer cannot advance their own order to ACCEPTED');

  const skipToDelivered = dataService.updateDeliveryStage(order.id, 'DELIVERED', ops);
  assert(!skipToDelivered.success, 'Operations cannot skip directly from ORDER_PLACED to DELIVERED');

  assert(dataService.updateDeliveryStage(order.id, 'ACCEPTED', ops).success, 'Operations can advance ORDER_PLACED -> ACCEPTED');
  assert(dataService.updateDeliveryStage(order.id, 'STOCK_ALLOCATED', ops).success, 'Operations can advance ACCEPTED -> STOCK_ALLOCATED');
  assert(dataService.updateDeliveryStage(order.id, 'PACKING_IN_PROGRESS', ops).success, 'Operations can advance STOCK_ALLOCATED -> PACKING_IN_PROGRESS');
  assert(dataService.updateDeliveryStage(order.id, 'READY_FOR_DISPATCH', ops).success, 'Operations can advance PACKING_IN_PROGRESS -> READY_FOR_DISPATCH');
  assert(dataService.updateDeliveryStage(order.id, 'DISPATCHED', ops).success, 'Operations can advance READY_FOR_DISPATCH -> DISPATCHED');

  const opsCancelAfterDispatch = dataService.updateDeliveryStage(order.id, 'CANCELLED', ops);
  assert(!opsCancelAfterDispatch.success, 'Order cannot be cancelled after DISPATCHED');

  const salesDeliver = dataService.updateDeliveryStage(order.id, 'DELIVERED', salesRep, 'Unauthorized', { signatureName: 'X' });
  assert(!salesDeliver.success, 'Sales Officer cannot mark DISPATCHED order as DELIVERED');

  assert(dataService.updateDeliveryStage(order.id, 'OUT_FOR_DELIVERY', delivery).success, 'Delivery Staff can advance DISPATCHED -> OUT_FOR_DELIVERY');
  assert(dataService.updateDeliveryStage(order.id, 'DELIVERED', delivery, 'Dropped off', { signatureName: 'Alpha Owner' }).success, 'Delivery Staff can mark OUT_FOR_DELIVERY -> DELIVERED');

  // Owning retailer CAN cancel their own ORDER_PLACED order
  const order2 = dataService.createSalesOrder({
    retailer: retA,
    items: [{ productId: prod.id, quantity: 2 }],
    paymentMethod: 'CREDIT',
    actor: linkedRetailerUserA
  }).order!;
  assert(dataService.updateDeliveryStage(order2.id, 'CANCELLED', linkedRetailerUserA).success, 'Owning retailer can cancel own ORDER_PLACED order');

  // 4. Financial & Master-Data RBAC
  console.log('\n--- 4. Financial & Master-Data RBAC ---');
  const salesVoucherAttempt = dataService.postJournalEntry({
    voucherType: 'JOURNAL_VOUCHER',
    date: '2026-04-10',
    narration: 'Unauthorized journal',
    lines: [
      { accountId: 'acc_cash_01', debit: 100, credit: 0 },
      { accountId: 'acc_sales_revenue', debit: 0, credit: 100 }
    ],
    actor: salesRep
  });
  assert(!salesVoucherAttempt.success, 'Sales Officer cannot post manual journal vouchers');

  const opsOpeningAttempt = dataService.setOpeningBalances(
    [{ accountId: 'acc_cash_01', debit: 1000, credit: 0 }, { accountId: 'acc_proprietor_capital', debit: 0, credit: 1000 }],
    '2026-04-01',
    '2026-27',
    ops
  );
  assert(!opsOpeningAttempt.success, 'Only Administrator can set opening balances');

  let expenseBlocked = false;
  try {
    dataService.recordPettyExpense({
      date: '2026-04-10',
      category: 'DELIVERY_FUEL',
      amount: 500,
      paidFromAccountId: 'acc_cash_petty',
      paidTo: 'Pump',
      description: 'Fuel',
      approvedBy: salesRep.name
    }, salesRep);
  } catch {
    expenseBlocked = true;
  }
  assert(expenseBlocked, 'Sales Officer cannot record petty expenses');

  let productSaveBlocked = false;
  try {
    dataService.saveProduct({ ...prod, sellingPriceWholesale: 1 }, salesRep);
  } catch {
    productSaveBlocked = true;
  }
  assert(productSaveBlocked, 'Sales Officer cannot tamper with product pricing/stock');

  const archiveBlocked = dataService.archiveProduct(prod.id, delivery);
  assert(!archiveBlocked.success, 'Delivery Staff cannot archive products');

  const salesCollection = dataService.recordCollectionReceipt({
    date: '2026-04-10',
    retailerId: retA.id,
    retailerShopName: retA.shopName,
    amount: 50,
    paymentMethod: 'CASH',
    referenceNumber: 'CASH-01',
    depositToAccountId: 'acc_cash_01',
    settledInvoices: [],
    collectedByUserId: salesRep.id,
    collectedByUserName: salesRep.name,
    isVerified: true
  }, salesRep);
  assert(salesCollection.isVerified === false, 'Sales Officer collection receipts are marked unverified until ops/admin review');

  // 5. Storage Quota Failure Handling
  console.log('\n--- 5. Storage Quota Failure Handling ---');
  memStorage.failNextBusinessWrite = true;
  let quotaThrown = false;
  try {
    dataService.saveProduct({ ...prod, name: 'Should Fail Quota' }, admin);
  } catch (err: any) {
    quotaThrown = String(err?.message || '').toLowerCase().includes('quota');
  } finally {
    memStorage.failNextBusinessWrite = false;
  }
  assert(quotaThrown, 'QuotaExceededError throws explicit error instead of failing silently');
  assert(
    String(dataService.getLastStorageError() || '').toLowerCase().includes('quota'),
    'dataService.getLastStorageError() records quota failure message'
  );

  // Verify audit logs captured denied actions
  const audits = dataService.getAuditLogs();
  assert(audits.some(a => a.action === 'DENIED_ORDER_IMPERSONATION' && a.outcome === 'DENIED'), 'Audit logs record DENIED_ORDER_IMPERSONATION');
  assert(audits.some(a => a.action === 'DENIED_STAGE_TRANSITION' && a.outcome === 'DENIED'), 'Audit logs record DENIED_STAGE_TRANSITION');

  // 6. Phase 1 UI & Post-Login Landing Regression Checks
  console.log('\n--- 6. Phase 1 UI & Post-Login Landing Regression Checks ---');
  const rootDir = process.cwd();
  const appSource = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  const headerSource = fs.readFileSync(path.join(rootDir, 'src/components/layout/Header.tsx'), 'utf8');
  const deliveryTrackerSource = fs.readFileSync(path.join(rootDir, 'src/components/operations/DeliveryTrackerView.tsx'), 'utf8');
  const retailerCatalogSource = fs.readFileSync(path.join(rootDir, 'src/components/ordering/RetailerCatalog.tsx'), 'utf8');

  assert(
    !deliveryTrackerSource.includes('$\\rightarrow$') && deliveryTrackerSource.includes('Placed → Approval → Packing → Van Dispatch → Delivered Dropoff.'),
    'DeliveryTrackerView renders clean Unicode arrows instead of raw LaTeX $\\rightarrow$'
  );
  assert(
    appSource.includes('<LoginView />') &&
      appSource.includes('wasAllowedRef') &&
      appSource.includes('isNowAllowed && !wasAllowedRef.current') &&
      appSource.includes('prevRoleRef.current !== activeRole'),
    'App.tsx syncs post-login default tab via wasAllowedRef and role changes instead of stale LoginView onSuccess closure'
  );
  assert(
    headerSource.includes('min-w-0 flex-1') && headerSource.includes('shrink-0') && headerSource.includes('w-28 sm:w-44 lg:w-64 xl:w-80'),
    'Header.tsx applies responsive truncation and shrink-0 right controls to prevent 768px/390px clipping'
  );
  assert(
    retailerCatalogSource.includes('md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4') &&
      retailerCatalogSource.includes('flex-wrap items-center justify-between gap-1.5') &&
      retailerCatalogSource.includes('min-w-[1.625rem] h-6 px-1'),
    'RetailerCatalog.tsx uses 2-col tablet grid and wrapping/compact stepper sizing so +10 never clips'
  );

  console.log('\n================================================================');
  console.log(`   P0 REGRESSION TEST RESULTS: ${passed} / ${total} TESTS PASSED`);
  console.log('================================================================\n');

  process.exit(passed === total ? 0 : 1);
}

runP0RegressionTests().catch(err => {
  console.error('Fatal error during P0 regression tests:', err);
  process.exit(1);
});
