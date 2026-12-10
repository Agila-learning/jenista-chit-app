export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'BRANCH_MANAGER'
  | 'STAFF'
  | 'COLLECTION_AGENT'
  | 'ACCOUNTANT'
  | 'CUSTOMER';

export interface AuthUser {
  id: string;
  name: string;
  role: UserRole;
  email?: string;
  phone?: string;
  mobile?: string;
  permissions: string[];
  branchId?: string;
  branch?: string;
  status?: string;
}

export interface ChitPlan {
  id: string;
  title: string;
  type: 'REGULAR' | 'FIXED' | 'AUCTION';
  categories: { id: number; value: number }[];
}

export interface CustomerChit {
  id?: string;
  chitId?: string;
  groupId: string;
  groupName: string;
  chitValue: number;
  duration: number;
  months?: number;
  ticketNumber: string;
  scheme: 'Regular' | 'Fixed' | 'Auction';
  monthlyInstallment?: number;
  totalPaid?: number;
  pendingDue?: number;
  paymentStatus?: string;
  joiningDate?: string;
  firstDueDate?: string;
  dueDate?: string;
  isWithdrawn?: boolean;
  disbursedMonth?: number;
  withdrawnAt?: string;
  withdrawnAmount?: number;
  postDrawInterestPct?: number;
}

export interface Customer {
  id: string;
  mongoId?: string;
  customerCode?: string;
  name: string;
  fullName?: string;
  phone?: string;
  mobile?: string;
  email?: string;
  aadhar?: string;
  pan?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  dob?: string;
  gender?: string;
  branch?: string;
  agent?: string;
  referredBy?: string;
  pending: number;
  totalPaid: number;
  activeChits?: number;
  scheme?: string;
  interestedPlan?: string;
  chits: CustomerChit[];
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED' | 'INACTIVE' | 'DEACTIVATED';
  photoUrl?: string;
  aadharUrl?: string;
  panUrl?: string;
}

export interface ChitGroup {
  id: string;
  code?: string;
  name: string;
  type: string;
  value: number;
  duration: number;
  currentMonth: number;
  members: number;
  filled: number;
  status: string;
  startDate?: string;
  firstDueDate?: string;
}

export interface LedgerTransaction {
  id: string;
  date: string;
  type: 'CREDIT' | 'DEBIT';
  category: 'INSTALLMENT' | 'DISBURSAL' | 'EXPENSE' | 'COMMISSION';
  amount: number;
  reference: string;
  description: string;
  collectedBy: string;
  paymentMode: string;
  customerName?: string;
  customerId?: string;
  groupName?: string;
}

export interface StaffReceipt {
  receiptNo: string;
  date: string;
  timestamp: string;
  customerId: string;
  customerName: string;
  mobileNumber?: string;
  chitGroup: string;
  monthNumber?: string;
  amount: number;
  mode: string;
  referenceNo?: string;
  executive: string;
  status: 'COLLECTED' | 'HANDED_OVER';
  type: 'COLLECTION' | 'DISBURSAL';
}

export interface PaymentRequest {
  id: string;
  customerId: string;
  customerName: string;
  customerMobile?: string;
  groupId: string;
  groupName?: string;
  chitId?: string;
  planName?: string;
  scheme?: string;
  monthNumber?: number | string;
  ticketNumber?: string;
  amount: number;
  paymentMode: 'UPI' | 'Bank Transfer' | 'Cash' | 'BANK_TRANSFER' | 'CASH' | string;
  referenceNumber: string;
  screenshotUrl?: string;
  requestedAt: string;
  submittedAt?: string;
  paymentDate?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PENDING_VERIFICATION' | 'SUBMITTED' | string;
  adminNotes?: string;
  approvedAt?: string;
  verifiedAt?: string;
  rejectedAt?: string;
  bankAccountId?: string;
  bankName?: string;
}
