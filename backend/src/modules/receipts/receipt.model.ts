import mongoose, { Schema, Document } from 'mongoose';

export interface IReceipt extends Document {
  receiptNumber: string;
  paymentId?: mongoose.Types.ObjectId;
  installmentId?: mongoose.Types.ObjectId;
  customerId?: string;
  customerName?: string;
  chitGroupId?: string;
  groupName?: string;
  chitId?: string;
  chitSubscriptionId?: mongoose.Types.ObjectId;
  ticketNumber?: string;
  scheme?: string;
  monthNumber?: string;
  monthNum?: number;
  amount: number;
  paymentMethod: string;
  referenceNo?: string;
  executive?: string;
  generatedBy?: string;
  notes?: string;
  receiptDate: Date;
  status: 'ACTIVE' | 'CANCELLED';
  createdAt: Date;
  updatedAt: Date;
}

const ReceiptSchema: Schema = new Schema(
  {
    receiptNumber: { type: String, required: true, unique: true },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment', required: false },
    installmentId: { type: Schema.Types.ObjectId, ref: 'Installment', required: false },
    customerId: { type: String, required: false },
    customerName: { type: String, required: false },
    chitGroupId: { type: String, required: false },
    groupName: { type: String, required: false },
    chitId: { type: String, required: false },
    chitSubscriptionId: { type: Schema.Types.ObjectId, ref: 'ChitSubscription', required: false },
    ticketNumber: { type: String, required: false },
    scheme: { type: String, required: false },
    monthNumber: { type: String, required: false },
    monthNum: { type: Number, required: false },
    amount: { type: Number, required: true },
    paymentMethod: { type: String, required: true, default: 'CASH' },
    referenceNo: { type: String, default: '' },
    executive: { type: String, default: '' },
    generatedBy: { type: String, default: '' },
    notes: { type: String, default: '' },
    receiptDate: { type: Date, default: Date.now },
    status: { type: String, enum: ['ACTIVE', 'CANCELLED'], default: 'ACTIVE' },
  },
  { timestamps: true }
);

ReceiptSchema.index({ customerId: 1 });
ReceiptSchema.index({ chitId: 1 });
ReceiptSchema.index({ chitId: 1, monthNum: 1, status: 1 });
ReceiptSchema.index({ chitSubscriptionId: 1, monthNum: 1 });
ReceiptSchema.index({ receiptDate: -1 });

export const Receipt = mongoose.model<IReceipt>('Receipt', ReceiptSchema);
