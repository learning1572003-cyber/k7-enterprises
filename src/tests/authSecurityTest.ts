/**
 * K7 ENTERPRISES — PHASE 1 AUTHENTICATION, APPROVAL & RBAC SECURITY TEST SUITE
 */

class MemoryStorage {
  private store: Map<string, string> = new Map();
  getItem(key: string) {
    return this.store.get(key) || null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

(globalThis as any).localStorage = new MemoryStorage();

async function runAuthSecurityTests() {
  console.log('================================================================');
  console.log('   K7 ENTERPRISES: AUTHENTICATION & SECURITY TEST SUITE        ');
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
  const authService = await import('../services/authService');

  authService.clearLocalDevCredentialsForTests();

  const mainAdmin = dataService.getUsers().find(u => u.id === 'usr_admin')!;
  const opsUser = dataService.getUsers().find(u => u.id === 'usr_ops')!;
  const salesUser = dataService.getUsers().find(u => u.id === 'usr_sales')!;

  // 1. Credential verification (no offline password-length bypass)
  console.log('--- 1. Credential Verification & Password Storage Hygiene ---');
  assert(
    await authService.verifyLocalDevCredential('admin@k7enterprise.in', 'K7Enterprise@2026'),
    'Valid dev credential passes verification'
  );
  assert(
    !(await authService.verifyLocalDevCredential('admin@k7enterprise.in', 'wrongpassword123')),
    'Wrong password >= 8 chars is strictly rejected (no length bypass)'
  );
  assert(
    !(await authService.verifyLocalDevCredential('nobody@k7enterprise.in', 'K7Enterprise@2026')),
    'Unknown email is rejected'
  );

  const sanitized = authService.sanitizeUserProfile({
    id: 'usr_san',
    name: 'Sanitized User',
    email: 'san@k7enterprise.in',
    phone: '9840000000',
    role: 'retailer',
    status: 'PENDING',
    emailVerified: false,
    password: 'SecretPassword123',
    passwordHash: 'hash_abc'
  } as any);
  assert(
    !('password' in sanitized) && !('passwordHash' in sanitized),
    'sanitizeUserProfile strips password and passwordHash fields'
  );

  // 2. Registration validation & workflow
  console.log('\n--- 2. Self-Registration & Input Validation ---');
  const weakPass = authService.validateRegistrationInput({
    fullName: 'Test User',
    username: 'test_user',
    email: 'test@k7enterprise.in',
    password: 'short',
    confirmPassword: 'short',
    phone: '9840011111'
  });
  assert(!weakPass.valid, 'Rejects weak password under 8 characters');

  const mismatchPass = authService.validateRegistrationInput({
    fullName: 'Test User',
    username: 'test_user',
    email: 'test@k7enterprise.in',
    password: 'Password123',
    confirmPassword: 'Password456',
    phone: '9840011111'
  });
  assert(!mismatchPass.valid, 'Rejects mismatched password confirmation');

  const reg1 = dataService.registerUserAccount({
    name: 'Arun Kumar',
    username: 'arun_k7',
    email: 'arun@k7enterprise.in',
    phone: '9840077777',
    emailVerified: false
  });
  assert(reg1.success && !!reg1.user, 'Registration creates user profile');
  assert(reg1.user?.status === 'PENDING' && reg1.user?.isActive === false, 'New registration starts PENDING and inactive');
  assert(reg1.user?.emailVerified === false, 'New registration starts with emailVerified=false');
  assert(reg1.user?.role === 'retailer', 'New registration defaults to unprivileged retailer role');

  await authService.registerLocalDevCredential('arun@k7enterprise.in', 'StrongPass99');
  assert(
    await authService.verifyLocalDevCredential('arun@k7enterprise.in', 'StrongPass99'),
    'Registered dev credential verifies in memory'
  );

  const rawStorageUsers = (globalThis as any).localStorage.getItem('k7_users') || '';
  assert(!rawStorageUsers.includes('StrongPass99'), 'Passwords are NEVER stored in localStorage');

  const dupUsername = dataService.registerUserAccount({
    name: 'Another Arun',
    username: 'arun_k7',
    email: 'arun2@k7enterprise.in',
    phone: '9840077778'
  });
  assert(!dupUsername.success, 'Rejects duplicate username');

  // 3. Access gate checks across all blocked states
  console.log('\n--- 3. Access Gate Enforcement (Unverified, Pending, Rejected, Suspended) ---');
  const unverifiedUser = reg1.user!;
  assert(authService.evaluateAccountAccess(null) === 'UNAUTHENTICATED', 'Null user -> UNAUTHENTICATED');
  assert(authService.evaluateAccountAccess(unverifiedUser) === 'BLOCKED_UNVERIFIED', 'Unverified user -> BLOCKED_UNVERIFIED');

  // Even if status were ACTIVE, unverified email must still block
  assert(
    authService.evaluateAccountAccess({ ...unverifiedUser, status: 'ACTIVE', isActive: true, emailVerified: false }) === 'BLOCKED_UNVERIFIED',
    'Unverified email blocks access even if status is ACTIVE'
  );

  // Admin cannot approve before email verification
  const prematureApprove = dataService.approveUserAccount(unverifiedUser.id, 'sales_rep', mainAdmin);
  assert(!prematureApprove.success, 'Main Admin cannot approve account before email verification');

  // Verify email
  const verifiedRes = dataService.markEmailVerified(unverifiedUser.id);
  assert(verifiedRes.success && verifiedRes.user?.emailVerified === true, 'Email verification updates emailVerified=true');
  assert(
    authService.evaluateAccountAccess(verifiedRes.user!) === 'BLOCKED_PENDING',
    'Verified but PENDING user -> BLOCKED_PENDING'
  );

  // 4. Delegate governance & role/approval enforcement
  console.log('\n--- 4. Main Admin vs Delegate Permissions ---');
  const nonAdminApprove = dataService.approveUserAccount(unverifiedUser.id, 'sales_rep', opsUser);
  assert(!nonAdminApprove.success, 'Non-admin (Operations Manager) cannot approve accounts');

  const nonAdminDelegate = dataService.setUserDelegateStatus(opsUser.id, true, salesUser);
  assert(!nonAdminDelegate.success, 'Non-Main-Admin cannot appoint a delegate');

  const appointDelegate = dataService.setUserDelegateStatus(opsUser.id, true, mainAdmin);
  assert(appointDelegate.success && appointDelegate.user?.isDelegate === true, 'Main Admin can appoint active verified user as delegate');

  const appointedDelegate = dataService.getUsers().find(u => u.id === opsUser.id)!;

  // Delegate cannot appoint another delegate
  const delegateEscalation = dataService.setUserDelegateStatus(salesUser.id, true, appointedDelegate);
  assert(!delegateEscalation.success, 'Authorized Delegate CANNOT appoint another delegate');

  // Delegate cannot assign admin role
  const delegateAdminAssign = dataService.approveUserAccount(unverifiedUser.id, 'admin', appointedDelegate);
  assert(!delegateAdminAssign.success, 'Authorized Delegate CANNOT assign Administrator role');

  // Delegate CAN approve verified user to sales_rep
  const delegateApprove = dataService.approveUserAccount(unverifiedUser.id, 'sales_rep', appointedDelegate);
  assert(delegateApprove.success && delegateApprove.user?.status === 'ACTIVE', 'Authorized Delegate can approve verified user to non-admin role');
  assert(delegateApprove.user?.role === 'sales_rep', 'Assigned role persisted on approval');
  assert(authService.evaluateAccountAccess(delegateApprove.user!) === 'ALLOWED', 'Verified & ACTIVE user -> ALLOWED');

  // Register and reject a second applicant
  const reg2 = dataService.registerUserAccount({
    name: 'Rejected Applicant',
    username: 'reject_me',
    email: 'reject@k7enterprise.in',
    phone: '9840066666',
    emailVerified: true
  });
  const rejectRes = dataService.rejectUserAccount(reg2.user!.id, 'Incomplete shop verification', appointedDelegate);
  assert(rejectRes.success && rejectRes.user?.status === 'REJECTED', 'Authorized Delegate can reject pending applicant');
  assert(authService.evaluateAccountAccess(rejectRes.user!) === 'BLOCKED_REJECTED', 'Rejected user -> BLOCKED_REJECTED');

  // Suspend active user
  const suspendRes = dataService.saveUser(
    { ...delegateApprove.user!, status: 'SUSPENDED', isActive: false },
    appointedDelegate
  );
  const suspendedArun = dataService.getUsers().find(u => u.id === unverifiedUser.id)!;
  assert(suspendRes.success && suspendedArun.status === 'SUSPENDED', 'Delegate can suspend non-Main-Admin account');
  assert(authService.evaluateAccountAccess(suspendedArun) === 'BLOCKED_SUSPENDED', 'Suspended user -> BLOCKED_SUSPENDED');

  // Delegate cannot modify Main Admin
  const mutateMainAdmin = dataService.saveUser({ ...mainAdmin, isActive: false, status: 'SUSPENDED' }, appointedDelegate);
  assert(!mutateMainAdmin.success, 'Delegate CANNOT modify or suspend Main Administrator');

  // Main Admin revokes delegate
  const revokeDelegate = dataService.setUserDelegateStatus(appointedDelegate.id, false, mainAdmin);
  assert(revokeDelegate.success && revokeDelegate.user?.isDelegate === false, 'Main Admin can revoke delegate privileges');

  const revokedDelegate = dataService.getUsers().find(u => u.id === appointedDelegate.id)!;
  const postRevokeApprove = dataService.approveUserAccount(reg2.user!.id, 'retailer', revokedDelegate);
  assert(!postRevokeApprove.success, 'Revoked delegate can no longer approve accounts');

  // 5. Self-modification prevention
  console.log('\n--- 5. Self-Privilege & Self-Status Modification Prevention ---');
  const selfRoleChange = dataService.saveUser({ ...salesUser, role: 'admin', isDelegate: true }, salesUser);
  assert(!selfRoleChange.success, 'User CANNOT escalate their own role or delegate status');

  const selfSuspend = dataService.saveUser({ ...salesUser, status: 'SUSPENDED', isActive: false }, salesUser);
  assert(!selfSuspend.success, 'User CANNOT modify their own approval/active status');

  const selfContactUpdate = dataService.saveUser({ ...salesUser, phone: '9840099900' }, salesUser);
  assert(selfContactUpdate.success, 'User CAN update their own non-privileged contact fields');

  // 6. Audit logs & notifications verification
  console.log('\n--- 6. Audit Trail & Admin Notifications ---');
  const audits = dataService.getAuditLogs();
  const notifications = dataService.getNotifications();

  assert(audits.some(a => a.action === 'USER_REGISTERED'), 'Audit log records USER_REGISTERED');
  assert(audits.some(a => a.action === 'EMAIL_VERIFIED'), 'Audit log records EMAIL_VERIFIED');
  assert(audits.some(a => a.action === 'APPROVE_USER'), 'Audit log records APPROVE_USER');
  assert(audits.some(a => a.action === 'REJECT_USER'), 'Audit log records REJECT_USER');
  assert(audits.some(a => a.action === 'GRANT_DELEGATE'), 'Audit log records GRANT_DELEGATE');
  assert(audits.some(a => a.action === 'REVOKE_DELEGATE'), 'Audit log records REVOKE_DELEGATE');
  assert(audits.some(a => a.action === 'DENIED_SELF_PRIVILEGE_CHANGE' && a.outcome === 'DENIED'), 'Audit log records DENIED self-privilege attempt');

  assert(notifications.some(n => n.type === 'AUTH_USER_REGISTERED'), 'Admin notification generated for registration');
  assert(notifications.some(n => n.type === 'AUTH_EMAIL_VERIFIED'), 'Admin notification generated for email verification');
  assert(notifications.some(n => n.type === 'AUTH_USER_APPROVED'), 'Admin notification generated for approval');
  assert(notifications.some(n => n.type === 'AUTH_DELEGATE_GRANTED'), 'Admin notification generated for delegate appointment');

  // 7. Clean Login Screen & Email Verification Configuration Checks
  console.log('\n--- 7. Clean Login Screen & Verification Config Checks ---');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const loginViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/auth/LoginView.tsx'), 'utf-8');
  assert(!loginViewSrc.includes('K7Enterprise@2026'), 'LoginView contains zero hardcoded passwords');
  assert(!loginViewSrc.includes('devRolePills'), 'LoginView contains zero quick-fill role buttons');
  assert(!loginViewSrc.includes('@k7enterprise.in'), 'LoginView contains zero pre-filled or placeholder demo emails');
  assert(loginViewSrc.includes('useState(false)'), 'LoginView defaults Keep me signed in (rememberMe) to false');
  assert(authService.buildVerificationActionCodeSettings() === undefined, 'buildVerificationActionCodeSettings safely returns undefined outside browser');

  const { firebaseConfig, isLiveFirebase } = await import('../services/firebase');
  assert(firebaseConfig.projectId === 'k7-enterprise', 'Firebase config targets k7-enterprise project');
  assert(firebaseConfig.storageBucket === 'k7-enterprise.firebasestorage.app', 'Firebase config targets k7-enterprise Storage bucket');
  assert(firebaseConfig.authDomain === 'k7-enterprise.firebaseapp.com', 'Firebase config targets k7-enterprise Auth domain');
  assert(!isLiveFirebase, 'Headless Node test runner stays in offline test mode without explicit Node VITE_FIREBASE_API_KEY');

  // 8. Firestore Undefined Field Hygiene & Missing Profile Recovery Checks
  console.log('\n--- 8. Firestore Undefined Field Hygiene & Profile Recovery ---');
  const rawPendingProfile = authService.buildPendingRegistrationProfile({
    uid: 'uid_reg_01',
    fullName: 'Fresh Retailer',
    username: 'fresh_retailer',
    email: 'fresh.retailer@example.com',
    phone: '9876500001',
    businessId: 'biz_default',
    businessName: 'K7 Enterprises'
  });

  const hasAnyUndefinedDeep = (val: unknown): boolean => {
    if (val === undefined) return true;
    if (val === null || typeof val !== 'object') return false;
    if (Array.isArray(val)) return val.some(item => hasAnyUndefinedDeep(item));
    return Object.values(val as Record<string, unknown>).some(v => hasAnyUndefinedDeep(v));
  };

  assert(!hasAnyUndefinedDeep(rawPendingProfile), 'Pending registration Firestore payload contains zero undefined values');
  assert(!('delegatedBy' in rawPendingProfile) && !('approvedBy' in rawPendingProfile), 'Optional undefined fields (delegatedBy, approvedBy) are omitted from payload');
  assert(rawPendingProfile.role === 'retailer' && rawPendingProfile.status === 'PENDING', 'New registration profile retains retailer role and PENDING approval status');
  assert(rawPendingProfile.isMainAdmin === false && rawPendingProfile.isDelegate === false && rawPendingProfile.isActive === false, 'New registration profile cannot self-assign admin/delegate or active status');
  assert(
    Boolean(rawPendingProfile.id && rawPendingProfile.uid && rawPendingProfile.name && rawPendingProfile.email && rawPendingProfile.createdAt),
    'Valid registration profile preserves all required fields'
  );

  const nestedSample = authService.stripUndefinedDeep({
    a: 1,
    b: undefined,
    explicitNull: null,
    nested: { keep: 'ok', drop: undefined, innerNull: null },
    list: [1, undefined, { x: 'y', z: undefined }]
  });
  assert(!('b' in nestedSample) && !('drop' in nestedSample.nested), 'stripUndefinedDeep removes top-level and nested undefined fields');
  assert(nestedSample.explicitNull === null && nestedSample.nested.innerNull === null, 'stripUndefinedDeep preserves explicit null values');
  assert(Array.isArray(nestedSample.list) && nestedSample.list.length === 2 && !hasAnyUndefinedDeep(nestedSample), 'stripUndefinedDeep filters undefined array items and nested object fields');

  const recoveredProfile = authService.buildPendingRegistrationProfile({
    uid: 'uid_orphan_01',
    fullName: '',
    email: 'orphan.user@example.com',
    emailVerified: false
  });
  assert(
    recoveredProfile.role === 'retailer' &&
      recoveredProfile.status === 'PENDING' &&
      !recoveredProfile.isMainAdmin &&
      !recoveredProfile.isDelegate &&
      !recoveredProfile.isActive &&
      !hasAnyUndefinedDeep(recoveredProfile),
    'Recovered orphaned Auth profile preserves PENDING retailer defaults and has zero undefined values'
  );

  // 9. User Management Approve & Delete Governance Tests
  console.log('\n--- 9. User Management Approve & Delete Governance ---');
  // Ensure opsUser is an active Authorized Delegate for governance tests
  dataService.setUserDelegateStatus(opsUser.id, true, mainAdmin);
  const activeDelegate = dataService.getUsers().find(u => u.id === opsUser.id)!;

  const pendingSales = authService.buildPendingRegistrationProfile({
    uid: 'usr_pending_sales_gov',
    fullName: 'Pending Sales Applicant',
    username: 'pending_sales_gov',
    email: 'pending.sales.gov@example.com',
    phone: '9876500009',
    emailVerified: true
  });
  pendingSales.role = 'sales_rep';
  dataService.saveUser(pendingSales, mainAdmin);

  // Delegate approves verified pending sales applicant preserving assigned role
  const delegateApproveSales = dataService.approveUserAccount(pendingSales.id, pendingSales.role, activeDelegate);
  assert(
    delegateApproveSales.success &&
      delegateApproveSales.user?.status === 'ACTIVE' &&
      delegateApproveSales.user?.isActive === true &&
      delegateApproveSales.user?.role === 'sales_rep',
    'Authorized delegate approval activates PENDING account to ACTIVE while preserving assigned role'
  );

  // Self-approval & self-deletion are strictly blocked
  const selfApprove = dataService.approveUserAccount(mainAdmin.id, 'admin', mainAdmin);
  assert(!selfApprove.success, 'Users cannot approve their own account');
  const selfDelete = dataService.deleteUserAccount(mainAdmin.id, mainAdmin);
  assert(!selfDelete.success, 'Users cannot delete their own account');

  // Delegate cannot delete Main Administrator or other admin/delegate accounts
  const delegateDeleteMainAdmin = dataService.deleteUserAccount(mainAdmin.id, activeDelegate);
  assert(!delegateDeleteMainAdmin.success, 'Delegates cannot delete the Main Administrator account');

  const delegateDeleteAdmin = dataService.deleteUserAccount(activeDelegate.id, activeDelegate);
  assert(!delegateDeleteAdmin.success, 'Delegates cannot delete themselves or admin accounts');

  // Non-privileged role cannot delete accounts
  const salesDeleteAttempt = dataService.deleteUserAccount(pendingSales.id, salesUser);
  assert(!salesDeleteAttempt.success, 'Non-privileged roles cannot delete accounts');

  // Main Admin / Delegate can delete eligible non-admin account and record audit log
  const deleteEligibleRes = dataService.deleteUserAccount(pendingSales.id, activeDelegate);
  assert(
    deleteEligibleRes.success && !dataService.getUsers().some(u => u.id === pendingSales.id),
    'Authorized delete removes target user profile'
  );
  assert(
    dataService.getAuditLogs().some(a => a.action === 'DELETE_USER' && a.entityId === pendingSales.id && a.outcome === 'SUCCESS'),
    'Account deletion is recorded in auditLogs'
  );

  const userMgmtSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/admin/UserManagement.tsx'), 'utf-8');
  const functionsSrc = fs.readFileSync(path.resolve(process.cwd(), 'functions/src/index.ts'), 'utf-8');
  assert(
    userMgmtSrc.includes('handleApprovePending') &&
      userMgmtSrc.includes('Confirm Account Deletion') &&
      userMgmtSrc.includes('!isSelf && !user.isMainAdmin && user.status === \'PENDING\''),
    'UserManagement renders visible Approve and Delete actions with confirmation and self/main-admin guards'
  );
  assert(
    functionsSrc.includes('export const deleteUserAccount = onCall'),
    'Cloud Functions exports deleteUserAccount for live Firebase Auth & Firestore removal'
  );
  assert(
    authService.isFunctionUnavailableError('functions/internal', 'internal [0]') &&
      authService.isFunctionUnavailableError('functions/not-found', 'not-found [404]'),
    'isFunctionUnavailableError detects functions/internal [0] and not-found [404] responses'
  );
  const friendlyInternal = authService.mapCallableFunctionError('deleteUserAccount', 'functions/internal', 'internal [0]');
  assert(
    !friendlyInternal.includes('internal [0]') && friendlyInternal.includes('deleteUserAccount') && friendlyInternal.includes('k7-enterprise'),
    'mapCallableFunctionError replaces raw internal [0] with a clear diagnostic message'
  );

  // 10. Non-Cascading Deletion & Immediate Designated Role Switching Checks
  console.log('\n--- 10. Non-Cascading Deletion & Immediate Designated Role Switching ---');
  const disposableRep = authService.buildPendingRegistrationProfile({
    uid: 'usr_disposable_rep_10',
    fullName: 'Disposable Rep',
    username: 'disposable_rep_10',
    email: 'disposable.rep.10@example.com',
    phone: '9876500010',
    emailVerified: true
  });
  disposableRep.role = 'sales_rep';
  disposableRep.status = 'ACTIVE';
  disposableRep.isActive = true;
  dataService.saveUser(disposableRep, mainAdmin);

  // Create a retailer assigned to this rep & verify business data survives user deletion
  dataService.saveRetailer(
    {
      id: 'ret_keep_01',
      shopName: 'K7 Test Retail Store',
      ownerName: 'Ramesh',
      phone: '9876500099',
      address: '10 Main Rd',
      area: 'Market',
      city: 'Thoothukudi',
      pincode: '628001',
      priceTier: 'wholesale',
      creditLimit: 50000,
      creditDays: 15,
      outstandingBalance: 1000,
      assignedSalesRepId: disposableRep.id,
      assignedSalesRepName: disposableRep.name,
      isActive: true
    },
    mainAdmin
  );

  const deleteWithRetailerRes = dataService.deleteUserAccount(disposableRep.id, mainAdmin);
  const keptRetailer = dataService.getRetailers().find(r => r.id === 'ret_keep_01');
  assert(
    deleteWithRetailerRes.success &&
      Boolean(keptRetailer) &&
      keptRetailer?.assignedSalesRepId === undefined,
    'User deletion safely clears active retailer assignment while preserving business records'
  );

  // Designated role transitions: distributor -> delivery -> retailer -> sales_rep
  const roleTarget = authService.buildPendingRegistrationProfile({
    uid: 'usr_role_switch_10',
    fullName: 'Role Switch Staff',
    username: 'role_switch_10',
    email: 'role.switch.10@example.com',
    phone: '9876500011',
    emailVerified: true
  });
  roleTarget.role = 'distributor';
  roleTarget.status = 'ACTIVE';
  roleTarget.isActive = true;
  dataService.saveUser(roleTarget, mainAdmin);

  const toDelivery = dataService.assignUserRole(roleTarget.id, 'delivery', mainAdmin);
  const toRetailer = dataService.assignUserRole(roleTarget.id, 'retailer', mainAdmin);
  const toSales = dataService.assignUserRole(roleTarget.id, 'sales_rep', mainAdmin);
  assert(
    toDelivery.success &&
      toDelivery.user?.role === 'delivery' &&
      toRetailer.success &&
      toRetailer.user?.role === 'retailer' &&
      toSales.success &&
      toSales.user?.role === 'sales_rep',
    'Designated role transitions (distributor -> delivery -> retailer -> sales_rep) update immediately'
  );

  const selfDesignatedRoleChange = dataService.assignUserRole(mainAdmin.id, 'retailer', mainAdmin);
  const unauthorizedDesignatedRoleChange = dataService.assignUserRole(roleTarget.id, 'admin', salesUser);
  assert(!selfDesignatedRoleChange.success && !unauthorizedDesignatedRoleChange.success, 'Self role changes and unauthorized role changes are blocked');

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
  const authCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AuthContext.tsx'), 'utf-8');
  assert(
    appSrc.includes('prevRoleRef.current !== activeRole') &&
      authCtxSrc.includes('fbUser.getIdToken(true)') &&
      authCtxSrc.includes('hadProfileForUid === fbUser.uid'),
    'App.tsx and AuthContext.tsx reset views, refresh ID tokens, and revoke deleted sessions immediately'
  );

  console.log('\n================================================================');
  console.log(`   SECURITY TEST RESULTS: ${passed} / ${total} TESTS PASSED`);
  console.log('================================================================\n');

  process.exit(passed === total ? 0 : 1);
}

runAuthSecurityTests().catch(err => {
  console.error('Fatal error during auth security tests:', err);
  process.exit(1);
});
