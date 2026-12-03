import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

initializeApp();

const adminAuth = getAuth();
const db = getFirestore();

type UserRole = 'admin' | 'distributor' | 'sales_rep' | 'retailer' | 'delivery';

const ALLOWED_ROLES: UserRole[] = ['admin', 'distributor', 'sales_rep', 'retailer', 'delivery'];

interface CallerProfile {
  uid: string;
  name: string;
  role: UserRole;
  status: string;
  isActive: boolean;
  emailVerified: boolean;
  isMainAdmin: boolean;
  isDelegate: boolean;
}

async function requireApprover(uid: string | undefined): Promise<CallerProfile> {
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const [fbUser, snap] = await Promise.all([
    adminAuth.getUser(uid),
    db.collection('users').doc(uid).get()
  ]);

  if (!snap.exists) {
    throw new HttpsError('permission-denied', 'Caller profile does not exist.');
  }

  const data = snap.data()!;
  const verified = fbUser.emailVerified || data.emailVerified === true;
  if (!verified || data.status !== 'ACTIVE' || data.isActive !== true) {
    throw new HttpsError('permission-denied', 'Caller account is not verified and active.');
  }

  const isMainAdmin = data.role === 'admin' && data.isMainAdmin === true;
  const isDelegate = data.role === 'admin' && data.isDelegate === true;
  if (!isMainAdmin && !isDelegate) {
    throw new HttpsError('permission-denied', 'Only the Main Administrator or an authorized delegate can perform this action.');
  }

  return {
    uid,
    name: String(data.name || fbUser.displayName || 'Administrator'),
    role: data.role as UserRole,
    status: String(data.status),
    isActive: true,
    emailVerified: true,
    isMainAdmin,
    isDelegate
  };
}

async function appendAuditAndNotification(params: {
  actor: CallerProfile;
  action: string;
  targetUid: string;
  targetName: string;
  details: string;
  notifType: string;
  notifTitle: string;
  notifMessage: string;
  severity?: 'info' | 'warning' | 'success' | 'error';
}) {
  const now = new Date().toISOString();
  await Promise.all([
    db.collection('auditLogs').add({
      timestamp: now,
      userId: params.actor.uid,
      userName: params.actor.name,
      userRole: params.actor.role,
      action: params.action,
      module: 'AUTH',
      entityId: params.targetUid,
      entityName: params.targetName,
      details: params.details,
      outcome: 'SUCCESS'
    }),
    db.collection('notifications').add({
      type: params.notifType,
      title: params.notifTitle,
      message: params.notifMessage,
      timestamp: now,
      isRead: false,
      severity: params.severity || 'info',
      category: 'AUTH',
      targetRole: 'admin',
      linkToTab: 'users',
      relatedEntityId: params.targetUid
    })
  ]);
}

export const approveUserAccount = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  const { targetUserId, assignedRole } = (request.data || {}) as {
    targetUserId?: string;
    assignedRole?: UserRole;
  };

  if (!targetUserId || !assignedRole || !ALLOWED_ROLES.includes(assignedRole)) {
    throw new HttpsError('invalid-argument', 'Valid targetUserId and assignedRole are required.');
  }
  if (targetUserId === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot approve their own account.');
  }
  if (assignedRole === 'admin' && !actor.isMainAdmin) {
    throw new HttpsError('permission-denied', 'Only the Main Administrator can assign the Administrator role.');
  }

  const [targetFbUser, targetSnap] = await Promise.all([
    adminAuth.getUser(targetUserId),
    db.collection('users').doc(targetUserId).get()
  ]);

  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'Target user profile not found.');
  }
  if (!targetFbUser.emailVerified) {
    throw new HttpsError('failed-precondition', 'Email verification is required before administrator approval.');
  }

  const targetData = targetSnap.data()!;
  const now = new Date().toISOString();

  await db.collection('users').doc(targetUserId).update({
    role: assignedRole,
    status: 'ACTIVE',
    isActive: true,
    emailVerified: true,
    approvedBy: actor.uid,
    approvedAt: now,
    rejectedBy: null,
    rejectedAt: null,
    rejectionReason: null
  });

  await adminAuth.setCustomUserClaims(targetUserId, {
    role: assignedRole,
    status: 'ACTIVE',
    isMainAdmin: Boolean(targetData.isMainAdmin),
    isDelegate: Boolean(targetData.isDelegate)
  });

  await appendAuditAndNotification({
    actor,
    action: 'APPROVE_USER',
    targetUid: targetUserId,
    targetName: String(targetData.name || targetFbUser.email),
    details: `Approved account with role ${assignedRole.toUpperCase()}`,
    notifType: 'AUTH_USER_APPROVED',
    notifTitle: 'Account Approved',
    notifMessage: `${targetData.name} was approved as ${assignedRole.toUpperCase()} by ${actor.name}.`,
    severity: 'success'
  });

  return { success: true, message: `Approved account as ${assignedRole}.` };
});

