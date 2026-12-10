import mongoose, { Schema, Document } from 'mongoose';

export interface IAuditLog extends Document {
  action:
    | 'CUSTOMER_CREATE'
    | 'CUSTOMER_UPDATE'
    | 'CUSTOMER_DELETE'
    | 'CHIT_SUBSCRIPTION_CREATE'
    | 'CHIT_SUBSCRIPTION_UPDATE'
    | 'CHIT_SUBSCRIPTION_DELETE'
    | 'PAYMENT_CREATE'
    | 'PAYMENT_UPDATE'
    | 'PAYMENT_DELETE'
    | 'WITHDRAWAL_CREATE'
    | 'WITHDRAWAL_UPDATE'
    | 'WITHDRAWAL_DELETE'
    | 'NOTIFICATION_DELETE'
    | 'DATA_RECOVERY'
    | 'GROUP_CREATE'
    | 'GROUP_DELETE';
  entityType: string;
  entityId: string;
  userId?: string;
  userName?: string;
  userRole?: string;
  beforeData?: any;
  afterData?: any;
  metadata?: Record<string, any>;
  timestamp: Date;
}

const AuditLogSchema: Schema = new Schema(
  {
    action: { type: String, required: true, index: true },
    entityType: { type: String, required: true, index: true },
    entityId: { type: String, required: true, index: true },
    userId: { type: String, index: true },
    userName: { type: String },
    userRole: { type: String },
    beforeData: { type: Schema.Types.Mixed },
    afterData: { type: Schema.Types.Mixed },
    metadata: { type: Schema.Types.Mixed, default: {} },
    timestamp: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

export interface IDeletedRecord extends Document {
  entityType: 'WITHDRAWAL' | 'PAYMENT_REQUEST' | 'CHIT_GROUP' | 'CUSTOMER' | 'CHIT_SUBSCRIPTION' | 'NOTIFICATION' | 'PAYMENT' | 'LEAD';
  entityId: string;
  deletedBy?: string;
  deletedAt: Date;
  metadata?: Record<string, any>;
}

const DeletedRecordSchema: Schema = new Schema(
  {
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    deletedBy: { type: String },
    deletedAt: { type: Date, default: Date.now },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

DeletedRecordSchema.index({ entityType: 1, entityId: 1 }, { unique: true });

export const DeletedRecord = mongoose.model<IDeletedRecord>('DeletedRecord', DeletedRecordSchema);
