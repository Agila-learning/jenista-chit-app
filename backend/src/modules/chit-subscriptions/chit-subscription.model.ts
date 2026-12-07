import mongoose, { Schema, Document } from 'mongoose';

export interface IChitSubscription extends Document {
  chitId: string;
  customerId: mongoose.Types.ObjectId;
  customerCode?: string;
  customerName?: string;
  chitGroupId?: mongoose.Types.ObjectId;
  groupId: string;
  groupName: string;
  chitPlanId?: mongoose.Types.ObjectId;
  scheme: string;
  chitValue: number;
  monthlyInstallment: number;
  durationMonths: number;
  ticketNumber: string;
  joiningDate?: Date;
  firstDueDate?: string;
  startMonth?: string;
  dueDayOfMonth: number;
  foremanCommissionPct: number;
  postDrawInterestPct: number;
  isWithdrawn: boolean;
  withdrawnAmount: number;
  disbursedMonth?: number;
  withdrawnAt?: Date;
  withdrawnRef?: string;
  withdrawnMode?: string;
  totalPayable: number;
  totalPaid: number;
  pendingAmount: number;
  overdueAmount: number;
  overdueCount: number;
  pendingCount: number;
  installmentsPaid: number;
  paymentStatus: 'DUE' | 'PARTIAL' | 'PAID' | 'ACTIVE' | 'OVERDUE';
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'DELETED';
  lastRecalculatedAt?: Date;
  isDeleted: boolean;
  deletedAt?: Date;
  deletedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ChitSubscriptionSchema: Schema = new Schema(
  {
    chitId: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    customerCode: { type: String },
    customerName: { type: String },
    chitGroupId: { type: Schema.Types.ObjectId, ref: 'ChitGroup' },
    groupId: { type: String, required: true },
    groupName: { type: String, required: true },
    chitPlanId: { type: Schema.Types.ObjectId, ref: 'ChitPlan' },
    scheme: { type: String, default: 'Regular' },
    chitValue: { type: Number, default: 100000 },
    monthlyInstallment: { type: Number, default: 5000 },
    durationMonths: { type: Number, default: 20 },
    ticketNumber: { type: String, default: '1' },
    joiningDate: { type: Date, default: Date.now },
    firstDueDate: { type: String },
    startMonth: { type: String },
    dueDayOfMonth: { type: Number, default: 15 },
    foremanCommissionPct: { type: Number, default: 5 },
    postDrawInterestPct: { type: Number, default: 1 },
    isWithdrawn: { type: Boolean, default: false },
    withdrawnAmount: { type: Number, default: 0 },
    disbursedMonth: { type: Number },
    withdrawnAt: { type: Date },
    withdrawnRef: { type: String },
    withdrawnMode: { type: String },
    totalPayable: { type: Number, default: 0 },
    totalPaid: { type: Number, default: 0 },
    pendingAmount: { type: Number, default: 0 },
    overdueAmount: { type: Number, default: 0 },
    overdueCount: { type: Number, default: 0 },
    pendingCount: { type: Number, default: 0 },
    installmentsPaid: { type: Number, default: 0 },
    paymentStatus: { type: String, default: 'DUE' },
    status: {
      type: String,
      enum: ['ACTIVE', 'COMPLETED', 'CANCELLED', 'DELETED'],
      default: 'ACTIVE',
    },
    lastRecalculatedAt: { type: Date },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date },
    deletedBy: { type: String },
  },
  { timestamps: true }
);

ChitSubscriptionSchema.index({ customerId: 1, isDeleted: 1 });
ChitSubscriptionSchema.index({ customerCode: 1, isDeleted: 1 });
ChitSubscriptionSchema.index({ chitGroupId: 1, isDeleted: 1 });
ChitSubscriptionSchema.index({ groupId: 1, ticketNumber: 1, isDeleted: 1 });

export const ChitSubscription = mongoose.model<IChitSubscription>('ChitSubscription', ChitSubscriptionSchema);