export const rejectUserAccount = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  const { targetUserId, reason } = (request.data || {}) as {
    targetUserId?: string;
    reason?: string;
  };

  if (!targetUserId) {
    throw new HttpsError('invalid-argument', 'targetUserId is required.');
  }
  if (targetUserId === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot reject their own account.');
  }

  const targetSnap = await db.collection('users').doc(targetUserId).get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'Target user profile not found.');
  }
  const targetData = targetSnap.data()!;
  if (targetData.isMainAdmin === true) {
    throw new HttpsError('permission-denied', 'Cannot reject the Main Administrator account.');
  }

  const now = new Date().toISOString();
  const cleanReason = (reason || 'Registration declined by administrator').trim();

  await db.collection('users').doc(targetUserId).update({
    status: 'REJECTED',
    isActive: false,
    isDelegate: false,
    rejectedBy: actor.uid,
    rejectedAt: now,
    rejectionReason: cleanReason
  });

  await adminAuth.setCustomUserClaims(targetUserId, {
    role: targetData.role || 'retailer',
    status: 'REJECTED',
    isMainAdmin: false,
    isDelegate: false
  });

  await appendAuditAndNotification({
    actor,
    action: 'REJECT_USER',
    targetUid: targetUserId,
    targetName: String(targetData.name || targetUserId),
    details: `Rejected account: ${cleanReason}`,
    notifType: 'AUTH_USER_REJECTED',
    notifTitle: 'Account Registration Rejected',
    notifMessage: `${targetData.name}'s registration was rejected by ${actor.name}.`,
    severity: 'warning'
  });

  return { success: true, message: 'Account rejected.' };
});

export const suspendOrReactivateUser = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  const { targetUserId, suspend } = (request.data || {}) as {
    targetUserId?: string;
    suspend?: boolean;
  };

  if (!targetUserId || typeof suspend !== 'boolean') {
    throw new HttpsError('invalid-argument', 'targetUserId and suspend boolean are required.');
  }
  if (targetUserId === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot suspend their own account.');
  }

  const targetSnap = await db.collection('users').doc(targetUserId).get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'Target user profile not found.');
  }
  const targetData = targetSnap.data()!;
  if (targetData.isMainAdmin === true) {
    throw new HttpsError('permission-denied', 'Cannot suspend the Main Administrator account.');
  }

  const nextStatus = suspend ? 'SUSPENDED' : 'ACTIVE';
  await db.collection('users').doc(targetUserId).update({
    status: nextStatus,
    isActive: !suspend
  });

  await adminAuth.setCustomUserClaims(targetUserId, {
    role: targetData.role || 'retailer',
    status: nextStatus,
    isMainAdmin: false,
    isDelegate: Boolean(targetData.isDelegate)
  });

  await appendAuditAndNotification({
    actor,
    action: suspend ? 'SUSPEND_USER' : 'ACTIVATE_USER',
    targetUid: targetUserId,
    targetName: String(targetData.name || targetUserId),
    details: `Account status changed to ${nextStatus}`,
    notifType: suspend ? 'AUTH_USER_SUSPENDED' : 'AUTH_USER_ACTIVATED',
    notifTitle: suspend ? 'Account Suspended' : 'Account Reactivated',
    notifMessage: `${targetData.name} was ${suspend ? 'suspended' : 'reactivated'} by ${actor.name}.`,
    severity: suspend ? 'warning' : 'info'
  });

  return { success: true, message: `Account ${suspend ? 'suspended' : 'reactivated'}.` };
});

export const setDelegateStatus = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  if (!actor.isMainAdmin) {
    throw new HttpsError('permission-denied', 'Only the Main Administrator can appoint or revoke delegates.');
  }

  const { targetUserId, isDelegate } = (request.data || {}) as {
    targetUserId?: string;
    isDelegate?: boolean;
  };

  if (!targetUserId || typeof isDelegate !== 'boolean') {
    throw new HttpsError('invalid-argument', 'targetUserId and isDelegate boolean are required.');
  }

  const targetSnap = await db.collection('users').doc(targetUserId).get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'Target user profile not found.');
  }

  const targetData = targetSnap.data()!;
  if (targetData.isMainAdmin === true) {
    throw new HttpsError('permission-denied', 'Cannot modify delegate status on the Main Administrator.');
  }
  if (isDelegate && (targetData.status !== 'ACTIVE' || targetData.isActive !== true || targetData.emailVerified !== true)) {
    throw new HttpsError('failed-precondition', 'Only verified active accounts can be appointed as delegates.');
  }

  const nextRole: UserRole = isDelegate ? 'admin' : (targetData.role === 'admin' ? 'distributor' : targetData.role);
  const now = new Date().toISOString();

  await db.collection('users').doc(targetUserId).update({
    role: nextRole,
    isDelegate,
    delegatedBy: isDelegate ? actor.uid : null,
    delegatedAt: isDelegate ? now : null
  });

  await adminAuth.setCustomUserClaims(targetUserId, {
    role: nextRole,
    status: targetData.status,
    isMainAdmin: false,
    isDelegate
  });

  await appendAuditAndNotification({
    actor,
    action: isDelegate ? 'GRANT_DELEGATE' : 'REVOKE_DELEGATE',
    targetUid: targetUserId,
    targetName: String(targetData.name || targetUserId),
    details: isDelegate ? 'Appointed as Authorized Delegate' : 'Revoked Authorized Delegate privileges',
    notifType: isDelegate ? 'AUTH_DELEGATE_GRANTED' : 'AUTH_DELEGATE_REVOKED',
    notifTitle: isDelegate ? 'Authorized Delegate Appointed' : 'Delegate Access Revoked',
    notifMessage: `${targetData.name} ${isDelegate ? 'appointed as delegate' : 'had delegate privileges revoked'} by Main Admin ${actor.name}.`,
    severity: 'warning'
  });

  return { success: true, message: isDelegate ? 'Delegate appointed.' : 'Delegate revoked.' };
});

