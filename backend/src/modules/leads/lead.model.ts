import mongoose, { Schema, Document } from 'mongoose';

export interface IWebsiteLead extends Document {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  message?: string;
  interestedPlan?: string;
  submittedAt: string;
  status: 'NEW' | 'CONVERTED' | 'REJECTED';
  convertedCustomerId?: string;
  notes?: string;
  source?: string;
}

const WebsiteLeadSchema: Schema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    fullName: { type: String, required: true },
    firstName: { type: String, default: '' },
    lastName: { type: String, default: '' },
    phone: { type: String, required: true, index: true },
    email: { type: String },
    message: { type: String },
    interestedPlan: { type: String, default: 'Auction Chit Plan' },
    submittedAt: { type: String, default: () => new Date().toISOString() },
    status: { type: String, enum: ['NEW', 'CONVERTED', 'REJECTED'], default: 'NEW' },
    convertedCustomerId: { type: String },
    notes: { type: String },
    source: { type: String, default: 'website' },
  },
  { timestamps: true }
);

export const WebsiteLeadModel = mongoose.model<IWebsiteLead>('WebsiteLead', WebsiteLeadSchema);
