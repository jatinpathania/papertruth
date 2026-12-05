import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = { STUDENT: 'STUDENT', ADMIN: 'ADMIN' };

// The display name is what the whole app paints next to a person: the header
// chip, the account menu, a dispute thread. It can be changed, but only after
// the owner proves they can read the mailbox on the account.
export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 60;

// Collapses runs of whitespace, because a name is one line and " Nisha   R "
// and "Nisha R" are the same name typed with different care.
export const tidyDisplayName = (raw) => `${raw ?? ''}`.replace(/\s+/g, ' ').trim();

// Returns null when the name is fine, or the reason it is not.
export function checkDisplayName(raw) {
  const value = tidyDisplayName(raw);
  if (!value) return 'Enter the name you want to show';
  if (value.length < DISPLAY_NAME_MIN) return `Names are at least ${DISPLAY_NAME_MIN} characters`;
  if (value.length > DISPLAY_NAME_MAX) return `Names are at most ${DISPLAY_NAME_MAX} characters`;
  // Anything that would let a name draw outside its own line, carry invisible
  // weight, or reorder the text printed after it. The bidi overrides and
  // isolates are the reason for the last range: U+202E turns everything that
  // follows backwards, which in a list of names is a defacement of the row
  // below as much as of this one.
  if (/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069]/.test(value)) {
    return 'That name has characters that cannot be shown';
  }
  return null;
}

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address']
    },
    passwordHash: { type: String, required: true },
    // Built by the server from the user's own id and the uploaded version, so
    // it is never a URL the client chose. See services/cloudinary.js.
    avatarUrl: { type: String, default: null },
    role: { type: String, enum: Object.values(ROLES), default: ROLES.STUDENT },
    // A run of wrong passwords, kept here because the API runs as serverless
    // functions: two attempts in a row may be served by two processes that
    // share nothing, so a counter held in memory would reset itself for free.
    // `select: false` keeps it off every ordinary read — only the login path
    // asks for it. See services/loginLockout.js for what the numbers mean.
    loginFailures: {
      select: false,
      type: new mongoose.Schema(
        {
          count: { type: Number, default: 0 },
          lastAt: { type: Date, default: null },
          lockedUntil: { type: Date, default: null }
        },
        { _id: false }
      ),
      default: undefined
    }
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

userSchema.virtual('password').set(function setPassword(plain) {
  this._plainPassword = plain;
});

userSchema.pre('validate', async function hashPassword(next) {
  if (!this._plainPassword) return next();
  this.passwordHash = await bcrypt.hash(this._plainPassword, 10);
  this._plainPassword = undefined;
  return next();
});

userSchema.methods.verifyPassword = function verifyPassword(plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

// A new password is a fresh start: someone who has just proved they own the
// mailbox should not be kept out by the hour their old password earned.
userSchema.methods.clearLoginFailures = function clearLoginFailures() {
  this.loginFailures = undefined;
  return this;
};

userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    avatarUrl: this.avatarUrl || null,
    role: this.role
  };
};

export const User = mongoose.model('User', userSchema);
export default User;