export const assignUserRole = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  const { targetUserId, newRole } = (request.data || {}) as {
    targetUserId?: string;
    newRole?: UserRole;
  };

  if (!targetUserId || !newRole || !ALLOWED_ROLES.includes(newRole)) {
    throw new HttpsError('invalid-argument', 'Valid targetUserId and newRole are required.');
  }
  if (targetUserId === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot modify their own role.');
  }

  const targetSnap = await db.collection('users').doc(targetUserId).get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'Target user profile not found.');
  }
  const targetData = targetSnap.data()!;
  if (targetData.isMainAdmin === true) {
    throw new HttpsError('permission-denied', 'Cannot modify the Main Administrator role.');
  }
  if (newRole === 'admin' && !actor.isMainAdmin) {
    throw new HttpsError('permission-denied', 'Only the Main Administrator can assign the Administrator role.');
  }

  await db.collection('users').doc(targetUserId).update({ role: newRole });
  await adminAuth.setCustomUserClaims(targetUserId, {
    role: newRole,
    status: targetData.status,
    isMainAdmin: false,
    isDelegate: Boolean(targetData.isDelegate)
  });

  await appendAuditAndNotification({
    actor,
    action: 'CHANGE_ROLE',
    targetUid: targetUserId,
    targetName: String(targetData.name || targetUserId),
    details: `Role changed from ${targetData.role} to ${newRole}`,
    notifType: 'AUTH_ROLE_CHANGED',
    notifTitle: 'Role Assignment Modified',
    notifMessage: `${targetData.name}'s role changed to ${newRole.toUpperCase()} by ${actor.name}.`,
    severity: 'warning'
  });

  return { success: true, message: `Role updated to ${newRole}.` };
});

export const deleteUserAccount = onCall(async request => {
  const actor = await requireApprover(request.auth?.uid);
  const { targetUserId } = (request.data || {}) as {
    targetUserId?: string;
  };

  if (!targetUserId) {
    throw new HttpsError('invalid-argument', 'targetUserId is required.');
  }
  if (targetUserId === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot delete their own account.');
  }

  const targetSnap = await db.collection('users').doc(targetUserId).get();
  const targetData = targetSnap.exists ? targetSnap.data()! : null;

  if (targetData?.isMainAdmin === true) {
    throw new HttpsError('permission-denied', 'Cannot delete the Main Administrator account.');
  }
  if (!actor.isMainAdmin && (targetData?.role === 'admin' || targetData?.isDelegate === true)) {
    throw new HttpsError('permission-denied', 'Only the Main Administrator can delete administrator or delegate accounts.');
  }

  try {
    await adminAuth.revokeRefreshTokens(targetUserId);
  } catch (err: any) {
    if (err?.code !== 'auth/user-not-found') {
      // Best-effort token revocation before deletion
    }
  }

  try {
    await adminAuth.deleteUser(targetUserId);
  } catch (err: any) {
    if (err?.code !== 'auth/user-not-found') {
      throw new HttpsError('internal', err?.message || 'Failed to delete Firebase Authentication user.');
    }
  }

  // Safely clear active staff assignments on retailers without touching historical orders, invoices, or ledgers
  const assignedRetailers = await db.collection('retailers').where('assignedSalesRepId', '==', targetUserId).get();
  if (!assignedRetailers.empty) {
    const batch = db.batch();
    assignedRetailers.docs.forEach(retDoc => {
      batch.update(retDoc.ref, {
        assignedSalesRepId: null,
        assignedSalesRepName: null
      });
    });
    await batch.commit();
  }

  if (targetSnap.exists) {
    await db.collection('users').doc(targetUserId).delete();
  }

  const targetName = String(targetData?.name || targetData?.email || targetUserId);
  await appendAuditAndNotification({
    actor,
    action: 'DELETE_USER',
    targetUid: targetUserId,
    targetName,
    details: `Deleted Firebase Auth account and Firestore profile for ${targetName} (${targetData?.email || targetUserId})`,
    notifType: 'AUTH_USER_DELETED',
    notifTitle: 'User Account Deleted',
    notifMessage: `${targetName} was permanently deleted by ${actor.name}.`,
    severity: 'warning'
  });

  return { success: true, message: `Deleted account ${targetName} from Firebase Authentication and Firestore.` };
});
