import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

// A display-name change waiting on a six-digit code.
//
// Unlike a password reset there is no second ticket here: the person is already
// signed in, so the code is the only thing left to prove, and the change is
// applied in the same request that proves it. Nothing is held between the code
// being accepted and the name being written, so there is no ticket to leak.
//
// Keyed by user, not by email — one pending change per account, and asking for
// a different name simply replaces the one in flight.
const nameChangeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    // The name being moved to, held here rather than sent again with the code,
    // so the code can only ever confirm the name it was mailed about.
    name: { type: String, required: true, trim: true, maxlength: 120 },

    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    sendCount: { type: Number, default: 1 },
    lastSentAt: { type: Date, default: Date.now },

    // The TTL field: Mongo drops the row on its own, so nothing has to sweep.
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

nameChangeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

nameChangeSchema.methods.verifyCode = function verifyCode(plain) {
  if (!this.codeHash) return Promise.resolve(false);
  return bcrypt.compare(`${plain}`, this.codeHash);
};

export const NameChange = mongoose.model('NameChange', nameChangeSchema);
export default NameChange;
