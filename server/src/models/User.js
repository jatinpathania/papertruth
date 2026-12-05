import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = { STUDENT: 'STUDENT', ADMIN: 'ADMIN' };

// Starts with a letter so a handle can never be read as a number or an id,
// and stays short enough to sit beside a name in a thread.
export const USERNAME_PATTERN = /^[a-z][a-z0-9_]{2,19}$/;

// Names people cannot take, because the app or a future route already means
// something by them.
const RESERVED = new Set([
  'admin', 'administrator', 'papertruth', 'root', 'system', 'support', 'help',
  'me', 'you', 'null', 'undefined', 'anonymous', 'moderator', 'exam', 'exams',
  'results', 'disputes', 'profile', 'settings', 'login', 'register', 'about'
]);

// Returns null when the handle is fine, or the reason it is not.
export function checkUsername(raw) {
  const value = `${raw ?? ''}`.trim().toLowerCase();
  if (!value) return 'Pick a username';
  if (value.length < 3) return 'Usernames are at least 3 characters';
  if (value.length > 20) return 'Usernames are at most 20 characters';
  if (!USERNAME_PATTERN.test(value)) {
    return 'Start with a letter, then letters, numbers or underscores only';
  }
  if (RESERVED.has(value)) return 'That username is reserved';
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
    // Chosen once, then fixed. People quote each other by handle in the
    // dispute threads, so a handle that can change is a handle that makes
    // yesterday's thread wrong. Sparse, because accounts made before this
    // existed have none until their owner picks one.
    username: {
      type: String,
      lowercase: true,
      trim: true,
      sparse: true,
      unique: true,
      minlength: 3,
      maxlength: 20,
      match: [USERNAME_PATTERN, 'Usernames start with a letter and use letters, numbers or _']
    },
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
    username: this.username || null,
    email: this.email,
    avatarUrl: this.avatarUrl || null,
    role: this.role,
    // The page needs to know whether the field is spent, not to re-derive the
    // rule from the value.
    usernameLocked: Boolean(this.username)
  };
};

export const User = mongoose.model('User', userSchema);
export default User;
