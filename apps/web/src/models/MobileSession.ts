import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    refreshHash: { type: String, required: true },
    credentialHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'mobile_session_expiry' });
schema.index({ user: 1, revokedAt: 1, expiresAt: 1 }, { name: 'mobile_session_owner' });
export type MobileSessionDoc = InferSchemaType<typeof schema>;
export const MobileSession: Model<MobileSessionDoc> =
  (mongoose.models.MobileSession as Model<MobileSessionDoc>) ??
  mongoose.model<MobileSessionDoc>('MobileSession', schema);

const throttleSchema = new Schema({
  _id: { type: String, required: true },
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
});
throttleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'mobile_login_expiry' });
type Throttle = InferSchemaType<typeof throttleSchema>;
export const MobileLoginAttempt: Model<Throttle> =
  (mongoose.models.MobileLoginAttempt as Model<Throttle>) ??
  mongoose.model<Throttle>('MobileLoginAttempt', throttleSchema);
