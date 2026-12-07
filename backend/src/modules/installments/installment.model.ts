import mongoose, { Schema, Document } from 'mongoose';

export interface IInstallment extends Document {
  chitGroupId?: mongoose.Types.ObjectId;
  chitMemberId?: mongoose.Types.ObjectId;
  customerId?: mongoose.Types.ObjectId;
  cycleId?: mongoose.Types.ObjectId;
  chitId?: string;
  chitSubscriptionId?: mongoose.Types.ObjectId;
  customerCode?: string;
  customerName?: string;
  groupId?: string;
  groupName?: string;
  scheme?: string;
  ticketNumber?: string;
  monthNumber: number;
  cycleNumber: number;
  monthName?: string;
  dueDate: Date;
  dueDateIso?: string;
  originalDueAmount: number;
  interestCharge: number;
  dueAmount: number;
  paidAmount: number;
  pendingAmount: number;
  eligiblePayout: number;
  isCompanyMonth: boolean;
  isDisbursalMonth: boolean;
  isPostDisbursalMonth: boolean;
  overdueDays: number;
  status: 'PENDING' | 'PARTIAL' | 'PAID' | 'OVERDUE' | 'WAIVED' | 'CANCELLED';
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const InstallmentSchema: Schema = new Schema(
  {
    chitGroupId: { type: Schema.Types.ObjectId, ref: 'ChitGroup', required: false },
    chitMemberId: { type: Schema.Types.ObjectId, ref: 'ChitMember', required: false },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: false },
    cycleId: { type: Schema.Types.ObjectId, ref: 'ChitCycle', required: false },
    chitId: { type: String, index: true },
    chitSubscriptionId: { type: Schema.Types.ObjectId, ref: 'ChitSubscription', index: true },
    customerCode: { type: String, index: true },
    customerName: { type: String },
    groupId: { type: String },
    groupName: { type: String },
    scheme: { type: String },
    ticketNumber: { type: String },
    monthNumber: { type: Number, required: true },
    cycleNumber: { type: Number, required: true },
    monthName: { type: String },
    dueDate: { type: Date, required: true },
    dueDateIso: { type: String },
    originalDueAmount: { type: Number, default: 0 },
    interestCharge: { type: Number, default: 0 },
    dueAmount: { type: Number, required: true },
    paidAmount: { type: Number, default: 0 },
    pendingAmount: { type: Number, required: true },
    eligiblePayout: { type: Number, default: 0 },
    isCompanyMonth: { type: Boolean, default: false },
    isDisbursalMonth: { type: Boolean, default: false },
    isPostDisbursalMonth: { type: Boolean, default: false },
    overdueDays: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['PENDING', 'PARTIAL', 'PAID', 'OVERDUE', 'WAIVED', 'CANCELLED'],
      default: 'PENDING',
    },
    paidAt: { type: Date },
  },
  { timestamps: true }
);

InstallmentSchema.index(
  { chitId: 1, monthNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { chitId: { $type: 'string' }, monthNumber: { $type: 'number' } },
  }
);
InstallmentSchema.index(
  { chitMemberId: 1, cycleId: 1 },
  {
    unique: true,
    partialFilterExpression: { chitMemberId: { $type: 'objectId' }, cycleId: { $type: 'objectId' } },
  }
);
InstallmentSchema.index({ customerId: 1 });
InstallmentSchema.index({ dueDate: 1 });
InstallmentSchema.index({ status: 1 });

export const Installment = mongoose.model<IInstallment>('Installment', InstallmentSchema);
