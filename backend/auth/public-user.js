const { AppError, ERROR_CODES } = require('../lib/app-error');

const ROLES = new Map([['Admin', 'admin'], ['Manager', 'manager'], ['HR', 'hr'], ['Employee', 'employee']]);

/** Application access always comes from a fresh database profile. */
function toPublicUser(profile, { id, email }) {
  const role = ROLES.get(profile?.role);
  if (!profile || profile.id !== id || profile.active !== true || !role
    || typeof profile.name !== 'string' || !profile.name.trim()) {
    throw new AppError(ERROR_CODES.FORBIDDEN, 'This account does not have access to OfficeFlow.');
  }
  return { id: profile.id, name: profile.name, email, role, active: true };
}

module.exports = { toPublicUser };
