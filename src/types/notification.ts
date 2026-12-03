export type NotificationType =
  | 'ORDER_NEW'
  | 'ORDER_STATUS_CHANGED'
  | 'ORDER_APPROVAL_REQUIRED'
  | 'PAYMENT_RECEIVED'
  | 'LOW_STOCK_ALERT'
  | 'NEAR_EXPIRY_ALERT'
  | 'CREDIT_LIMIT_EXCEEDED'
  | 'RECONCILIATION_PENDING'
  | 'SYSTEM_ALERT'
  | 'AUTH_LOGIN'
  | 'AUTH_USER_REGISTERED'
  | 'AUTH_EMAIL_VERIFIED'
  | 'AUTH_USER_APPROVED'
  | 'AUTH_USER_REJECTED'
  | 'AUTH_USER_CREATED'
  | 'AUTH_ROLE_CHANGED'
  | 'AUTH_USER_SUSPENDED'
  | 'AUTH_USER_ACTIVATED'
  | 'AUTH_DELEGATE_GRANTED'
  | 'AUTH_DELEGATE_REVOKED'
  | 'AUTH_USER_DELETED'
  | 'PURCHASE_PO_CREATED'
  | 'PURCHASE_GRN_POSTED'
  | 'SUPPLIER_PAYMENT_RECORDED'
  | 'EXPENSE_RECORDED'
  | 'VOUCHER_POSTED'
  | 'BANK_STATEMENT_IMPORTED'
  | 'DELIVERY_DISPATCHED'
  | 'DELIVERY_COMPLETED'
  | 'DELIVERY_FAILED';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  severity?: 'info' | 'warning' | 'success' | 'error';
  category?: 'ORDERS' | 'INVENTORY' | 'FINANCE' | 'AUTH' | 'SYSTEM';
  targetRole?: string;
  targetUserId?: string;
  linkToTab?: string;
  relatedEntityId?: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  module: 'CATALOGUE' | 'ORDERS' | 'INVENTORY' | 'PURCHASE' | 'ACCOUNTING' | 'USERS' | 'BANK_REC' | 'CREDIT' | 'BUSINESS' | 'AUTH';
  entityId: string;
  entityName: string;
  details: string;
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  ipAddress?: string;
}
