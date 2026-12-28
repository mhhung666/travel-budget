import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
  _id: { type: String, required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authVersion: { type: Number, required: true },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  device: String,
  // Serialize revocations initiated by and targeting the same session.
  managementRevision: Number,
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'web_session_expiry' });
schema.index({ user: 1, revokedAt: 1, expiresAt: 1 }, { name: 'web_session_owner' });

export type WebSessionDoc = InferSchemaType<typeof schema>;
export const WebSession: Model<WebSessionDoc> =
  (mongoose.models.WebSession as Model<WebSessionDoc>) ??
  mongoose.model<WebSessionDoc>('WebSession', schema);
