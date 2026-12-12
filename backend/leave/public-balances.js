/** SQL performs allowance arithmetic; convert validated finite amounts only for the public JSON DTO. */
function dayAmount(value) {
  if (typeof value !== 'string' || value.trim() !== value || !/^\d+(?:\.\d{1,2})?$/.test(value)
    || !Number.isFinite(Number(value)) || Number(value) > Number.MAX_SAFE_INTEGER / 100) {
    throw new TypeError('Invalid leave balance amount.');
  }
  return Number(value);
}

function toPublicBalances(record, { userId, year }) {
  if (!record || record.employeeUserId !== userId || !Array.isArray(record.balances)) {
    throw new TypeError('Invalid leave balance record.');
  }
  const ids = new Set();
  const labels = new Set();
  const balances = record.balances.map(row => {
    if (!row || !Number.isInteger(row.typeId) || row.typeId < 1 || ids.has(row.typeId)
      || typeof row.type !== 'string' || !row.type.trim() || labels.has(row.type)
      || typeof row.quotaExempt !== 'boolean' || row.quotaExempt !== (row.type === 'Unpaid Leave')) {
      throw new TypeError('Invalid leave balance type.');
    }
    ids.add(row.typeId);
    labels.add(row.type);
    const usedDays = dayAmount(row.usedDays);
    if (row.quotaExempt && (row.totalDays !== null || row.remainingDays !== null)) {
      throw new TypeError('Invalid unpaid leave balance.');
    }
    return { type: row.type, quotaExempt: row.quotaExempt,
      totalDays: row.quotaExempt ? null : dayAmount(row.totalDays), usedDays,
      remainingDays: row.quotaExempt ? null : dayAmount(row.remainingDays) };
  });
  return { employeeUserId: userId, year, balances };
}

module.exports = { toPublicBalances };
